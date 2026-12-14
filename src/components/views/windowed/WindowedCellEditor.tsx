/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   WindowedCellEditor.tsx                             :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useLayoutEffect, useRef, useState } from 'react';
import type { WindowEdits } from '../../../store/window/windowEdits';
import type { WindowCellValue } from '../../../store/window/windowQuery';
import type { RelationTarget } from '../../../store/window/relationTitles';
import type { ColumnTool } from '../../../store/live/columnTool';
import { mysqlSetValues, tagsOfCell } from '../../../store/live/liveTagColumns';
import { usesNumberEditor } from '../../../store/live/numberCellEdit';
import { usesTemporalEditor } from '../../../store/live/temporalCellEdit';
import type { SchemaProperty } from '../../../types/database';
import { renderCellContent, type CellRendererProps } from '../table/CellRenderer';
import { renderCheckbox, renderDate, renderMultiSelect, renderSelect } from '../table/cellRenderers';
import { formatLiveNumber, formatYearValue } from '../../../utils/format';
import { ArrowUpRight } from 'lucide-react';

interface Props {
  edits: WindowEdits;
  identity: readonly string[];
  column: string;
  initial: string;
  close: () => void;
}

function TextEditor(props: Props) {
  const input = useRef<HTMLInputElement>(null);
  const opened = useRef(props);
  useLayoutEffect(() => {
    const node = input.current;
    if (!node) return;
    const { edits, identity, column, close } = opened.current;
    // A single-line input strips newlines even before the user types.
    const initial = node.value;
    let finished = false;
    function finish(cancel = false) {
      if (finished || !node) return;
      finished = true;
      if (!cancel && node.value !== initial) void edits.commit({ identity, column, text: node.value });
    }
    // The grid listens for native navigation keys before React receives them.
    function key(event: KeyboardEvent) {
      event.stopPropagation();
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      finish(event.key === 'Escape');
      close();
    }
    node.addEventListener('keydown', key);
    node.focus({ preventScroll: true });
    node.select();
    return () => {
      node.removeEventListener('keydown', key);
      // Virtualization can remove the focused input without dispatching blur.
      finish();
    };
  }, []);
  return <input ref={input} name="cell-edit" aria-label={props.column} defaultValue={props.initial}
    onBlur={props.close} className="absolute inset-0 h-[34px] w-full bg-surface-primary px-2 outline outline-1" />;
}

const empty = <span className="text-ink-muted">Empty</span>;
const nullCell = <span className="text-ink-muted">NULL</span>;
const checked = renderCheckbox(true, true);
const unchecked = renderCheckbox(false, true);
const mixed = renderCheckbox(null, true);
const arrow = <ArrowUpRight className="w-2.5 h-2.5 shrink-0" />;
const chip = 'inline-flex w-[140px] items-center gap-1 rounded bg-surface-tertiary px-1.5 py-0.5 align-middle text-xs font-medium';
const pending = chip + ' text-ink-muted';

function relationChip(target: RelationTarget, key: string) {
  const title = target.title(key);
  return (
    <span className={title === undefined ? pending : chip}
      title={title === null ? `no row with this key in ${target.table}` : undefined}>
      {arrow}<span className="truncate">{title ?? key}</span>
    </span>
  );
}

function ignore() {
  // Windowed rows have no backing page to navigate or configure.
}

function baseProps(databaseId: string, storeApi: CellRendererProps['storeApi'], prop: SchemaProperty,
  tool: ColumnTool | undefined, tableRef: CellRendererProps['tableRef']): CellRendererProps {
  return {
    databaseId, storeApi, prop, tool, value: null, isEditing: false, wrapContent: false,
    page: { id: '', databaseId, properties: {}, content: [], createdAt: '', updatedAt: '', createdBy: '', lastEditedBy: '' },
    tableRef, onUpdate: ignore, onStopEditing: ignore, onOpenPage: ignore,
    onFormulaEdit: ignore, onPropertyConfig: ignore,
  };
}

function choices(raw: WindowCellValue, set: boolean) {
  if (raw === null || raw === '') return [];
  return set ? String(raw).split(',') : tagsOfCell(raw) ?? [String(raw)];
}

export function checkboxOn(value: WindowCellValue) {
  return Boolean(value) && value !== '0' && value !== 'false';
}

function draw(base: CellRendererProps, value: WindowCellValue, target?: RelationTarget): React.ReactNode {
  const { prop } = base;
  if (target) return value === null ? empty : relationChip(target, String(value));
  if (prop.type === 'checkbox') return value === null ? mixed : checkboxOn(value) ? checked : unchecked;
  if (value === null) return prop.type === 'title' ? null : nullCell;
  if (value === '') return null;
  if (prop.type === 'select') return renderSelect({ ...base, value });
  if (prop.type === 'date') return renderDate({ ...base, value });
  if (prop.type === 'number') {
    const year = prop.typeContract?.family === 'year' && !prop.typeContract.affinity;
    return year ? formatYearValue(value) : formatLiveNumber(value, true);
  }
  return String(value);
}

export function prepareCell(databaseId: string, storeApi: CellRendererProps['storeApi'], prop: SchemaProperty,
  tool: ColumnTool | undefined, target?: RelationTarget, tableRef: CellRendererProps['tableRef'] = { current: null }) {
  const base = baseProps(databaseId, storeApi, prop, tool, tableRef);
  const set = Boolean(mysqlSetValues(prop.nativeType));
  // Caveat: only repeated values benefit. Bound retained elements for high-cardinality columns.
  const nodes = new Map<WindowCellValue, React.ReactNode>();
  const waiting = target && new Map<WindowCellValue, React.ReactNode>();
  let generation = target?.generation;
  function render(value: WindowCellValue) {
    if (generation !== target?.generation) {
      nodes.clear();
      generation = target?.generation;
    }
    const cache = waiting && target && value !== null && target.title(String(value)) === undefined
      ? waiting : nodes;
    if (cache.has(value)) return cache.get(value);
    const node = prop.type === 'multi_select'
      ? renderMultiSelect({ ...base, value: choices(value, set) }) : draw(base, value, target);
    if (cache.size >= 1024) cache.clear();
    cache.set(value, node);
    return node;
  }
  return { base, render, set };
}

type EditorProps = Props & { display?: ReturnType<typeof prepareCell>; value: WindowCellValue };

export function WindowedCellEditor(props: EditorProps) {
  const { display, value, close, edits, identity, column } = props;
  const [draft, setDraft] = useState<unknown>(() => display?.base.prop.type === 'multi_select'
    ? choices(value, display.set) : value);
  const original = useRef(draft);
  const base = display?.base;
  if (!base) return <TextEditor {...props} />;
  const { prop, tool } = base;
  const multi = prop.type === 'multi_select';
  if (!multi && prop.type !== 'select' && !usesNumberEditor(prop.type, tool, value)
    && !usesTemporalEditor(prop.type, tool, value)) return <TextEditor {...props} />;

  function update(_page: string, _column: string, next: unknown) {
    if (multi) return setDraft(next);
    void edits.commit({ identity, column, text: String(next ?? '') });
  }
  function stop() {
    if (multi && draft !== original.current && Array.isArray(draft)) {
      const text = display?.set ? draft.join(',') : JSON.stringify(draft);
      if (text !== props.initial) void edits.commit({ identity, column, text });
    }
    close();
  }
  // The calendar measures its nearest td. Keep that anchor inside the virtual gridcell.
  return (
    <table role="presentation" className="absolute inset-0 w-full table-fixed bg-surface-primary">
      <tbody><tr><td className="h-[34px] p-0">
        {renderCellContent({ ...base, value: draft, isEditing: true, onUpdate: update, onStopEditing: stop })}
      </td></tr></tbody>
    </table>
  );
}
