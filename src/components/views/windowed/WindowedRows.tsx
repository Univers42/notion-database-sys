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

import React, { memo } from 'react';
import { getCellTag, type DecodedWindowBlock, type WindowCellValue } from '../../../store/window/windowQuery';
import { BLOCK, type GridData } from './useWindowSource';
import { cellTitle, rightAligned, windowedCellText } from './windowedCellText';
import type { VisibleColumns } from './WindowedHeader';
import type { rowLayout } from './windowedLayout';

interface SlotProps {
  row: number;
  shown: boolean;
  columns: VisibleColumns;
  retry: () => void;
  block?: DecodedWindowBlock;
  values?: readonly WindowCellValue[];
  error?: string;
}

const cell = 'w-[180px] shrink-0 truncate border-r border-line px-2';
const numeric = cell + ' text-right';
const empty = cell + ' text-ink-muted opacity-60';

function cells({ row, columns, block, values }: SlotProps) {
  return columns.columns.map(({ type }, index) => {
    const col = columns.first + index;
    const value = values?.[col];
    if (value === undefined) {
      return (
        <div key={col} role="gridcell" aria-colindex={col + 2} data-placeholder="true" className={cell}>
          <div className="mt-3 h-2 w-2/3 rounded bg-line" />
        </div>
      );
    }
    const tag = block && getCellTag(block, row % BLOCK, col);
    const align = rightAligned(value, type, tag);
    const dim = value === null && !tag;
    return (
      <div key={col} role="gridcell" aria-colindex={col + 2} title={cellTitle(tag)}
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
      className="flex h-[34px] border-b border-line text-sm leading-[34px] hover:bg-hover-surface-accent"
      style={{ visibility: shown ? 'visible' : 'hidden' }}>
      <div role="gridcell" className="w-[72px] shrink-0 border-r border-line px-2 text-right text-ink-muted">
        {shown && (row + 1)}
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
  retry: () => void;
}

export function WindowedRows({ data, layout, columns, reachable, retry }: RowsProps) {
  const { source, cache } = data;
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
        return (
          <Slot key={slot} row={row} shown={shown} columns={columns} retry={retry}
            error={shown ? source.blockError(row) : undefined}
            block={shown ? cache.peek(Math.floor(row / BLOCK)) : undefined}
            values={shown ? source.rowAt(row) : undefined} />
        );
      })}
    </div>
  );
}
