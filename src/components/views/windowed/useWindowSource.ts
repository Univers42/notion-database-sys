/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   useWindowSource.ts                                 :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { useLayoutEffect, useRef, useState } from 'react';
import { getLiveSchema } from '../../../store/live/liveMountClient';
import { writeLiveTableOp } from '../../../store/live/liveWriteClient';
import { WindowEdits } from '../../../store/window/windowEdits';
import {
  fetchLiveSeekIndex,
  fetchLiveWindow,
  liveSeekIndexSupported,
} from '../../../store/live/liveWindowClient';
import type { LiveMountRef } from '../../../store/live/liveTypes';
import { WindowBlockCache } from '../../../store/window/blockCache';
import type { WindowColumn, WindowCount } from '../../../store/window/windowQuery';
import type { WindowPlan } from '../../../store/window/liveWindowQuery';
import { WindowSource } from '../../../store/window/windowSource';

export const BLOCK = 256;

function loadEdits(mount: LiveMountRef, onChange: () => void) {
  const { dbId, table } = mount;
  let edits: WindowEdits | undefined;
  let schemaError: string | undefined;
  let disposed = false;
  getLiveSchema(dbId).then(schema => {
    if (disposed) return;
    const target = schema.tables.find(candidate => candidate.name === table);
    if (target) edits = new WindowEdits(target, op => writeLiveTableOp(dbId, table, op), () => {
      if (!disposed) onChange();
    });
    else schemaError = 'Table schema unavailable.';
    onChange();
  }, () => {
    if (disposed) return;
    schemaError = 'Could not load the table schema.';
    onChange();
  });
  return {
    get edits() { return edits; },
    get error() { return schemaError; },
    dispose() { disposed = true; },
  };
}

function createSource(mount: LiveMountRef, { order, filter }: WindowPlan, onChange: () => void,
  canSeek: boolean, initialColumns?: readonly WindowColumn[]) {
  const { dbId, table } = mount;
  const cache = new WindowBlockCache();
  let columns = initialColumns;
  let estimate: WindowCount | undefined;
  const source = new WindowSource({
    resource: table, order, filter, blockRows: BLOCK, cache, onChange,
    ...(canSeek && {
      seek: (request, signal) => fetchLiveSeekIndex(dbId, table, request, signal),
    }),
    async fetch(request, signal) {
      const page = await fetchLiveWindow(dbId, table, request, signal);
      if (!signal.aborted && !request.fields && request.limit === BLOCK) {
        columns ??= page.cols;
        if (filter === undefined && page.count && !page.count.exact) estimate = page.count;
      }
      return page;
    },
  });
  return {
    source, cache,
    get columns() { return columns; },
    get count() {
      const count = source.count();
      return count?.exact || (count?.n ?? 0) > (estimate?.n ?? 0) ? count : estimate ?? count;
    },
  };
}

function replaceableSource(mount: LiveMountRef, plan: WindowPlan, onChange: () => void, canSeek: boolean) {
  let current = createSource(mount, plan, onChange, canSeek);
  let disposed = false;
  let previous: ReturnType<typeof createSource> | undefined;
  let target = 0;
  function changed() {
    const reachable = current.source.reachableRows();
    if (previous && (reachable >= target || (current.count?.exact && reachable >= current.count.n))) {
      previous = undefined;
    }
    onChange();
  }
  return {
    get current() { return current; },
    get scrollBoundsSource() { return previous; },
    refresh(viewportEnd = 0) {
      if (disposed) return;
      // The scroll controller clamps to the indexed frontier. Keep its old bounds
      // until the replacement can reach the viewport, without showing stale rows.
      previous ??= current;
      target = viewportEnd;
      current.source.dispose();
      current = createSource(mount, plan, changed, canSeek, current.columns);
      current.source.ensureRange(0, 0);
      current.source.start();
      changed();
    },
    dispose() {
      disposed = true;
      current.source.dispose();
    },
  };
}

function openWindow(mount: LiveMountRef, plan: WindowPlan, onChange: () => void, canSeek: boolean) {
  const editing = loadEdits(mount, onChange);
  const windowData = replaceableSource(mount, plan, onChange, canSeek);
  return {
    mount, key: plan.key, filtered: plan.filter !== undefined, sorted: plan.order.length > 0,
    get source() { return windowData.current.source; },
    get cache() { return windowData.current.cache; },
    get columns() { return windowData.current.columns; },
    get count() { return windowData.current.count; },
    get scrollBoundsSource() { return windowData.scrollBoundsSource; },
    refresh: windowData.refresh,
    get edits() {
      const { columns } = windowData.current;
      return columns && !editing.edits?.readOnlyReason(columns) ? editing.edits : undefined;
    },
    get readOnlyReason() {
      const { columns } = windowData.current;
      return editing.error ?? (columns && editing.edits?.readOnlyReason(columns));
    },
    dispose() { editing.dispose(); windowData.dispose(); },
  };
}

export type GridData = ReturnType<typeof openWindow>;

export function useWindowSource(mount: LiveMountRef, plan: WindowPlan) {
  const latest = useRef(plan);
  useLayoutEffect(() => { latest.current = plan; }, [plan]);
  const [data, setData] = useState<GridData>();
  useLayoutEffect(() => {
    let disposed = false;
    let grid: GridData | undefined;
    getLiveSchema(mount.dbId).then(
      schema => liveSeekIndexSupported(schema),
      () => false,
    ).then(canSeek => {
      if (disposed) return;
      const opened = openWindow(mount, latest.current, () => setData({ ...opened }), canSeek);
      grid = opened;
      setData(opened);
      opened.source.ensureRange(0, 0);
      opened.source.start();
    });
    return () => {
      disposed = true;
      grid?.dispose();
    };
  }, [mount, plan.key]);
  return data?.mount === mount && data.key === plan.key ? data : undefined;
}
