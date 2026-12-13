/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   MemoTableRow.tsx                                   :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:37:50 by dlesieur          #+#    #+#             */
/*   Updated: 2026/10/26 15:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React from 'react';
import type { ColumnTool } from '../../../store/live/columnTool';
import type { SchemaProperty, Page, PropertyValue } from '../../../types/database';
import { CURSORS } from '../../ui/cursors';
import { ChevronRight, MoreHorizontal } from 'lucide-react';
import { renderCellContent, type CellRendererProps } from './CellRenderer';
import { useStoreApi } from '../../../store/dbms/hardcoded/useDatabaseStore';
import { useSubItems } from './subItemsContext';
import { GripHandleIcon } from '../../ui/Icons';
import { cn } from '../../../utils/cn';
import { cellDomId } from './gridKeyboard';
import { rowDropZone, type RowDropZone } from '../../../lib/manualRowOrder';
import { isRowLocked } from './rowLock';

/** Props for the memoized table row component. */
export interface MemoTableRowProps {
  page: Page;
  rowIdx: number;
  tools: ReadonlyMap<string, ColumnTool>;
  visibleProps: SchemaProperty[];
  focusedPropId: string | null;
  editingPropId: string | null;
  /** Typed character that started the edit (type-to-edit); replaces the text. */
  editSeed?: string;
  /** ANY fill drag is in progress — drives the crosshair cursor. Changes only
   *  at drag start/end, never per mousemove. */
  fillDragActive: boolean;
  /** The dragged column's prop id when THIS row is inside the fill range, else
   *  null. Scalar (not the drag-state object, whose identity changes per
   *  mousemove) so React.memo holds for the rows the drag doesn't touch. */
  fillRangePropId: string | null;
  /** Column span of a multi-cell selection when THIS row is in it, else -1/-1.
   *  Scalars, so rows outside the selection keep their memo. */
  selectedColStart: number;
  selectedColEnd: number;
  showRowNumbers: boolean;
  showVerticalLines: boolean;
  wrapContent: boolean;
  getColWidth: (propId: string) => number;
  databaseId: string;
  onCellClick: (pageId: string, propId: string, type: string, currentValue: PropertyValue, shiftKey?: boolean) => void;
  onCellDoubleClick: (pageId: string, propId: string, type: string) => void;
  onCellMouseDown: (pageId: string, propId: string, shiftKey: boolean) => void;
  onCellMouseEnter: (pageId: string, propId: string) => void;
  onUpdateProperty: (pageId: string, propId: string, value: PropertyValue) => void;
  onStopEditing: () => void;
  onOpenPage: (pageId: string) => void;
  onFillDragStart: (propId: string, rowIdx: number) => void;
  onFormulaEdit: (propId: string) => void;
  onRowMenu: (pageId: string, x: number, y: number) => void;
  onPropertyConfig: (prop: SchemaProperty, position: { top: number; left: number }) => void;
  tableRef: React.RefObject<HTMLDivElement | null>;
  /** Conditional-color background (translucent token tint), if matched. */
  tint?: string | null;
  /** Virtualizer row-measure ref (windowed body) — attaches to the <tr>. */
  measureRef?: (el: HTMLTableRowElement | null) => void;
  /** The row's index in the virtualizer when it differs from `rowIdx`
   *  (grouped bodies interleave header and footer rows). */
  virtualIndex?: number;
  /** Row drag-reorder (manual order): off under user sorts / grouping. */
  canReorder?: boolean;
  onRowDragStart?: (pageId: string) => void;
  onRowDragEnd?: () => void;
  onRowDragOver?: (pageId: string, zone: RowDropZone) => void;
  onRowDrop?: (pageId: string, zone: RowDropZone) => void;
  /** Where the drag would land on THIS row, else null — paints the edge or outline. */
  dropZone?: RowDropZone | null;
  /** The current drag can land on a row's top/bottom edge (reorder or unnest). */
  dropEdges?: boolean;
  /** The current drag can nest under a row that takes sub-items. */
  dropNest?: boolean;
}

const DROP_ZONE_CLASS: Record<RowDropZone, string> = {
  slot: 'shadow-[inset_0_2px_0_0_var(--color-accent)]',
  before: 'shadow-[inset_0_2px_0_0_var(--color-accent)]',
  after: 'shadow-[inset_0_-2px_0_0_var(--color-accent)]',
  nest: 'shadow-[inset_0_0_0_2px_var(--color-accent)]',
};

const RESIZE_CELL_CLASS = '[[data-col-resizing]_&]:[content-visibility:auto] [[data-col-resizing]_&]:[contain-intrinsic-size:auto_20px]';
const GRIP_ICON = <GripHandleIcon className="w-[10px] h-[14px]" />;
const MORE_ICON = <MoreHorizontal className="w-3.5 h-3.5" />;

/** Cell frame classes. Editing keeps the frame but drops the selection tint,
 *  so a cell being typed into no longer looks the same as a selected one. */
function focusRingClass(isFocused: boolean, inFillRange: boolean, isEditing: boolean): string {
  if (isEditing) return 'ring-2 ring-ring-success ring-inset bg-surface-primary z-10';
  if (isFocused) return 'ring-2 ring-ring-success ring-inset bg-emerald-surface z-10 shadow-[inset_0_0_0_1px_var(--color-inset-success)]';
  if (inFillRange) return 'ring-1 ring-ring-success-soft ring-inset bg-emerald-surface2 z-[5]';
  return '';
}

interface RowControlsProps {
  pageId: string;
  canReorder?: boolean;
  /** The row can be dragged under another row (host sub-items `moveRow`). */
  canMove: boolean;
  subItems: ReturnType<typeof useSubItems>;
  expanded: boolean;
  /** Overlay the first cell (no gutter column) instead of filling the gutter. */
  floating: boolean;
  onRowDragStart?: (pageId: string) => void;
  onRowDragEnd?: () => void;
}

/** Drag grip + sub-item expand, revealed on row hover. */
function RowControls({ pageId, canReorder, canMove, subItems, expanded, floating, onRowDragStart, onRowDragEnd }: Readonly<RowControlsProps>) {
  const showGrip = canReorder || canMove;
  if (!showGrip && !subItems) return null;
  const place = floating
    ? 'absolute left-1 top-1/2 -translate-y-1/2 z-10'
    : 'absolute inset-0 justify-center';
  return (
    // Its own mousedown must not start a cell selection under it.
    <div className={cn(`${place} flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100`)}
      onMouseDown={e => e.stopPropagation()}>
      {showGrip && (
        <button type="button" aria-label={canMove ? "Drag to move record" : "Drag to reorder record"}
          title={canMove ? "Drag to move, or onto a row to nest it" : "Drag to reorder"}
          draggable tabIndex={-1}
          className={cn("shrink-0 flex h-6 w-6 min-h-[24px] min-w-[24px] items-center justify-center rounded text-ink-muted hover:text-hover-text hover:bg-hover-surface2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--osio-focus-ring-color)] cursor-grab active:cursor-grabbing")}
          onDragStart={e => { e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; onRowDragStart?.(pageId); }}
          onDragEnd={e => { e.stopPropagation(); onRowDragEnd?.(); }}>
          {GRIP_ICON}
        </button>
      )}
      {subItems && (
        <button type="button" aria-label={expanded ? "Collapse sub-items" : "Expand sub-items"}
          className={cn("shrink-0 flex h-6 w-6 min-h-[24px] min-w-[24px] items-center justify-center rounded text-ink-muted hover:text-hover-text hover:bg-hover-surface2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--osio-focus-ring-color)]")}
          onClick={e => { e.stopPropagation(); subItems.toggle(pageId); }}>
          <ChevronRight className={cn(`w-3 h-3 transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`)} />
        </button>
      )}
    </div>
  );
}

/** The first cell's left padding when the row controls float in it: a lane of their
 *  own (grip 24px, chevron 24px, from 4px in), so they never cover its text. */
function floatingLanePadding(showGrip: boolean, hasSubItems: boolean): string {
  if (showGrip && hasSubItems) return 'pl-14';
  return showGrip || hasSubItems ? 'pl-8' : 'pl-3';
}

/** Memoized table row that only re-renders when its own data changes. */
export const MemoTableRow = React.memo(function MemoTableRow(props: MemoTableRowProps) {
  const {
    page, rowIdx, tools, visibleProps, focusedPropId, editingPropId, editSeed,
    fillDragActive, fillRangePropId, selectedColStart, selectedColEnd, showRowNumbers, showVerticalLines, wrapContent,
    getColWidth, databaseId, onCellClick, onCellDoubleClick, onCellMouseDown, onCellMouseEnter, onUpdateProperty, onStopEditing,
    onOpenPage, onFillDragStart, onFormulaEdit, onRowMenu, onPropertyConfig, tableRef,
  } = props;

  const storeApi = useStoreApi();
  const subItems = useSubItems();
  const locked = isRowLocked(page.id, subItems?.isRowLocked);
  const expanded = subItems?.isExpanded(page.id) ?? false;
  const cellBorder = showVerticalLines ? 'border-r border-line' : '';
  const canMove = locked ? false : (subItems?.canMove(page.id) ?? false);
  const firstCellPadding = showRowNumbers ? 'pl-3' : floatingLanePadding((!locked && Boolean(props.canReorder)) || canMove, Boolean(subItems));
  const allowed = { edges: Boolean(props.dropEdges), nest: Boolean(props.dropNest) && canMove };
  const acceptsDrop = allowed.edges || allowed.nest;
  const zoneAt = (e: React.DragEvent<HTMLTableRowElement>): RowDropZone | null => {
    const box = e.currentTarget.getBoundingClientRect();
    return rowDropZone(e.clientY - box.top, box.height, allowed);
  };
  const controls = (
    <RowControls pageId={page.id} canReorder={locked ? false : props.canReorder} canMove={canMove} subItems={subItems} expanded={expanded}
      floating={!showRowNumbers} onRowDragStart={props.onRowDragStart} onRowDragEnd={props.onRowDragEnd} />
  );

  const propById = React.useMemo(() => {
    const map = new Map<string, SchemaProperty>();
    for (const p of visibleProps) map.set(p.id, p);
    return map;
  }, [visibleProps]);

  const cellFromEvent = (e: React.MouseEvent<HTMLTableRowElement>) => {
    const td = (e.target as HTMLElement | null)?.closest<HTMLTableCellElement>('td[data-col]');
    const propId = td?.getAttribute('data-col');
    return propId ? propById.get(propId) : undefined;
  };

  return (
    <tr ref={props.measureRef} data-row-idx={rowIdx} data-index={props.virtualIndex ?? rowIdx} data-page-id={page.id}
      role="row"
      className={props.dropZone ? `group hover:bg-hover-surface-soft ${DROP_ZONE_CLASS[props.dropZone]}` : 'group hover:bg-hover-surface-soft'}
      style={props.tint ? { backgroundColor: props.tint } : undefined}
      onMouseDown={e => {
        if (e.button !== 0) return;
        const prop = cellFromEvent(e);
        if (prop) onCellMouseDown(page.id, prop.id, e.shiftKey);
      }}
      onClick={e => {
        if (locked) return;
        const prop = cellFromEvent(e);
        if (prop) onCellClick(page.id, prop.id, prop.type, page.properties[prop.id], e.shiftKey);
      }}
      onDoubleClick={e => {
        if (locked) return;
        const prop = cellFromEvent(e);
        if (prop) onCellDoubleClick(page.id, prop.id, prop.type);
      }}
      onDragOver={acceptsDrop ? e => { const zone = zoneAt(e); if (zone) { e.preventDefault(); props.onRowDragOver?.(page.id, zone); } } : undefined}
      onDrop={acceptsDrop ? e => { const zone = zoneAt(e); if (zone) { e.preventDefault(); props.onRowDrop?.(page.id, zone); } } : undefined}>
      {/* The leading gutter is a real column only with row numbers; otherwise
          the row controls float over the first cell's left edge on hover, so an
          empty column never draws a border that group rows interrupt. */}
      {showRowNumbers && (
        <td role="gridcell" className={cn("w-10 min-w-10 px-1 py-1.5 border-r border-b border-line text-center align-middle relative")}>
          <span className={cn("text-xs text-ink-muted tabular-nums group-hover:opacity-0")}>{rowIdx + 1}</span>
          {controls}
        </td>
      )}

      {visibleProps.map((prop, colIdx) => {
        const value = page.properties[prop.id];
        const isFocused = focusedPropId === prop.id;
        const isEditing = !locked && editingPropId === prop.id;
        const inSelection = colIdx >= selectedColStart && colIdx <= selectedColEnd;
        const ring = focusRingClass(isFocused, fillRangePropId === prop.id || inSelection, isEditing);

        const cellProps: CellRendererProps = {
          tool: tools.get(prop.id),
          prop, page, value, isEditing, editSeed: isEditing ? editSeed : undefined, wrapContent, databaseId,
          onUpdate: locked ? () => undefined : onUpdateProperty, onStopEditing, onOpenPage,
          onFormulaEdit: locked ? () => undefined : onFormulaEdit, onPropertyConfig, tableRef, storeApi,
        };

        let cellCursor: string | undefined;
        if (fillDragActive) cellCursor = CURSORS.crosshair;
        else if (isEditing) cellCursor = undefined;
        else cellCursor = CURSORS.cell;

        // A resize drag rewrites this width in place through data-col (useColumnResize).
        const width = `${getColWidth(prop.id)}px`;
        return (
          <td key={prop.id} data-col={prop.id}
            id={cellDomId(databaseId, page.id, prop.id)}
            role="gridcell"
            aria-selected={isFocused || inSelection}
            className={`${colIdx === 0 ? firstCellPadding : 'pl-3'} pr-3 py-1.5 ${cellBorder} border-b border-line ${isFocused ? 'overflow-visible' : 'overflow-hidden'} ${wrapContent ? 'align-top' : 'align-middle'} relative ${ring}`}
            style={{
              width, minWidth: width, maxWidth: width,
              cursor: cellCursor,
            }}
            onMouseEnter={() => onCellMouseEnter(page.id, prop.id)}>
            {/* A wide table scrolls most columns out of view, yet every repaint
                still recorded their cells: a column resize dropped 1 frame in 4
                (31/118 > 16.7 ms on live). Skipping offscreen contents: 3/118.
                Only while a column is dragged (useColumnResize flags the table):
                left on, a fast scroll showed rows before their contents were
                drawn (blank cells on 36/36 moving frames of sakila customer;
                0/36 with it off). The focused cell opts out, since containment
                clips its editor.
                Caveat: during a drag a wrapped cell off screen counts as 20 px
                tall, so a row can change height until the drag ends. */}
            <div className={isFocused || isEditing ? undefined : RESIZE_CELL_CLASS}>
              {renderCellContent(cellProps)}
            </div>
            {colIdx === 0 && !showRowNumbers && !isEditing && controls}
            {isFocused && !isEditing && !locked && (
              <button type="button" className={cn("absolute w-[7px] h-[7px] bg-emerald border border-surface-primary rounded-[1px] z-20 p-0 appearance-none outline-none")}
                style={{ bottom: -3, right: -3, cursor: CURSORS.crosshair }}
                tabIndex={-1}
                aria-label="Fill handle"
                onMouseDown={e => { e.stopPropagation(); e.preventDefault(); onFillDragStart(prop.id, rowIdx); }} />
            )}
          </td>
        );
      })}

      <td role="gridcell" className={cn("border-b border-line px-1")}>
        <button aria-label="Row options" tabIndex={-1} className={cn("p-1 min-h-[24px] min-w-[24px] text-ink-muted hover:text-hover-text opacity-0 group-hover:opacity-100 rounded hover:bg-hover-surface2")}
          onClick={e => { const r = e.currentTarget.getBoundingClientRect(); onRowMenu(page.id, r.left, r.bottom); }}>
          {MORE_ICON}
        </button>
      </td>
      <td role="gridcell" className={cn("border-b border-line")} />
    </tr>
  );
});
