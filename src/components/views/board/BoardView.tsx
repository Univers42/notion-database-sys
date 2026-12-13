/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   BoardView.tsx                                      :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:38:02 by dlesieur          #+#    #+#             */
/*   Updated: 2026/04/04 23:41:52 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useState } from 'react';
import { useDatabaseStore, useStoreApi } from '../../../store/dbms/hardcoded/useDatabaseStore';
import { useActiveViewId } from '../../../hooks/useDatabaseScope';
import { Plus } from 'lucide-react';
import { getColumnWidth, BoardCard } from './BoardCardHelpers';
import { VirtualCardList } from './VirtualCardList';
import { cn } from '../../../utils/cn';
import { getDotColor } from '../../../utils/color';
import { useDashboardFilters } from '../../../hooks/useDashboardFilters';
import { useCanCreateRecords } from '../../../hooks/useHostAdapters';
import { applyGlobalFilters } from '../../../hooks/useViewPages';
import { resolvePageSize } from '../../../hooks/useViewPager';
import { colorForPage } from '../../../lib/conditionalColor';
import { buildManualRowOrderAt } from '../../../lib/manualRowOrder';
import { groupPresetValue } from '../../../store/slices/storeHelpers';
import { useColumnTools } from '../table/useColumnTools';
import type { PropertyValue } from '../../../types/database';

const EMPTY_PAGES = [] as const;

/** Property types that can't form board columns (identity/derived/per-row-unique). */
const BOARD_UNGROUPABLE = new Set(['title', 'relation', 'formula', 'rollup', 'id', 'files', 'created_time', 'last_edited_time']);

/** Renders a Kanban-style board view with drag-and-drop between columns grouped by any value-bearing property. */
export function BoardView() {
  const activeViewId = useActiveViewId();
  // Narrow selectors (MapView's fixed idiom): a bare useDatabaseStore() re-
  // rendered the board on EVERY store write in this database. Pages and
  // searchQuery are subscribed explicitly — the board renders from
  // getGroupedPages, which derives from both; actions come off the store api
  // (stable references, no subscription).
  const views = useDatabaseStore(s => s.views);
  const databases = useDatabaseStore(s => s.databases);
  useDatabaseStore(s => s.pages);
  useDatabaseStore(s => s.searchQuery);
  const storeApi = useStoreApi();
  const { updatePageProperty, updateViewSettings, addPage, getPageTitle, openPage, getGroupedPages, getCellValue } = storeApi.getState();
  const view = activeViewId ? views[activeViewId] : null;
  const database = view ? databases[view.databaseId] : null;
  const pages = view && database ? storeApi.getState().getPagesForView(view.id) : EMPTY_PAGES;
  const tools = useColumnTools(database ?? undefined, pages);
  const globalFilters = useDashboardFilters();
  const canCreate = useCanCreateRecords();
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  const [_dragPageId, setDragPageId] = useState<string | null>(null); // NOSONAR
  // Card-level insertion point: which card the pointer is over, top or bottom half.
  const [dropCard, setDropCard] = useState<{ pageId: string; after: boolean } | null>(null);
  // Cards shown past the view's cap, per column ("Load more" in place).
  const [extraShown, setExtraShown] = useState<Record<string, number>>({});
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);

  if (!view || !database || !view.grouping) {
    return (
      <div className={cn("flex-1 flex items-center justify-center text-ink-secondary bg-surface-secondary")}>
        <div className={cn("text-center")}>
          <p className={cn("text-lg font-medium mb-2")}>Board view requires grouping</p>
          <p className={cn("text-sm text-ink-muted")}>Configure a grouping property in view settings</p>
        </div>
      </div>
    );
  }

  const groupProperty = database.properties[view.grouping.propertyId];
  // Any value-bearing property forms board columns (buildGroups groups select/
  // status by options, checkbox by state, everything else by distinct value) —
  // so a live mount's text/place columns (city, cuisine…) make a valid board.
  if (!groupProperty || BOARD_UNGROUPABLE.has(groupProperty.type)) {
    return <div className={cn("flex-1 flex items-center justify-center text-ink-secondary bg-surface-secondary")}>Board view needs a groupable property (e.g. a status, category, or text column).</div>;
  }

  const rawGroups = getGroupedPages(view.id);
  const groups = globalFilters.length === 0 ? rawGroups : rawGroups.map(g => ({
    ...g, pages: applyGlobalFilters(g.pages, globalFilters, database.properties, getCellValue),
  }));
  const settings = view.settings || {};
  const cardSize = settings.cardSize || 'medium';
  // Per-column cap (Notion caps each board column, not the board as a whole).
  const pageSize = resolvePageSize(settings.loadLimit);
  const wrapContent = settings.wrapContent === true;
  const cardPreview = settings.cardPreview || 'none';

  const visibleProps = view.visibleProperties.map(id => database.properties[id]).filter(Boolean);
  const nonTitleGroupProps = visibleProps.filter(p => p.id !== groupProperty.id && p.id !== database.titlePropertyId);

  // Manual card order rides the table's manualRowOrder seam: getPagesForView
  // applies it whenever the view has no user sorts, and getGroupedPages
  // preserves that flat order inside every column.
  const canReorder = view.sorts.length === 0;
  const flatIds = rawGroups.flatMap(g => g.pages.map(p => p.id));

  const setGroupValue = (pageId: string, groupId: string): boolean => {
    const preset = groupPresetValue(groupProperty, groupId);
    if (!preset) return false;
    updatePageProperty(pageId, groupProperty.id, preset.value as PropertyValue);
    return true;
  };
  const addToGroup = (groupId: string) => {
    const preset = groupPresetValue(groupProperty, groupId);
    addPage(database.id, preset ? { [groupProperty.id]: preset.value as PropertyValue } : {});
  };

  const clearDrag = () => { setDragOverCol(null); setDragPageId(null); setDropCard(null); };

  const handleDragStart = (e: React.DragEvent, pageId: string) => {
    setDragPageId(pageId);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', pageId);
    const el = e.currentTarget as HTMLElement;
    el.style.opacity = '0.5';
    setTimeout(() => { el.style.opacity = '1'; }, 0);
  };

  // Drop on the column body → move to that column, at the BOTTOM (a known
  // place — not "somewhere" mid-column wherever creation order lands it).
  const handleDrop = (e: React.DragEvent, groupId: string) => {
    e.preventDefault();
    clearDrag();
    const pageId = e.dataTransfer.getData('text/plain');
    if (!pageId || !setGroupValue(pageId, groupId)) return;
    if (canReorder && flatIds.includes(pageId)) {
      updateViewSettings(view.id, { manualRowOrder: [...flatIds.filter(id => id !== pageId), pageId] });
    }
  };

  // Drop on a card → insert exactly before/after it (pointer half decides).
  const handleCardDrop = (e: React.DragEvent, targetId: string, groupId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const after = dropCard?.pageId === targetId ? dropCard.after : true;
    clearDrag();
    const pageId = e.dataTransfer.getData('text/plain');
    if (!pageId || pageId === targetId || !setGroupValue(pageId, groupId)) return;
    if (canReorder) {
      const order = buildManualRowOrderAt(flatIds, pageId, targetId, after);
      if (order) updateViewSettings(view.id, { manualRowOrder: order });
    }
  };

  const handleCardDragOver = (e: React.DragEvent, pageId: string) => {
    if (!canReorder) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientY > rect.top + rect.height / 2;
    setDropCard(current =>
      current?.pageId === pageId && current.after === after ? current : { pageId, after });
  };

  const handleDragOver = (e: React.DragEvent, groupId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverCol(groupId);
    // Over the column's empty area: no card insertion point → drop appends.
    if (!(e.target as HTMLElement).closest('[data-board-card]')) setDropCard(null);
  };

  const handleDragLeave = () => {
    setDragOverCol(null);
  };

  return (
    <div ref={setScrollElement} className={cn("flex-1 overflow-auto p-4 bg-surface-secondary flex gap-4 h-full")}>
      {groups.map(group => {
        const isDragOver = dragOverCol === group.groupId;
        const shownCap = pageSize + (extraShown[group.groupId] ?? 0);
        const displayPages = shownCap >= group.pages.length ? group.pages : group.pages.slice(0, shownCap);
        const hiddenCount = group.pages.length - displayPages.length;

        return (
          <div key={group.groupId} // NOSONAR - board column grouping pattern
            role="group"
            className={cn(`flex flex-col shrink-0 ${getColumnWidth(cardSize)} rounded-xl transition-colors ${
              isDragOver ? 'bg-accent-soft ring-2 ring-ring-accent-muted ring-inset' : ''
            }`)}
            onDrop={e => handleDrop(e, group.groupId)}
            onDragOver={e => handleDragOver(e, group.groupId)}
            onDragLeave={handleDragLeave}>

            {/* The group's own colour is the lane's identity: a dot and a rule,
                not a filled pill competing with the chips on every card. */}
            <div className={cn("mb-3 px-1.5")}>
              <div className={cn("flex items-center justify-between gap-2 pb-2")}>
                <div className={cn("flex items-center gap-2 min-w-0")}>
                  <span className={cn(`w-2 h-2 rounded-full shrink-0 ${getDotColor(group.groupColor)}`)} aria-hidden="true" />
                  <span className={cn("text-[13px] font-semibold text-ink truncate")}>{group.groupLabel}</span>
                  <span className={cn("text-xs text-ink-muted tabular-nums")}>{group.pages.length}</span>
                </div>
                {canCreate && <button
                  onClick={() => addToGroup(group.groupId)}
                  aria-label={`Add card to ${group.groupLabel}`}
                  className={cn("p-1 hover:bg-hover-surface-white-soft rounded text-ink-muted hover:text-hover-text transition-colors")}>
                  <Plus className={cn("w-4 h-4")} />
                </button>}
              </div>
              <div className={cn(`h-0.5 rounded-full opacity-70 ${getDotColor(group.groupColor)}`)} aria-hidden="true" />
            </div>

            {/* Cards */}
            <div className={cn(`flex flex-col gap-2 min-h-[120px] pb-10 px-1`)}>
              <VirtualCardList pages={displayPages} scrollElement={scrollElement} cardSize={cardSize}
                renderCard={(page, pageIdx) => (
                  <div className={cn("relative")} data-board-card
                    onDragOver={e => handleCardDragOver(e, page.id)}
                    onDrop={e => handleCardDrop(e, page.id, group.groupId)}
                    onDragEnd={clearDrag}>
                    {dropCard?.pageId === page.id && !dropCard.after && (
                      <div className={cn("absolute -top-[5px] left-1 right-1 h-[3px] rounded-full bg-accent z-10 pointer-events-none")} data-testid="board-drop-line" />
                    )}
                    <BoardCard page={page} pageIdx={pageIdx}
                      cardPreview={cardPreview} cardSize={cardSize} wrapContent={wrapContent}
                      databaseId={database.id}
                      tools={tools}
                      nonTitleGroupProps={nonTitleGroupProps} openPage={openPage}
                      getPageTitle={getPageTitle} onDragStart={handleDragStart}
                      accent={colorForPage(page, settings.conditionalColors, database.properties, getCellValue)?.accent ?? null} />
                    {dropCard?.pageId === page.id && dropCard.after && (
                      <div className={cn("absolute -bottom-[5px] left-1 right-1 h-[3px] rounded-full bg-accent z-10 pointer-events-none")} data-testid="board-drop-line" />
                    )}
                  </div>
                )} />

              {hiddenCount > 0 && (
                <div className={cn("flex items-center gap-1 text-xs text-ink-muted tabular-nums")}>
                  <button
                    onClick={() => setExtraShown(prev => ({ ...prev, [group.groupId]: (prev[group.groupId] ?? 0) + pageSize }))}
                    aria-label={`Load ${Math.min(pageSize, hiddenCount)} more in ${group.groupLabel}`}
                    className={cn("flex-1 hover:text-hover-text hover:bg-hover-surface-white-soft2 px-2 py-1.5 rounded-lg transition-colors text-left")}>
                    Load {Math.min(pageSize, hiddenCount)} more · {hiddenCount} hidden
                  </button>
                  <button
                    onClick={() => setExtraShown(prev => ({ ...prev, [group.groupId]: Infinity }))}
                    aria-label={`Show all ${group.pages.length} in ${group.groupLabel}`}
                    className={cn("hover:text-hover-text hover:bg-hover-surface-white-soft2 px-2 py-1.5 rounded-lg transition-colors")}>
                    Show all
                  </button>
                </div>
              )}

              {canCreate && <button
                onClick={() => addToGroup(group.groupId)}
                className={cn("flex items-center gap-2 text-sm text-ink-muted hover:text-hover-text hover:bg-hover-surface-white-soft2 p-2 rounded-lg transition-colors w-full")}>
                <Plus className={cn("w-4 h-4")} /> New
              </button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
