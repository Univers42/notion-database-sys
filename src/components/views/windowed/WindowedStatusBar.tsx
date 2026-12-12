/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   WindowedStatusBar.tsx                              :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React from 'react';
import { liveWindowRegistry } from '../../../store/live/liveWindowRegistry';
import type { OrderIndex, WindowCount } from '../../../store/window/windowQuery';

const bar = 'flex shrink-0 items-center gap-3 overflow-x-auto whitespace-nowrap border-b border-line px-3 py-1 text-sm text-ink-muted';
const format = (n: number) => n.toLocaleString('en-US');

interface StatusProps {
  id: string;
  count: WindowCount | null;
  reachable: number;
  filtered: boolean;
  orderState?: OrderIndex;
  reason?: string;
  error?: string;
  children?: React.ReactNode;
}

export function WindowedStatusBar({ id, count, reachable, filtered, orderState, reason, error, children }: StatusProps) {
  const building = orderState === 'building';
  const counting = filtered && !count?.exact;
  // Caveat: without a server estimate the known preload and frontier are
  // lower bounds, so the approximate total can grow until indexing finishes.
  const n = count?.exact ? count.n : Math.max(filtered ? 0 : 2000, count?.n ?? 0, reachable);
  const total = (count?.exact ? '' : '≈') + format(n);
  const summary = counting ? 'Matching rows · counting…' : `All ${total} rows`;
  const preparing = filtered ? 'Searching…' : 'Preparing this order…';
  return (
    <div className={bar}>
      <span>{building ? preparing : summary}{reason && ` · read-only (${reason})`}</span>
      {orderState === 'refused' && <span>This table is too large to prepare this order quickly.</span>}
      {children}
      {error && <span role="alert">{error}</span>}
      <button type="button" className="underline" onClick={() => liveWindowRegistry.edit(id, filtered ? 'unknown' : total)}>
        Edit the first 2,000 rows
      </button>
      {!building && !counting && (!count?.exact || reachable < n) && (
        <span>Indexing rows… {format(reachable)} of ≈{format(n)} reachable</span>
      )}
    </div>
  );
}

export function EditingStatusBar({ id, total }: { id: string; total: string }) {
  return (
    <div className={bar}>
      <span>{total === 'unknown' ? 'First 2,000 rows' : `First 2,000 of ${total} rows`}</span>
      <button type="button" className="underline" onClick={() => liveWindowRegistry.edit(id)}>
        Show all rows
      </button>
    </div>
  );
}
