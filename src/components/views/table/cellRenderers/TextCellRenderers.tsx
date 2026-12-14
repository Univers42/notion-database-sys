/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   TextCellRenderers.tsx                              :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/05/18 21:19:17 by dlesieur          #+#    #+#             */
/*   Updated: 2026/05/18 21:19:17 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   TextCellRenderers.tsx                               :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:37:45 by dlesieur          #+#    #+#             */
/*   Updated: 2026/04/05 10:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React from 'react';
import type { CellRendererProps } from '../CellRenderer';
import type { PropertyValue } from '../../../../types/database';
import { ArrowUpRight } from 'lucide-react';
import { cn } from '../../../../utils/cn';
import { formatLiveNumber, formatYearValue } from '../../../../utils/format';
import { isLiveDatabaseId } from '../../../../store/live/liveTypes';
import { columnToolNote } from '../../../../store/live/columnTool';
import { isJsonCellReadOnly, JSON_UNSAFE_INTEGER_REASON, validateJsonCellText } from '../../../../store/live/jsonCellEdit';
import { validateTemporalTextInput } from '../../../../store/live/temporalCellEdit';
import { textCapOf } from '../../../../store/live/textCap';
import { InlineInput } from './InlineInput';

/** Live cells keep engine NULL and '' apart: NULL draws the muted word NULL,
 *  '' draws nothing. Returns undefined when the legacy rendering applies
 *  (non-live table, or a value that is neither NULL nor ''). */
const NULL_CELL = <span className="text-ink-muted">NULL</span>;
const EMPTY_CELL = <span className="text-ink-muted">Empty</span>;

export function liveNullOrBlank(value: PropertyValue, databaseId: string): React.ReactNode | undefined {
  if (!isLiveDatabaseId(databaseId)) return undefined;
  if (value === null) return NULL_CELL;
  if (value === '') return null;
  return undefined;
}

const OPEN_ICON = <ArrowUpRight className="w-3 h-3" />;
// The doubled space is the markup live-null-empty.test.ts pins for non-live cells.
const TEXT_CELL_TRUNCATE = 'text-sm text-ink min-h-[20px] flex-1 min-w-0  truncate max-w-full';
const TEXT_CELL_WRAP = 'text-sm text-ink min-h-[20px] flex-1 min-w-0  whitespace-pre-wrap break-words';
const TITLE_CELL_TRUNCATE = 'text-sm text-ink min-h-[20px] flex-1 min-w-0 font-medium truncate max-w-full';
const TITLE_CELL_WRAP = 'text-sm text-ink min-h-[20px] flex-1 min-w-0 font-medium whitespace-pre-wrap break-words';

/** Renders a title or text cell with inline editing and an "Open" button for title type. */
export function renderTitleOrText(p: CellRendererProps): React.ReactNode {
  const { prop, page, value, isEditing, wrapContent, onUpdate, onStopEditing, onOpenPage, tableRef, databaseId } = p;
  const jsonCell = p.tool?.family === 'json' && !p.tool.readOnly;
  const jsonLocked = jsonCell && isJsonCellReadOnly(value);
  // The grid activates cells by property type alone, so a locked tool (opaque
  // value, engine-generated identity, unsafe JSON integer) must refuse the editor here instead.
  if (isEditing && !p.tool?.readOnly && !jsonLocked) {
    const validate = jsonCell
      ? validateJsonCellText
      : p.tool && !p.tool.advisory && !p.tool.hinted
        ? (text: string) => validateTemporalTextInput(text, p.tool)
        : undefined;
    const note = p.tool ? columnToolNote(p.tool) : undefined;
    return (
      <InlineInput cap={textCapOf(p.tool)} validate={validate} title={note} value={p.editSeed ?? (value || '')} onChange={v => onUpdate(page.id, prop.id, v)} onStop={onStopEditing}
        tableRef={tableRef} multiline={prop.type === 'text' || prop.type === 'title'} />
    );
  }
  const liveCell = liveNullOrBlank(value, databaseId);
  const content = liveCell !== undefined ? liveCell : (value || EMPTY_CELL);
  if (prop.type !== 'title') {
    return (
      <div className="flex items-center gap-1" title={jsonLocked ? JSON_UNSAFE_INTEGER_REASON : undefined}>
        <div className={wrapContent ? TEXT_CELL_WRAP : TEXT_CELL_TRUNCATE}>{content}</div>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <div className={wrapContent ? TITLE_CELL_WRAP : TITLE_CELL_TRUNCATE}>
        {content}
      </div>
      <button tabIndex={-1} className="shrink-0 flex items-center gap-0.5 text-[10px] font-medium text-accent-text-soft bg-accent-soft hover:bg-hover-accent-muted px-1.5 py-0.5 rounded opacity-0 group-hover:opacity-100 whitespace-nowrap"
        onClick={e => { e.stopPropagation(); onOpenPage(page.id); }}>
        {OPEN_ICON} OPEN
      </button>
    </div>
  );
}

/** Renders a number cell with inline editing. */
export function renderNumber(p: CellRendererProps): React.ReactNode {
  const { page, prop, value, isEditing, onUpdate, onStopEditing, tableRef, databaseId } = p;
  if (isEditing) {
    return (
      <InlineInput type="number" value={p.editSeed ?? value ?? ''}
        onChange={v => onUpdate(page.id, prop.id, v)}
        onStop={onStopEditing} tableRef={tableRef} className={cn("tabular-nums text-ink")} />
    );
  }
  const isYear = prop.typeContract?.family === 'year' && !prop.typeContract.affinity;
  const liveCell = liveNullOrBlank(value, databaseId);
  return (
    <div className={cn("text-sm text-ink tabular-nums truncate")}>
      {liveCell !== undefined ? liveCell
        : value != null && value !== ''
          ? (isYear ? formatYearValue(value) : formatLiveNumber(value, isLiveDatabaseId(databaseId)))
        : <span className={cn("text-ink-muted")}>Empty</span>}
    </div>
  );
}

/** Renders an email, URL, or phone cell as a styled link. */
export function renderEmailUrlPhone(p: CellRendererProps): React.ReactNode {
  const { page, prop, value, isEditing, wrapContent, onUpdate, onStopEditing, tableRef, databaseId } = p;
  if (isEditing) {
    return <InlineInput cap={textCapOf(p.tool)} value={p.editSeed ?? (value || '')} onChange={v => onUpdate(page.id, prop.id, v)} onStop={onStopEditing} tableRef={tableRef} />;
  }
  const liveCell = liveNullOrBlank(value, databaseId);
  if (liveCell !== undefined) return liveCell;
  return value
    ? <span className={cn(`text-sm text-accent-text-light underline block ${wrapContent ? 'break-all' : 'truncate'}`)}>{value}</span>
    : <span className={cn("text-ink-muted text-sm")}>Empty</span>;
}
