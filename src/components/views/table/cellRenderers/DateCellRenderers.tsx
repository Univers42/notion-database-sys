/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   DateCellRenderers.tsx                              :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:37:45 by dlesieur          #+#    #+#             */
/*   Updated: 2026/07/08 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useState, useRef, useEffect } from 'react';
import { addDays } from 'date-fns';
import type { CellRendererProps } from '../CellRenderer';
import { TimelineDatePicker } from '../../timeline/TimelineDatePicker';
import {
  formatDateValue, DEFAULT_DATE_FORMAT,
  type DateFormatLabel, type RemindOption,
} from '../../timeline/timelineDatePickerTypes';
import { advisoryDateLabel, isAdvisoryDateTool, parseCalendarDate, serializeCalendarEdit } from '../../../../store/live/calendarDate';
import { sampleColumnValues, storedNumericDate } from '../../../../store/live/storedDateWrite';
import { formatViewerOffset } from '../../../../store/live/temporalZone';
import { cn } from '../../../../utils/cn';
import { safeString } from '../../../../utils/safeString';
import { liveNullOrBlank } from './TextCellRenderers';

/**
 * Portal-based date picker cell editor anchored to the table cell. A date
 * property may be PAIRED with an end property (prop.endPropertyId) — the
 * picker's End-date toggle creates the pairing on demand and the two plain
 * ISO date values form the interval (start → end).
 */
export function DateCellEditor({ page, prop, value, onUpdate, onStopEditing, databaseId, storeApi, tableRef }: Readonly<{
  page: CellRendererProps['page'];
  prop: CellRendererProps['prop'];
  value: CellRendererProps['value'];
  onUpdate: CellRendererProps['onUpdate'];
  onStopEditing: CellRendererProps['onStopEditing'];
  databaseId: CellRendererProps['databaseId'];
  storeApi: CellRendererProps['storeApi'];
  tableRef?: CellRendererProps['tableRef'];
}>) {
  const measureRef = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  // Closing returns keyboard focus to the grid so arrow-navigation resumes.
  const close = () => { onStopEditing(); tableRef?.current?.focus(); };

  useEffect(() => {
    if (measureRef.current) {
      const td = measureRef.current.closest('td');
      if (td) setRect(td.getBoundingClientRect());
    }
  }, []);

  const currentDate = parseCalendarDate(value);
  const endDate = parseCalendarDate(prop.endPropertyId ? page.properties[prop.endPropertyId] : null);
  const typed24h = Boolean(prop.typeContract && !prop.typeContract.affinity);
  const fmtOpts = { format: prop.dateFormat, includeTime: prop.dateIncludeTime, typed24h };
  const serializeDate = (date: Date, id = prop.id) => {
    const state = storeApi.getState();
    const targetProp = id === prop.id ? prop : state.databases[databaseId]?.properties[id];
    const original = id === prop.id ? value : page.properties[id];
    return storedNumericDate(date, original, targetProp, sampleColumnValues(state.pages, databaseId, id))
      ?? serializeCalendarEdit(date, id === prop.id ? value : page.properties[id], !!prop.dateIncludeTime);
  };
  const persist = (updates: Record<string, unknown>) =>
    storeApi.getState().updateProperty(databaseId, prop.id, updates);

  /** Resolve the paired end property — reuse the pairing or an existing
   *  "End Date" column, else create one; record the pairing on the schema. */
  const ensurePairedEndProp = (): string | null => {
    const state = storeApi.getState();
    const db = state.databases[databaseId];
    if (!db) return null;
    if (prop.endPropertyId && db.properties[prop.endPropertyId]) return prop.endPropertyId;
    const existing = Object.values(db.properties).find(
      p => p.id !== prop.id && (p.type === 'date' || p.type === 'due_date') && p.name === 'End Date',
    );
    const endId = existing?.id ?? state.addProperty(databaseId, 'End Date', 'date');
    state.updateProperty(databaseId, prop.id, { endPropertyId: endId });
    return endId;
  };

  return (
    <>
      <div ref={measureRef} className={cn("w-full h-0")} />
      <div className={cn("text-sm text-ink-body")}>
        {currentDate
          ? `${formatDateValue(value, fmtOpts)}${endDate ? ` → ${formatDateValue(endDate, fmtOpts)}` : ''}`
          : <span className={cn("text-ink-muted")}>Empty</span>}
      </div>
      {rect && (
        <TimelineDatePicker
          anchorRect={rect}
          startDate={currentDate}
          endDate={endDate}
          hasEndDate={endDate !== null}
          dateFormat={(prop.dateFormat as DateFormatLabel) ?? DEFAULT_DATE_FORMAT}
          includeTime={prop.dateIncludeTime ?? false}
          remind={(prop.dateRemind as RemindOption) ?? 'None'}
          onChangeDateFormat={v => persist({ dateFormat: v })}
          onToggleIncludeTime={v => persist({ dateIncludeTime: v })}
          onChangeRemind={v => persist({ dateRemind: v })}
          onChangeStart={d => onUpdate(page.id, prop.id, serializeDate(d))}
          onChangeEnd={d => {
            const endId = prop.endPropertyId;
            if (!endId) return;
            if (!d) { onUpdate(page.id, endId, null); return; }
            // The interval stays valid: an end before the start clamps to it.
            const safe = currentDate && d < currentDate ? currentDate : d;
            onUpdate(page.id, endId, serializeDate(safe, endId));
          }}
          onToggleEndDate={enabled => {
            if (!enabled) {
              if (prop.endPropertyId) onUpdate(page.id, prop.endPropertyId, null);
              return;
            }
            const endId = ensurePairedEndProp();
            if (!endId) return;
            const base = currentDate ?? new Date();
            if (!currentDate) onUpdate(page.id, prop.id, serializeDate(base));
            onUpdate(page.id, endId, serializeDate(addDays(base, 3), endId));
          }}
          onClear={() => {
            onUpdate(page.id, prop.id, null);
            if (prop.endPropertyId) onUpdate(page.id, prop.endPropertyId, null);
            close();
          }}
          onClose={close}
        />
      )}
    </>
  );
}

/** Renders a date cell; a paired end value shows as "start → end". */
export function renderDate(p: CellRendererProps): React.ReactNode {
  const { page, prop, value, isEditing, onUpdate, onStopEditing, databaseId, storeApi, tableRef } = p;
  if (isEditing) {
    return (
      <DateCellEditor page={page} prop={prop} value={value} onUpdate={onUpdate}
        onStopEditing={onStopEditing} databaseId={databaseId} storeApi={storeApi} tableRef={tableRef} />
    );
  }
  const typed24h = Boolean(prop.typeContract && !prop.typeContract.affinity);
  const fmtOpts = { format: prop.dateFormat, includeTime: prop.dateIncludeTime, typed24h };
  const labelFor = (raw: unknown) => isAdvisoryDateTool(p.tool)
    ? advisoryDateLabel(raw, p.tool, (source, opts) => formatDateValue(source, { ...fmtOpts, ...opts }))
    : formatDateValue(raw, fmtOpts);
  const label = labelFor(value);
  const endRaw = prop.endPropertyId ? page.properties[prop.endPropertyId] : undefined;
  const endLabel = prop.endPropertyId ? labelFor(endRaw) : null;
  const isInstant = typed24h && prop.typeContract?.family === 'datetime_tz' && prop.dateIncludeTime && label !== null;
  const parsedInstant = isInstant ? parseCalendarDate(value) : null;
  const zoneOffset = parsedInstant ? formatViewerOffset(Math.floor(parsedInstant.getTime() / 1000)) : null;
  const liveCell = liveNullOrBlank(value, databaseId);
  return (
    <div className={cn("text-sm text-ink-body truncate whitespace-nowrap")}>
      {liveCell !== undefined ? liveCell
        : label
          ? (
            <>
              {label}
              {zoneOffset && <span className={cn("text-ink-muted")}>{` ${zoneOffset}`}</span>}
              {endLabel ? ` → ${endLabel}` : ''}
            </>
          )
          : <span className={cn("text-ink-muted")}>{value !== null && value !== undefined && value !== '' ? safeString(value) : 'Empty'}</span>}
    </div>
  );
}
