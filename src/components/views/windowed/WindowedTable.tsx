/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   WindowedTable.tsx                                  :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useMemo } from 'react';
import type { LiveMountRef } from '../../../store/live/liveTypes';
import type { WindowPlan } from '../../../store/window/liveWindowQuery';
import type { WindowColumn } from '../../../store/window/windowQuery';
import { useWindowSource, type GridData } from './useWindowSource';
import { useWindowedScroll } from './useWindowedScroll';
import { COLUMN, NUMBER_WIDTH, ROW } from './windowedLayout';
import { visibleColumns, WindowedHeader } from './WindowedHeader';
import { WindowedRows } from './WindowedRows';
import { WindowedStatusBar } from './WindowedStatusBar';

// A first-block failure still needs space for a readable retry control.
const pending: readonly WindowColumn[] = [{ name: '', type: '' }];

function Grid({ id, data }: { id: string; data: GridData }) {
  const { ref, view, layout, spacer, reachable, retry } = useWindowedScroll(data);
  const { count, columns = pending } = data;
  const { left, width, height } = view;
  const visible = useMemo(() => visibleColumns(columns, left, width), [columns, left, width]);
  return (
    <div className="flex min-h-0 min-w-0 h-full flex-1 [.database-view-compact_&]:h-[60vh] flex-col bg-surface-primary text-ink-body">
      <WindowedStatusBar reason={data.readOnlyReason} error={data.edits?.error()}
        id={id} filtered={data.filtered} count={count} reachable={reachable} />
      <div ref={ref} role="grid" tabIndex={0} aria-readonly={!data.edits} aria-label="All rows"
        aria-colcount={columns.length + 1} aria-rowcount={count?.exact ? count.n : -1}
        className="odb-table-scroll isolate flex-1 overflow-auto [overflow-anchor:none]">
        <div className="min-w-full" style={{ height: spacer + ROW, width: NUMBER_WIDTH + COLUMN * columns.length }}>
          <div className="sticky top-0">
            <WindowedHeader {...visible} />
            <div className="overflow-clip" style={{ height: Math.min(height, spacer) }}>
              <WindowedRows data={data} columns={visible} layout={layout} height={height} reachable={reachable} retry={retry} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function WindowedTable({ id, mount, plan }: { id: string; mount: LiveMountRef; plan: WindowPlan }) {
  const data = useWindowSource(mount, plan);
  return data ? <Grid key={plan.key} id={id} data={data} /> : null;
}
