/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   SubItemRows.tsx                                    :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/26 08:15:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/10/29 15:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * Renders a record row's sub-items as real, column-aligned table rows (Notion
 * "nested in toggle"): the title sits indented in the title column; a sub-item
 * that maps to a row already in the table's state (a real child record) fills the
 * other columns from that row, while a note shows only its title. A trailing
 * "New sub-item" row adds one. Pulls data/handlers from the sub-items context.
 */

import { isLiveDatabaseId } from '../../../store/live/liveTypes';
import React from 'react';
import { CornerDownRight, Plus } from 'lucide-react';
import { GripHandleIcon } from '../../ui/Icons';
import type { PropertyValue, SchemaProperty } from '../../../types/database';
import { formatCellValue } from '../../../utils/format';
import { useDatabaseStore } from '../../../store/dbms/hardcoded/useDatabaseStore';
import { useSubItems } from './subItemsContext';
import { cn } from '../../../utils/cn';
import { canCreateSubItem } from './rowLock';

interface SubItemRowsProps {
  recordId: string;
  visibleProps: SchemaProperty[];
  getColWidth: (propId: string) => number;
  titlePropId?: string;
  colCount: number;
  /** The row-number gutter column is rendered. */
  hasGutter: boolean;
  /** A sub-item's grip started a drag; the parent is `recordId`. */
  onRowDragStart?: (rowId: string, parentId: string) => void;
  onRowDragEnd?: () => void;
}

/** A child record's cell as its column shows it (option label, formatted date), blank when empty. */
export function subItemCellText(value: PropertyValue | undefined, prop: SchemaProperty, isLiveRow = false): string {
  if (value == null || value === '') return '';
  if (Array.isArray(value)) {
    return value.map((v) => prop.options?.find((o) => o.id === v)?.value ?? (v == null ? '' : String(v))).filter(Boolean).join(', ');
  }
  if (typeof value === 'object') return '';
  return formatCellValue(value, prop, isLiveRow);
}

export function SubItemRows(props: Readonly<SubItemRowsProps>) {
  const { recordId, visibleProps, getColWidth, titlePropId, colCount, hasGutter, onRowDragStart, onRowDragEnd } = props;
  const sub = useSubItems();
  const pages = useDatabaseStore((s) => s.pages);
  if (!sub) return null;
  // A locked row (an attached database) still lists what is under it; it only takes no new one.
  const canCreate = canCreateSubItem(recordId, sub.isRowLocked);

  const { rows, loading } = sub.rowsFor(recordId);
  // The indent/connector anchors on the title column when it's visible, else the
  // first visible column — so the nesting cue always shows (live mounts often
  // hide the title column). `titlePropId` is read for that preference.
  const preferredId = titlePropId ?? visibleProps.find((p) => p.type === 'title')?.id;
  const anchorId = (preferredId && visibleProps.some((p) => p.id === preferredId)) ? preferredId : visibleProps[0]?.id;
  const spanRest = hasGutter ? colCount - 1 : colCount;

  return (
    <>
      {loading && rows.length === 0 && (
        <tr role="row">
          {hasGutter && <td role="gridcell" className={cn("w-10 border-r border-b border-line bg-surface-secondary-soft2")} />}
          <td role="gridcell" colSpan={spanRest} className={cn("border-b border-line bg-surface-secondary-soft2 py-1.5 pl-10 text-sm text-ink-muted")}>Loading sub-items…</td>
        </tr>
      )}
      {rows.map((row) => {
        const page = row.pageId ? pages[row.pageId] : undefined;
        return (
          <tr key={row.id} role="row" className={cn("group/sub cursor-pointer bg-surface-secondary-soft2 hover:bg-hover-surface-soft")} onClick={() => sub.open(row.id)}>
            {hasGutter && <td role="gridcell" className={cn("w-10 border-r border-b border-line")} />}
            {visibleProps.map((prop) => {
              const w = getColWidth(prop.id);
              const style = { width: w, minWidth: w, maxWidth: w };
              const isAnchor = prop.id === anchorId;
              const pageVal = page ? subItemCellText(page.properties[prop.id], prop, isLiveDatabaseId(page.databaseId)) : '';
              const text = isAnchor ? (pageVal || row.title || 'Untitled') : pageVal;
              return (
                <td key={prop.id} data-col={prop.id} role="gridcell" style={style} className={cn("overflow-hidden border-r border-b border-line px-3 py-1.5 align-middle")}>
                  <div className={cn("flex items-center gap-1.5 text-sm", isAnchor ? "pl-6 text-ink" : "text-ink-muted")}>
                    {isAnchor && sub.canMove(row.id) && (
                      <button type="button" aria-label="Drag to move sub-item" title="Drag onto a row to move it, or to a row's edge to unnest it"
                        draggable tabIndex={-1}
                        className={cn("-ml-5 shrink-0 p-0.5 rounded text-ink-muted opacity-0 group-hover/sub:opacity-100 hover:text-hover-text hover:bg-hover-surface2 cursor-grab active:cursor-grabbing")}
                        onClick={e => e.stopPropagation()}
                        onDragStart={e => { e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; onRowDragStart?.(row.id, recordId); }}
                        onDragEnd={e => { e.stopPropagation(); onRowDragEnd?.(); }}>
                        <GripHandleIcon className={cn("w-[10px] h-[14px]")} />
                      </button>
                    )}
                    {isAnchor && <CornerDownRight className={cn("h-3 w-3 shrink-0 text-ink-muted")} />}
                    <span className={cn("truncate", isAnchor && "font-medium")}>{text}</span>
                  </div>
                </td>
              );
            })}
            <td role="gridcell" className={cn("border-b border-line")} />
            <td role="gridcell" className={cn("border-b border-line")} />
          </tr>
        );
      })}
      {canCreate && <tr role="row" className={cn("cursor-pointer hover:bg-hover-surface-accent3")} onClick={() => sub.create(recordId)}>
        {hasGutter && <td role="gridcell" className={cn("w-10 border-r border-b border-line")} />}
        <td role="gridcell" colSpan={spanRest} className={cn("border-b border-line py-1.5")}>
          <div className={cn("flex items-center gap-1.5 pl-9 text-sm text-ink-muted hover:text-hover-text")}>
            <Plus className={cn("h-3.5 w-3.5")} /> New sub-item
          </div>
        </td>
      </tr>}
    </>
  );
}
