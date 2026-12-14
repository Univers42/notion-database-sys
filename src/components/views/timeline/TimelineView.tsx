/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   TimelineView.tsx                                   :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:38:51 by dlesieur          #+#    #+#             */
/*   Updated: 2026/05/06 16:30:13 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { parseCalendarDate, serializeCalendarEdit } from '../../../store/live/calendarDate';
import { storedNumericDateFor, type DateWriteContext } from '../../../store/live/storedDateWrite';
import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { useDatabaseStore, useStoreApi } from '../../../store/dbms/hardcoded/useDatabaseStore';
import { commitCellEdit } from '../../../store/refusedCellNotice';
import { useActiveViewId } from '../../../hooks/useDatabaseScope';
import { useCanCreateRecords } from '../../../hooks/useHostAdapters';
import { addDays, startOfWeek, eachDayOfInterval, isToday as isTodayFn } from 'date-fns';
import { Plus } from 'lucide-react';
import {
  getTimelineConfig, getMonthGroups, resolveTimelineProps,
  type ZoomLevel,
} from './TimelineViewHelpers';
import { TimelineDatesMenu } from './TimelineDatesMenu';
import { TimelineDatePicker } from './TimelineDatePicker';
import type { DatePickerState } from './timelineTypes';
import { useTimelineDrag } from './useTimelineDrag';
import { TimelineToolbar } from './TimelineToolbar';
import { TimelineLeftPanel } from './TimelineLeftPanel';
import { TimelineDayHeaders } from './TimelineDayHeaders';
import { TimelineRow } from './TimelineRow';
import { TodayMarker } from './TimelineBarComponents';
import { cn } from '../../../utils/cn';
import { useViewPages } from '../../../hooks/useViewPages';

/** Renders a drag-and-drop timeline (Gantt) view for date-based database pages. */
export function TimelineView() {
  const activeViewId = useActiveViewId();
  const {
    views, databases,
    openPage, addPage, getPageTitle,
  } = useDatabaseStore();
  const storeApi = useStoreApi();
  const updatePageProperty = useCallback(
    (pageId: string, propId: string, value: unknown) => {
      commitCellEdit(storeApi, pageId, propId, value);
    },
    [storeApi],
  );
  const canCreate = useCanCreateRecords();
  const view = activeViewId ? views[activeViewId] : null;
  const database = view ? databases[view.databaseId] : null;

  const [offset, setOffset] = useState(0);
  const [hoverRow, setHoverRow] = useState<string | null>(null);
  const [datePicker, setDatePicker] = useState<DatePickerState | null>(null);

  const pages = useViewPages(view?.id);
  const settings = view?.settings || {};
  const showTable = settings.showTable !== false;
  const zoomLevel = (settings.zoomLevel || 'week') as ZoomLevel;
  // Timeline defaults to 100; "All" (loadLimit 0) lifts the cap entirely.
  const loadLimit = settings.loadLimit === 0 ? Infinity : (settings.loadLimit || 100);
  const displayedPages = pages.slice(0, loadLimit);

  // The view's explicit date-property choice (Dates menu) wins; fallback is the
  // name heuristic — several date props can mean different kinds of time.
  const resolved = database
    ? resolveTimelineProps(database.properties, settings)
    : { startProp: null, endProp: null, dateProps: [] };
  const { startProp, endProp, dateProps } = resolved;
  const dbId = database?.id ?? '';

  const today = new Date();
  const config = getTimelineConfig(zoomLevel);
  const startDate = addDays(startOfWeek(today, { weekStartsOn: 1 }), offset);
  const endDate = addDays(startDate, config.daysToShow - 1);
  const days = eachDayOfInterval({ start: startDate, end: endDate });
  const totalWidth = days.length * config.cellWidth;
  const monthGroups = getMonthGroups(days);
  const todayIdx = days.findIndex(d => isTodayFn(d));

  const handleZoom = (level: ZoomLevel) => {
    if (!view) return;
    storeApi.getState().updateViewSettings(view.id, { zoomLevel: level });
  };
  const navStep = Math.max(7, Math.floor(config.daysToShow / 3));

  const statusProp = useMemo(
    () => database?.properties
      ? Object.values(database.properties).find(
          p => p.type === 'status' || (p.type === 'select' && p.name.toLowerCase().includes('status')),
        )
      : undefined,
    [database?.properties],
  );

  const { dragState, scrollRef, findEndProp, ensureEndProp, beginCreate, cancelDrag, handlePointerDown, handlePointerMove, handlePointerUp } =
    useTimelineDrag({ cellWidth: config.cellWidth, startDate, startPropId: startProp?.id ?? '', endPropId: endProp?.id ?? null, dbId, updatePageProperty });

  // Grab-and-slide on a dateless lane draws THAT record's date range.
  const handleLaneDraw = useCallback(
    (e: React.PointerEvent, pageId: string, dayIdx: number) => {
      if (dragState || !startProp) return;
      beginCreate(e, pageId, dayIdx);
    },
    [dragState, startProp, beginCreate],
  );

  const writeCtx = useCallback((): DateWriteContext => {
    const state = storeApi.getState();
    return { pages: state.pages, properties: state.databases[dbId]?.properties ?? {}, databaseId: dbId };
  }, [storeApi, dbId]);

  // Keyboard alternative to the drag: set a single-day date on the record.
  const handleLaneKeySet = useCallback(
    (pageId: string, dayIdx: number) => {
      if (!startProp) return;
      updatePageProperty(
        pageId,
        startProp.id,
        storedNumericDateFor(addDays(startDate, dayIdx), startProp.id, writeCtx(), pageId, startProp)
          ?? addDays(startDate, dayIdx).toISOString(),
      );
    },
    [startProp, startDate, writeCtx, updatePageProperty],
  );

  const handleDatesChange = useCallback(
    (patch: { showTimelineBy?: string; timelineEndBy?: string }) => {
      if (view) storeApi.getState().updateViewSettings(view.id, patch);
    },
    [view, storeApi],
  );

  const openDatePicker = useCallback(
    (pageId: string, rect: DOMRect) => { setDatePicker({ pageId, anchorRect: rect }); },
    [],
  );

  const dpPage = datePicker ? pages.find(p => p.id === datePicker.pageId) ?? null : null;
  let dpStartDate: Date | null = null;
  if (dpPage && startProp && dpPage.properties[startProp.id]) dpStartDate = parseCalendarDate(dpPage.properties[startProp.id]);
  let dpEndDate: Date | null = null;
  if (dpPage && endProp && dpPage.properties[endProp.id]) dpEndDate = parseCalendarDate(dpPage.properties[endProp.id]);
  const dpHasEnd = dpEndDate !== null;
  const serializeDate = (date: Date, id: string) =>
    storedNumericDateFor(date, id, writeCtx(), dpPage?.id)
      ?? serializeCalendarEdit(date, dpPage?.properties[id], !!startProp?.dateIncludeTime);

  useEffect(() => {
    if (scrollRef.current && todayIdx >= 0) {
      const targetLeft = todayIdx * config.cellWidth - scrollRef.current.clientWidth / 3;
      scrollRef.current.scrollLeft = Math.max(0, targetLeft);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomLevel]);

  if (!view || !database) return null;
  if (!startProp) {
    return (
      <div className={cn("flex-1 flex items-center justify-center text-ink-secondary")}>
        Timeline view requires at least one date property.
      </div>
    );
  }

  return (
    <div className={cn("flex-1 overflow-hidden bg-surface-primary flex h-full flex-col select-none")}>
      <TimelineToolbar
        startDate={startDate} endDate={endDate} zoomLevel={zoomLevel} navStep={navStep}
        onOffsetChange={d => setOffset(o => o + d)} onResetOffset={() => setOffset(0)} onZoom={handleZoom}
      >
        <TimelineDatesMenu
          dateProps={dateProps} startPropId={startProp.id} endPropId={endProp?.id ?? null}
          onChangeStart={id => handleDatesChange({ showTimelineBy: id })}
          onChangeEnd={id => handleDatesChange({ timelineEndBy: id })}
        />
      </TimelineToolbar>
      <div className={cn("flex-1 flex overflow-hidden")}>
        {showTable && (
          <TimelineLeftPanel
            displayedPages={displayedPages} config={config} hoverRow={hoverRow}
            getPageTitle={getPageTitle} openPage={openPage} setHoverRow={setHoverRow}
            titleLabel={database.properties[database.titlePropertyId]?.name ?? 'Name'}
            onAddPage={canCreate ? () => addPage(database.id, { [startProp.id]: storedNumericDateFor(today, startProp.id, writeCtx(), undefined, startProp) ?? today.toISOString() }) : undefined}
          />
        )}
        {/* isolate: as in TableView, the sticky day header and bar handles are
            layered within this clipping box, never against the page. */}
        <div ref={scrollRef} className={cn("isolate flex-1 overflow-x-auto overflow-y-auto flex flex-col")}
          onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={cancelDrag}
        >
          <TimelineDayHeaders monthGroups={monthGroups} days={days} config={config} zoomLevel={zoomLevel} />
          <div className={cn("relative overflow-hidden")} style={{ width: totalWidth }}>
            {todayIdx >= 0 && <TodayMarker todayIdx={todayIdx} cellWidth={config.cellWidth} />}
            {displayedPages.map(page => (
              <TimelineRow
                key={page.id} page={page} startPropId={startProp.id} endPropId={endProp?.id ?? null}
                startDate={startDate} config={config} zoomLevel={zoomLevel} statusProp={statusProp}
                getPageTitle={getPageTitle} dragState={dragState} hoverRow={hoverRow}
                setHoverRow={setHoverRow} days={days}
                onLaneDraw={handleLaneDraw} onLaneKeySet={handleLaneKeySet}
                handlePointerDown={handlePointerDown}
                openDatePicker={openDatePicker}
              />
            ))}
            {canCreate && <button type="button"
              className={cn(`flex items-center text-ink-muted
                         hover:bg-hover-surface-soft cursor-pointer transition-colors text-left`)}
              style={{ height: config.rowHeight }}
              onClick={() => addPage(database.id, { [startProp.id]: storedNumericDateFor(today, startProp.id, writeCtx(), undefined, startProp) ?? today.toISOString() })}
            >
              <div className={cn("flex items-center gap-1 px-3 text-xs")}>
                <Plus className={cn("w-3.5 h-3.5")} /><span>New</span>
              </div>
            </button>}
          </div>
        </div>
      </div>
      {datePicker && dpPage && (
        <TimelineDatePicker
          anchorRect={datePicker.anchorRect} startDate={dpStartDate} endDate={dpEndDate} hasEndDate={dpHasEnd}
          dateFormat={startProp.dateFormat as never} includeTime={startProp.dateIncludeTime ?? false}
          remind={startProp.dateRemind as never}
          onChangeDateFormat={v => storeApi.getState().updateProperty(dbId, startProp.id, { dateFormat: v })}
          onToggleIncludeTime={v => storeApi.getState().updateProperty(dbId, startProp.id, { dateIncludeTime: v })}
          onChangeRemind={v => storeApi.getState().updateProperty(dbId, startProp.id, { dateRemind: v })}
          onChangeStart={d => updatePageProperty(datePicker.pageId, startProp.id, serializeDate(d, startProp.id))}
          onChangeEnd={d => {
            if (d) { const ep = ensureEndProp(); if (ep) updatePageProperty(datePicker.pageId, ep.id, serializeDate(d, ep.id)); }
            else { const ep = findEndProp(); if (ep) updatePageProperty(datePicker.pageId, ep.id, null); }
          }}
          onToggleEndDate={enabled => {
            if (enabled && dpStartDate) {
              const ep = ensureEndProp();
              if (ep) {
                updatePageProperty(
                  datePicker.pageId,
                  ep.id,
                  storedNumericDateFor(addDays(dpStartDate, 3), ep.id, writeCtx(), datePicker.pageId, ep)
                    ?? addDays(dpStartDate, 3).toISOString(),
                );
              }
            }
            else { const ep = findEndProp(); if (ep) updatePageProperty(datePicker.pageId, ep.id, null); }
          }}
          onClear={() => { updatePageProperty(datePicker.pageId, startProp.id, null); const ep = findEndProp(); if (ep) updatePageProperty(datePicker.pageId, ep.id, null); }}
          onClose={() => setDatePicker(null)}
        />
      )}
    </div>
  );
}
