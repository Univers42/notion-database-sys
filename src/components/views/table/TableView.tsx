/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   TableView.tsx                                      :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/02 14:38:28 by dlesieur          #+#    #+#             */
/*   Updated: 2026/10/26 15:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React from 'react';
import { EditingStatusBar } from '../windowed/WindowedStatusBar';
import { LiveNewButton, LiveNewRowDialog } from './LiveNewRowDialog';
import { useLiveNewRow } from './useLiveNewRow';
import { PropertyConfigPanel } from '../../PropertyConfigPanel';
import { FormulaEditorPanel } from '../../FormulaEditorPanel';
import { useColumnTools } from './useColumnTools';
import { TableHeader } from './TableHeader';
import { TableGroupRows, renderPageRows } from './TableGroupRows';
import { TableRowContextMenu } from './TableRowContextMenu';
import { ViewPaginationBar } from '../shared/ViewPaginationBar';
import { Plus } from 'lucide-react';
import { TableLoadMoreRow } from './TableLoadMoreRow';
import { TableCalculationRow } from './TableCalculationRow';
import { cn } from '../../../utils/cn';
import { useTableViewState } from './useTableViewState';
import { useDefaultTemplateCreate } from '../useDefaultTemplateCreate';
import { useSubItems } from './subItemsContext';
import { SubItemRows } from './SubItemRows';
import { colorForPage } from '../../../lib/conditionalColor';
import type { Page } from '../../../types/database';
import { useStoreApi } from '../../../store/dbms/hardcoded/useDatabaseStore';
import { buildManualRowOrder, buildManualRowOrderAt, type RowDropZone } from '../../../lib/manualRowOrder';
import { cellDomId, GRID_KEY_SHORTCUTS } from './gridKeyboard';
import { groupPresetValue } from '../../../store/slices/storeHelpers';
import { resolvePageSize } from '../../../hooks/useViewPager';
import type { PropertyValue } from '../../../types/database';

/** Renders the full table view with header, rows, grouping, pagination, and cell editing. */
export function TableView({ editingTotal }: { editingTotal?: string } = {}) {
  const toolsRef = React.useRef<ReturnType<typeof useColumnTools>>(new Map());
  const {
    view, database,
    focusedCell, editingCell, selection, clipboard,
    searchQuery, setSearchQuery,
    dragColId, setDragColId,
    configPanel, setConfigPanel,
    formulaEditor, setFormulaEditor,
    tableRef, fillDrag, startFillDrag,
    resizingCol, handleResizeStart, getColWidth,
    visibleProps, filteredVisible, filteredHidden,
    rowMenu, setRowMenu,
    pages, displayedPages, pager,
    handleCellClick, handleCellDoubleClick, handleCellMouseDown, handleCellMouseEnter,
    handleUpdateProperty, handleStopEditing, handleOpenPage, handleFormulaEdit, handleRowMenu, handlePropertyConfig,
    handleHeaderClick, toggleGroup, handleKeyDown, handleGridFocus, handleGridMouseDown,
    addPage, openPage, deletePage, duplicatePage,
    tableStyle, showVerticalLines, wrapContent, showRowNumbers,
    colCount, isGrouped, groupLayout, showMoreInGroup, canCreate,
    virtual,
  } = useTableViewState(toolsRef);

  const tools = useColumnTools(database ?? undefined, pages);
  toolsRef.current = tools;
  const subItems = useSubItems();
  const newRowClass = cn("w-full text-left px-4 py-2.5 text-sm text-ink-muted hover:text-hover-text hover:bg-hover-surface-accent transition-colors flex items-center gap-2 border-b border-transparent hover:border-hover-border-accent");
  const liveNewRow = useLiveNewRow(database);
  const createRecord = useDefaultTemplateCreate(() => { if (database) addPage(database.id); });

  // Row drag (grip on row hover, see MemoTableRow). An edge drop reorders —
  // manualRowOrder in view settings, applied when no user sorts exist — or, for
  // a dragged sub-item, unnests it. A middle drop nests under that row when the
  // host can move rows (sub-items `moveRow`); the host re-validates the move.
  const storeApi = useStoreApi();
  const [dragSource, setDragSource] = React.useState<{ id: string; parentId: string | null } | null>(null);
  const dragSourceRef = React.useRef(dragSource);
  dragSourceRef.current = dragSource;
  const subItemsRef = React.useRef(subItems);
  subItemsRef.current = subItems;
  const [dropTarget, setDropTarget] = React.useState<{ id: string; zone: RowDropZone } | null>(null);
  const pageIdsRef = React.useRef<string[]>([]);
  pageIdsRef.current = pages.map((p: Page) => p.id);
  const viewIdRef = React.useRef<string | null>(null);
  viewIdRef.current = view?.id ?? null;
  const handleRowDragStart = React.useCallback((pageId: string, parentId: string | null = null) => {
    setDragSource({ id: pageId, parentId });
  }, []);
  const handleRowDragEnd = React.useCallback(() => { setDragSource(null); setDropTarget(null); }, []);
  const handleRowDragOver = React.useCallback((pageId: string, zone: RowDropZone) => {
    const next = dragSourceRef.current?.id === pageId ? null : { id: pageId, zone };
    setDropTarget((current) => (current?.id === next?.id && current?.zone === next?.zone ? current : next));
  }, []);
  const handleRowDrop = React.useCallback((targetId: string, zone: RowDropZone) => {
    const source = dragSourceRef.current;
    const viewId = viewIdRef.current;
    setDragSource(null);
    setDropTarget(null);
    if (!source || source.id === targetId) return;
    if (zone === 'nest') {
      if (targetId !== source.parentId) subItemsRef.current?.move(source.id, targetId);
      return;
    }
    if (source.parentId !== null) { subItemsRef.current?.move(source.id, null); return; }
    if (!viewId) return;
    const ids = pageIdsRef.current;
    const order = zone === 'slot'
      ? buildManualRowOrder(ids, source.id, targetId)
      : buildManualRowOrderAt(ids, source.id, targetId, zone === 'after');
    if (order) storeApi.getState().updateViewSettings(viewId, { manualRowOrder: order });
  }, [storeApi]);

  if (!view || !database) return null;

  const groupProperty = view.grouping ? database.properties[view.grouping.propertyId] : undefined;
  const addToGroup = (groupId: string) => {
    const preset = groupProperty ? groupPresetValue(groupProperty, groupId) : undefined;
    const properties = preset && groupProperty ? { [groupProperty.id]: preset.value as PropertyValue } : {};
    liveNewRow.add(properties, () => addPage(database.id, properties));
  };

  const renderAfterRow = subItems
    ? (page: Page): React.ReactNode =>
        subItems.isExpanded(page.id) ? (
          <SubItemRows
            recordId={page.id}
            visibleProps={visibleProps}
            getColWidth={getColWidth}
            titlePropId={database.titlePropertyId}
            colCount={colCount}
            hasGutter={showRowNumbers}
            onRowDragStart={handleRowDragStart}
            onRowDragEnd={handleRowDragEnd}
          />
        ) : null
    : undefined;

  // Manual reorder only makes sense without user sorts or grouping.
  const canReorder = view.sorts.length === 0 && !isGrouped;
  const colorRules = view.settings?.conditionalColors;
  const rowProps = {
    tools, visibleProps, focusedCell, editingCell, fillDrag, selection,
    showRowNumbers, showVerticalLines, wrapContent, getColWidth,
    databaseId: database.id, onCellClick: handleCellClick, onCellDoubleClick: handleCellDoubleClick,
    onCellMouseDown: handleCellMouseDown, onCellMouseEnter: handleCellMouseEnter,
    onUpdateProperty: handleUpdateProperty, onStopEditing: handleStopEditing,
    onOpenPage: handleOpenPage, onFillDragStart: startFillDrag,
    onFormulaEdit: handleFormulaEdit, onRowMenu: handleRowMenu,
    onPropertyConfig: handlePropertyConfig, tableRef,
    rowTint: colorRules?.length
      ? (page: Page) => colorForPage(page, colorRules, database.properties, storeApi.getState().getCellValue)?.tint ?? null
      : undefined,
    canReorder,
    onRowDragStart: handleRowDragStart,
    onRowDragEnd: handleRowDragEnd,
    onRowDragOver: handleRowDragOver,
    onRowDrop: handleRowDrop,
    dropTarget,
    dropEdges: canReorder || dragSource?.parentId != null,
    dropNest: dragSource != null && (subItems?.canMove(dragSource.id) ?? false),
  };

  return (
    <div className={cn("flex-1 flex flex-col min-h-0")}>
      {editingTotal && <EditingStatusBar id={view.databaseId} total={editingTotal} />}
      {!isGrouped && <ViewPaginationBar pager={pager} />}
      {/* isolate: the sticky header (z-30), calculation bar (z-20) and selected
          cells (z-10) are layered against each other only. Without it they
          outranked page menus and the outline rail laid over the table. The
          box already clips its content, so nothing inside can lose by it. */}
      <div className={cn("odb-table-scroll isolate flex-1 overflow-auto bg-surface-primary outline-none [overflow-anchor:none]")}
        tabIndex={0} onKeyDown={handleKeyDown} onFocus={handleGridFocus} onMouseDown={handleGridMouseDown}
        onKeyDownCapture={clipboard.onKeyDownCapture}
        onCopy={clipboard.onCopy} onCut={clipboard.onCut} onPaste={clipboard.onPaste}
        ref={tableRef}
        role="grid"
        aria-multiselectable="true"
        aria-keyshortcuts={GRID_KEY_SHORTCUTS}
        aria-label={`${database.name || 'Database'} table — arrows or Tab to move, type or Enter to edit, Ctrl+Enter to open, Shift+F10 for row menu, Escape to exit`}
        aria-activedescendant={focusedCell ? cellDomId(database.id, focusedCell.pageId, focusedCell.propId) : undefined}>
        {/* Its copy/cut/paste events bubble to the grid's handlers above. */}
        <textarea name="clipboard-sink" ref={clipboard.sinkRef} aria-hidden tabIndex={-1} value="" onChange={() => {}}
          className={cn("fixed top-0 left-0 w-px h-px opacity-0 pointer-events-none resize-none")} />
        <div className={cn("inline-block min-w-full")}>
        {/* Separate borders: collapsed ones are painted by the table as a whole,
            so each row the virtualizer swaps in repainted every visible row
            (12.9k → 3.2k paint ops over 25 scroll frames, measured). Row-level
            borders do not render in this model — they live on the cells.
            table-fixed: a moving row window does not re-measure every mounted row.
            Width is the pixel sum and 100% only the minimum: a 100% width under an
            inline database's max-content embed pushed it to its bleed limit (841 px
            in a 720 px block, the inline-database visual test).
            role="presentation": the scroll box above is the grid, so the table only
            lays out and each row and cell states its own role. A native table under
            a grid is an invalid child to assistive tech (axe aria-required-children). */}
        <table role="presentation" data-table-style={tableStyle}
          style={{
            width: visibleProps.reduce((sum, p) => sum + getColWidth(p.id), 0) + (showRowNumbers ? 40 : 0) + 80,
            minWidth: '100%',
          }}
          className={cn("odb-table table-fixed text-left border-separate border-spacing-0")}>
          <TableHeader
            tools={tools}
            visibleProps={visibleProps} showRowNumbers={showRowNumbers}
            showVerticalLines={showVerticalLines} getColWidth={getColWidth}
            resizingCol={resizingCol} handleResizeStart={handleResizeStart}
            dragColId={dragColId} setDragColId={setDragColId}
            viewId={view.id} databaseId={database.id}
            searchQuery={searchQuery} setSearchQuery={setSearchQuery}
            filteredVisible={filteredVisible} filteredHidden={filteredHidden}
            onHeaderClick={handleHeaderClick}
            onPropertyCreated={handlePropertyConfig}
          />
          <tbody role="rowgroup">
            {virtual.paddingTop > 0 && (
              <tr aria-hidden="true"><td colSpan={colCount} style={{ height: virtual.paddingTop }} className={cn("p-0 border-0")} /></tr>
            )}
            {groupLayout ? (
              <TableGroupRows
                items={groupLayout.items.slice(virtual.firstIndex, virtual.lastIndex + 1)}
                firstIndex={virtual.firstIndex} measureRow={virtual.measureRow}
                colCount={colCount} pageSize={resolvePageSize(view.settings?.loadLimit)}
                onToggleGroup={toggleGroup} onAddToGroup={canCreate ? addToGroup : undefined} onShowMore={showMoreInGroup}
                {...rowProps}
              />
            ) : (
              renderPageRows(displayedPages.slice(virtual.firstIndex, virtual.lastIndex + 1), rowProps, virtual.firstIndex, virtual.measureRow, renderAfterRow)
            )}
            {virtual.paddingBottom > 0 && (
              <tr aria-hidden="true"><td colSpan={colCount} style={{ height: virtual.paddingBottom }} className={cn("p-0 border-0")} /></tr>
            )}
            {!isGrouped && pager.hasNext && (
              <TableLoadMoreRow colCount={colCount} shown={pager.end} total={pager.total}
                onLoadMore={pager.loadMore} onShowAll={pager.showAll} />
            )}
            {canCreate && <tr role="row">
              <td role="gridcell" colSpan={colCount} className={cn("p-0")}>
                {liveNewRow.mount ? (
                  <LiveNewButton key={database.id} mount={liveNewRow.mount} above className={newRowClass}>
                    <Plus className="w-4 h-4" /> New
                  </LiveNewButton>
                ) : (
                  <button onClick={createRecord} className={newRowClass}>
                    <Plus className="w-4 h-4" /> New
                  </button>
                )}
              </td>
            </tr>}
          </tbody>
          <TableCalculationRow viewId={view.id} pages={pages} visibleProps={visibleProps}
            calculations={view.settings?.columnCalculations} getColWidth={getColWidth}
            showRowNumbers={showRowNumbers} />
        </table>
      </div>

      {liveNewRow.mount && liveNewRow.preset && (
        <LiveNewRowDialog database={database} mount={liveNewRow.mount} preset={liveNewRow.preset} onClose={liveNewRow.close} />
      )}
      {configPanel && (
        <PropertyConfigPanel property={configPanel.prop} databaseId={database.id}
          tool={tools.get(configPanel.prop.id)}
          viewId={view.id} position={configPanel.position} onClose={() => setConfigPanel(null)} />
      )}
      {formulaEditor && (
        <FormulaEditorPanel databaseId={database.id} propertyId={formulaEditor.propId}
          onClose={() => setFormulaEditor(null)} />
      )}
      {rowMenu && (
        <TableRowContextMenu rowMenu={rowMenu} onClose={() => setRowMenu(null)}
          openPage={openPage} duplicatePage={duplicatePage} deletePage={deletePage} returnFocusRef={tableRef} />
      )}
      </div>
    </div>
  );
}
