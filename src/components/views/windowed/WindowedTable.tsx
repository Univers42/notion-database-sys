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

import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LiveMountRef } from '../../../store/live/liveTypes';
import type { WindowPlan } from '../../../store/window/liveWindowQuery';
import type { WindowColumn } from '../../../store/window/windowQuery';
import { useWindowSource, type GridData } from './useWindowSource';
import { useWindowedScroll } from './useWindowedScroll';
import { COLUMN, NUMBER_WIDTH, ROW } from './windowedLayout';
import { visibleColumns, WindowedHeader } from './WindowedHeader';
import { WindowedRows } from './WindowedRows';
import { useOutsideChanges } from './useOutsideChanges';
import { WindowedStatusBar } from './WindowedStatusBar';
import { NewRow } from './WindowedNewRow';

// A first-block failure still needs space for a readable retry control.
const pending: readonly WindowColumn[] = [{ name: '', type: '' }];

function useRowActions(data: GridData, scroll: ReturnType<typeof useWindowedScroll>) {
  const { ref, view, layout } = scroll;
  const reachable = data.source.reachableRows();
  const viewportEnd = Math.ceil(view.position) + layout.visible;
  const { edits, count, refresh, filtered, sorted } = data;
  const [identity, setIdentity] = useState<string[]>();
  const seekEnd = useRef(false);
  const askDelete = useCallback((key: string) => {
    if (!edits || edits.busy) return;
    edits.clearStatus();
    setIdentity(JSON.parse(key) as string[]);
  }, [edits]);

  async function insert(values?: Readonly<Record<string, string>>) {
    if (!await edits?.insert(values)) return false;
    // Caveat: rowid order normally appends. A sort can place the row anywhere and a filter can hide it.
    seekEnd.current = !sorted && !filtered;
    refresh(viewportEnd);
    return true;
  }

  async function remove() {
    setIdentity(undefined);
    if (await edits?.remove(identity)) {
      seekEnd.current = false;
      refresh(viewportEnd);
    }
  }

  useLayoutEffect(() => {
    if (!seekEnd.current || !count?.exact || reachable < count.n || !ref.current) return;
    seekEnd.current = false;
    ref.current.scrollTop = ref.current.scrollHeight;
  }, [count, reachable, ref]);

  return { askDelete, identity, cancel: () => setIdentity(undefined), insert, remove };
}

function RowActions({ data, actions }: { data: GridData; actions: ReturnType<typeof useRowActions> }) {
  const { edits } = data;
  if (!edits) return null;
  const { identity, cancel, insert, remove } = actions;
  if (identity) {
    const key = edits.primaryKey.map((name, i) => name + '=' + identity[i]).join(', ');
    return (
      <div role="group" aria-label="Confirm deletion" className="flex items-center gap-2">
        <span role="status">Delete row from {data.mount.table} where {key}?</span>
        <button type="button" className="underline" onClick={() => void remove()}>Delete</button>
        <button type="button" className="underline" onClick={cancel}>Cancel</button>
      </div>
    );
  }
  return <NewRow edits={edits} insert={insert} />;
}

function Grid({ id, data }: { id: string; data: GridData }) {
  const scroll = useWindowedScroll(data.scrollBoundsSource ? { ...data, ...data.scrollBoundsSource } : data);
  const { ref, view, layout, spacer, retry } = scroll;
  const reachable = data.source.reachableRows();
  const actions = useRowActions(data, scroll);
  useOutsideChanges(data, Math.ceil(scroll.view.position) + scroll.layout.visible);
  const { count, columns = pending } = data;
  const { left, width, height } = view;
  const visible = useMemo(() => visibleColumns(columns, left, width), [columns, left, width]);
  return (
    <div className="flex min-h-0 min-w-0 h-full flex-1 [.database-view-compact_&]:h-[60vh] flex-col bg-surface-primary text-ink-body">
      <WindowedStatusBar orderState={data.source.orderState} reason={data.readOnlyReason} error={data.edits?.error()}
        id={id} filtered={data.filtered} count={count} reachable={reachable}>
        <RowActions data={data} actions={actions} />
      </WindowedStatusBar>
      <div ref={ref} role="grid" tabIndex={0} aria-readonly={!data.edits} aria-label="All rows"
        aria-colcount={columns.length + 1} aria-rowcount={count?.exact ? count.n : -1}
        className="odb-table-scroll isolate flex-1 overflow-auto [overflow-anchor:none]">
        <div className="min-w-full" style={{ height: spacer + ROW, width: NUMBER_WIDTH + COLUMN * columns.length }}>
          <div className="sticky top-0">
            <WindowedHeader {...visible} />
            <div className="overflow-clip" style={{ height: Math.min(height, spacer) }}>
              <WindowedRows data={data} askDelete={actions.askDelete} columns={visible}
                layout={layout} height={height} reachable={reachable} retry={retry} />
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
