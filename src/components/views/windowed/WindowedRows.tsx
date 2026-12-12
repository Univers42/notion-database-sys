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

import React, { memo, useState } from 'react';
import { getCellTag, type DecodedWindowBlock, type WindowCellValue } from '../../../store/window/windowQuery';
import { rowIdentity, type WindowEdits } from '../../../store/window/windowEdits';
import { WindowedCellEditor } from './WindowedCellEditor';
import { BLOCK, type GridData } from './useWindowSource';
import { cellTitle, rightAligned, windowedCellText } from './windowedCellText';
import type { VisibleColumns } from './WindowedHeader';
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
  retry: () => void;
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
}

function EditableCell({ edits, identityKey, column, value, col, className }: EditableProps) {
  const [editing, setEditing] = useState(false);
  return (
    <div role="gridcell" aria-colindex={col + 2} className={className + ' relative'}
      onDoubleClick={() => setEditing(true)}>
      {editing ? (
        <WindowedCellEditor edits={edits} identity={JSON.parse(identityKey) as string[]} column={column}
          initial={value === null ? '' : String(value)} close={() => setEditing(false)} />
      ) : value === null ? 'NULL' : String(value)}
    </div>
  );
}

function cells({ row, columns, block, values, edits, identityKey, overlay, visible }: SlotProps) {
  return columns.columns.map(({ type, name }, index) => {
    const col = columns.first + index;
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
    const align = rightAligned(value, type, tag);
    if (visible && identityKey && edits && !rawTag && edits.editable(name)) {
      return <EditableCell key={JSON.stringify([identityKey, name])} edits={edits} identityKey={identityKey}
        column={name} value={value} col={col} className={value === null ? empty : align ? numeric : cell} />;
    }
    const dim = value === null && !tag;
    return (
      <div key={col} role="gridcell" aria-readonly="true" aria-colindex={col + 2} title={cellTitle(tag)}
        className={dim ? empty : align ? numeric : cell}>
        {windowedCellText(value, tag, type)}
      </div>
    );
  });
}

const Slot = memo(function Slot(props: SlotProps) {
  const { row, shown, columns, error, retry } = props;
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

export function WindowedRows({ data, layout, columns, reachable, retry, height, askDelete }: RowsProps) {
  const { source, cache, edits } = data;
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
        const top = layout.translate + slot * ROW;
        return (
          <Slot key={row} askDelete={askDelete} edits={edits} visible={top + ROW > 0 && top < height}
            identityKey={identityKey} overlay={identityKey ? edits?.snapshot(identityKey) : undefined}
            row={row} shown={shown} columns={columns} retry={retry}
            error={shown ? source.blockError(row) : undefined}
            block={block} values={values} />
        );
      })}
    </div>
  );
}
