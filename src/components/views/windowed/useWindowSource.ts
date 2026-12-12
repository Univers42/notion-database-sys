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
import { fetchLiveWindow } from '../../../store/live/liveWindowClient';
import type { LiveMountRef } from '../../../store/live/liveTypes';
import { WindowBlockCache } from '../../../store/window/blockCache';
import type { WindowColumn, WindowCount } from '../../../store/window/windowQuery';
import type { WindowPlan } from '../../../store/window/liveWindowQuery';
import { WindowSource } from '../../../store/window/windowSource';

export const BLOCK = 256;

function openWindow(mount: LiveMountRef, { order, filter, key }: WindowPlan, onChange: () => void) {
  const { dbId, table } = mount;
  const cache = new WindowBlockCache();
  let columns: readonly WindowColumn[] | undefined;
  let estimate: WindowCount | undefined;
  const source = new WindowSource({
    resource: table, order, filter, blockRows: BLOCK, cache, onChange,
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
    mount, key, filtered: filter !== undefined, source, cache,
    get columns() { return columns; },
    get count() {
      const count = source.count();
      return count?.exact || (count?.n ?? 0) > (estimate?.n ?? 0) ? count : estimate ?? count;
    },
  };
}

export type GridData = ReturnType<typeof openWindow>;

export function useWindowSource(mount: LiveMountRef, plan: WindowPlan) {
  const latest = useRef(plan);
  useLayoutEffect(() => { latest.current = plan; }, [plan]);
  const [data, setData] = useState<GridData>();
  useLayoutEffect(() => {
    const grid = openWindow(mount, latest.current, () => setData({ ...grid }));
    setData(grid);
    grid.source.ensureRange(0, 0);
    grid.source.start();
    return () => grid.source.dispose();
  }, [mount, plan.key]);
  return data?.mount === mount && data.key === plan.key ? data : undefined;
}
