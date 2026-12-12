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

import { useLayoutEffect, useState } from 'react';
import { fetchLiveWindow } from '../../../store/live/liveWindowClient';
import type { LiveMountRef } from '../../../store/live/liveTypes';
import { WindowBlockCache } from '../../../store/window/blockCache';
import type { WindowColumn, WindowCount } from '../../../store/window/windowQuery';
import { WindowSource } from '../../../store/window/windowSource';

export const BLOCK = 256;

function openWindow({ dbId, table }: LiveMountRef, onChange: () => void) {
  const cache = new WindowBlockCache();
  let columns: readonly WindowColumn[] | undefined;
  let estimate: WindowCount | undefined;
  const source = new WindowSource({
    resource: table, order: [], blockRows: BLOCK, cache, onChange,
    async fetch(request, signal) {
      const page = await fetchLiveWindow(dbId, table, request, signal);
      if (!signal.aborted && !request.fields && request.limit === BLOCK) {
        columns ??= page.cols;
        if (page.count && !page.count.exact) estimate = page.count;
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

export type GridData = ReturnType<typeof openWindow>;

export function useWindowSource(mount: LiveMountRef) {
  const [data, setData] = useState<GridData>();
  useLayoutEffect(() => {
    const grid = openWindow(mount, () => setData({ ...grid }));
    setData(grid);
    grid.source.ensureRange(0, 0);
    grid.source.start();
    return () => grid.source.dispose();
  }, [mount]);
  return data;
}
