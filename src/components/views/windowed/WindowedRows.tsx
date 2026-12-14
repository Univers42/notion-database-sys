/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   WindowedRows.tsx                                   :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { memo, useEffect, useState, useSyncExternalStore } from 'react';
import { getCellTag, type DecodedWindowBlock, type WindowCellValue } from '../../../store/window/windowQuery';
import { rowIdentity, type WindowEdits } from '../../../store/window/windowEdits';
import { checkboxOn, WindowedCellEditor } from './WindowedCellEditor';
import { BLOCK, type GridData } from './useWindowSource';
import { cellTitle, rightAligned, windowedCellText } from './windowedCellText';
import type { VisibleColumns } from './WindowedTable';
import { ROW, type rowLayout } from './windowedLayout';

interface SlotProps {
  row: number;
  visible: boolean;
  edits?: WindowEdits;
  identityKey?: string;
  overlay?: ReadonlyMap<string, WindowCellValue>;
  shown: boolean;
  columns: VisibleColumns;
  askDelete: (key: string) => void;
  retry?: () => void;
  block?: DecodedWindowBlock;
  values?: readonly WindowCellValue[];
  error?: string;
}

const cell = 'w-[180px] shrink-0 truncate border-r border-line px-2';
const numeric = cell + ' text-right';
const empty = cell + ' text-ink-muted opacity-60';

interface EditableProps {
  edits: WindowEdits;
  identityKey: string;
  column: string;
  value: WindowCellValue;
  col: number;
  className: string;
  display: VisibleColumns['columns'][number]['display'];
}

function EditableCell({ edits, identityKey, column, value, col, className, display }: EditableProps) {
  const [editing, setEditing] = useState(false);
  const checkbox = display?.base.prop.type === 'checkbox';
  function activate(event: React.MouseEvent) {
    if (!checkbox) return setEditing(true);
    if (event.detail > 1) return;
    const identity = JSON.parse(identityKey) as string[];
    void edits.commit({ identity, column, text: String(!checkboxOn(value)) });
  }
  return (
    <div role="gridcell" aria-colindex={col + 2} className={className + ' relative'}
      onClick={checkbox ? activate : undefined} onDoubleClick={checkbox ? undefined : activate}>
      {editing ? (
        <WindowedCellEditor display={display} value={value} edits={edits} identity={JSON.parse(identityKey) as string[]} column={column}
          initial={value === null ? '' : String(value)} close={() => setEditing(false)} />
      ) : display ? display.render(value) : windowedCellText(value, undefined, '')}
    </div>
  );
}

const centered = cell + ' flex items-center';

function cellStyle(smart: EditableProps['display'], value: WindowCellValue, type: string,
  tag: ReturnType<typeof getCellTag>) {
  const kind = smart?.base.prop.type;
  if (kind === 'number') return numeric;
  if (kind === 'relation') return cell;
  if (kind === 'select' || kind === 'multi_select' || kind === 'checkbox') return centered;
  if (value === null && !tag) return empty;
  return rightAligned(value, type, tag) ? numeric : cell;
}

function cells({ row, columns, block, values, edits, identityKey, overlay, visible }: SlotProps) {
  return columns.columns.map(({ type, name, display, col }) => {
    const saved = overlay?.get(name);
    const value = saved === undefined ? values?.[col] : saved;
    if (value === undefined) {
      return (
        <div key={col} role="gridcell" aria-colindex={col + 2} data-placeholder="true" className={cell}>
          <div className="mt-3 h-2 w-2/3 rounded bg-line" />
        </div>
      );
    }
    const rawTag = block && getCellTag(block, row % BLOCK, col);
    const tag = saved === undefined ? rawTag : undefined;
    const smart = tag ? undefined : display;
    const className = cellStyle(smart, value, type, tag);
    if (visible && identityKey && edits && !rawTag && edits.editable(name)) {
      return <EditableCell key={JSON.stringify([identityKey, name])} edits={edits} identityKey={identityKey}
        display={smart} column={name} value={value} col={col} className={className} />;
    }
    return (
      <div key={col} role="gridcell" aria-readonly="true" aria-colindex={col + 2} title={cellTitle(tag)}
        className={className}>
        {smart ? smart.render(value) : windowedCellText(value, tag, type)}
      </div>
    );
  });
}

function rowVersion({ columns, values, overlay }: SlotProps) {
  let version = 0;
  for (const { col, name, target } of columns.relations) {
    const value = overlay?.has(name) ? overlay.get(name) : values?.[col];
    if (target && value != null) version = Math.max(version, target.version(String(value)));
  }
  return version;
}

const Slot = memo(function Slot(props: SlotProps) {
  const snapshot = () => rowVersion(props);
  useSyncExternalStore(props.columns.titles.subscribe, snapshot, snapshot);
  const { row, shown, columns, error, retry, overlay } = props;
  useEffect(() => {
    if (!overlay) return;
    for (const { name, target } of columns.relations) {
      const key = overlay.get(name);
      if (key != null) target?.want([String(key)]);
    }
  }, [columns, overlay]);
  return (
    <div role="row" aria-hidden={!shown} aria-rowindex={shown ? row + 1 : undefined}
      className="group/window-row flex h-[34px] border-b border-line text-sm leading-[34px] hover:bg-hover-surface-accent"
      style={{ visibility: shown ? 'visible' : 'hidden' }}>
      <div role="gridcell" className="relative w-[72px] shrink-0 border-r border-line px-2 text-right text-ink-muted">
        {shown && (row + 1)}
        {props.visible && props.identityKey && (
          <button key={props.identityKey} type="button" aria-label="Delete row"
            className="absolute left-1 top-1 h-6 w-6 rounded bg-surface-secondary leading-6 opacity-0 group-hover/window-row:opacity-100 group-focus-within/window-row:opacity-100"
            onClick={() => props.identityKey && props.askDelete(props.identityKey)}>×</button>
        )}
      </div>
      {error !== undefined ? (
        <button role="gridcell" type="button" className="sticky left-0 px-2 underline"
          onClick={retry}>{error || 'Could not load these rows'} — retry</button>
      ) : (
        <div className="flex" style={{ marginLeft: columns.offset }}>{cells(props)}</div>
      )}
    </div>
  );
});

interface RowsProps {
  data: GridData;
  layout: ReturnType<typeof rowLayout>;
  columns: VisibleColumns;
  reachable: number;
  height: number;
  askDelete: (key: string) => void;
  retry: () => void;
}

function useBlockTitles(cache: GridData['cache'], columns: VisibleColumns,
  layout: RowsProps['layout'], reachable: number) {
  useEffect(() => {
    if (!columns.relations.length) return;
    const last = Math.min(reachable, layout.first + layout.slots);
    for (let i = Math.max(0, Math.floor(layout.first / BLOCK)); i * BLOCK < last; i++) {
      const block = cache.peek(i);
      if (!block) continue;
      for (const { col, target } of columns.relations) target?.wantBlock(block, col);
    }
  });
}

export function WindowedRows({ data, layout, columns, reachable, retry, height, askDelete }: RowsProps) {
  const { source, cache, edits } = data;
  useBlockTitles(cache, columns, layout, reachable);
  const firstError = source.blockError(0);
  if (firstError !== undefined && layout.first < 0) {
    return (
      <div role="alert" className="sticky left-0 w-fit px-2 py-1 text-sm">
        {firstError || 'Could not load these rows'}{' '}
        <button type="button" className="underline" onClick={retry}>Retry</button>
      </div>
    );
  }
  return (
    <div style={{ transform: `translateY(${layout.translate}px)` }}>
      {Array.from({ length: layout.slots }, (_, slot) => {
        const row = layout.first + slot;
        const shown = row >= 0 && row < reachable;
        const block = shown ? cache.peek(Math.floor(row / BLOCK)) : undefined;
        const values = shown ? source.rowAt(row) : undefined;
        const identity = edits && block && values && rowIdentity(block.cols, edits.primaryKey, values,
          col => getCellTag(block, row % BLOCK, col));
        const identityKey = identity && JSON.stringify(identity);
        const error = shown ? source.blockError(row) : undefined;
        const top = layout.translate + slot * ROW;
        return (
          <Slot key={row} askDelete={askDelete} edits={edits} visible={top + ROW > 0 && top < height}
            identityKey={identityKey} overlay={identityKey ? edits?.snapshot(identityKey) : undefined}
            row={row} shown={shown} columns={columns} retry={error !== undefined ? retry : undefined}
            error={error}
            block={block} values={values} />
        );
      })}
    </div>
  );
}
