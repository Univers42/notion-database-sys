/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   livePreloadNotice.ts                               :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * The 2,000-row preload cap used to be silent: a 12M-row table showed 2,000
 * rows with no sign the rest existed, and sort/filter/search/footer math ran
 * over the loaded slice as if it were the whole table. This seam tells the
 * user the view is partial. Same one-way dependency as liveNotice (the app
 * registers a sink; this vendored tree never imports the app). The total is a
 * best-effort op=aggregate count fetched AFTER the rows are on screen; on
 * timeout, error, or an engine without aggregate it stays unknown.
 */

import { getLiveSchema, requestLive } from './liveMountClient';
import { liveWindowSupported } from './liveWindowClient';
import { liveWindowRegistry } from './liveWindowRegistry';
import { formatLiveDatabaseId, type LiveMountRef } from './liveTypes';

export interface LivePreloadNotice {
  dbId: string;
  table: string;
  /** Rows the preload actually loaded (the cap). */
  loaded: number;
  /** Engine truth when the count answered in budget; null otherwise. */
  total: number | null;
  message: string;
}

let noticeSink: ((notice: LivePreloadNotice) => void) | null = null;

/** Register (or clear with null) the app-side sink that surfaces cap notices. */
export function setLivePreloadNotifier(sink: ((notice: LivePreloadNotice) => void) | null): void {
  noticeSink = sink;
}

/** Deliver a preload notice to the registered sink; a no-op when none is set. */
export function emitLivePreloadNotice(notice: LivePreloadNotice): void {
  noticeSink?.(notice);
}

/** Pure notice text — the loaded count, and the engine total when known. */
export function preloadNoticeMessage(loaded: number, total: number | null): string {
  const scope = 'Sort, filter, search and calculations apply to the loaded rows only.';
  const shown = loaded.toLocaleString('en-US');
  return total === null
    ? `Showing the first ${shown} rows. ${scope}`
    : `Showing ${shown} of ${total.toLocaleString('en-US')} rows. ${scope}`;
}

/** Caveat: 2 s is a guess at "still feels like one load"; a COUNT slower than
 *  that (huge table, cold cache, busy engine) times out and the notice says
 *  "the first 2,000 rows" instead of the true total. */
const TOTAL_BUDGET_MS = 2000;
const COUNT_ALIAS = 'n';

/** Whole-table COUNT via op=aggregate (no groupBy — the shape baasAggregate's
 *  aggregateCount already proves the router accepts). Null when the engine
 *  is not SQLite or has no aggregate capability. A window owns its own count
 *  and status bar, so undefined suppresses the preload notice. */
async function countRows(ref: LiveMountRef, signal: AbortSignal): Promise<number | null | undefined> {
  const schema = await getLiveSchema(ref.dbId); // cached by the load — no extra round trip
  if (liveWindowSupported(schema)) {
    if (!signal.aborted) liveWindowRegistry.set(formatLiveDatabaseId(ref), ref);
    return undefined;
  }
  // Ruling HT27: an exact COUNT runs only on a local SQLite file. A server engine has no
  // statement timeout in the router yet, and aborting here does not stop the query there.
  if (schema.engine !== 'sqlite' || schema.capabilities?.aggregate !== true) return null;
  const path = `/api/databases/${encodeURIComponent(ref.dbId)}/tables/${encodeURIComponent(ref.table)}`;
  const response = await requestLive<{ rows: Record<string, unknown>[] }>(path, {
    method: 'POST',
    body: JSON.stringify({ op: 'aggregate', aggregate: { aggregates: [{ func: 'count', alias: COUNT_ALIAS }] } }),
    signal,
  });
  const total = Number(response.rows[0]?.[COUNT_ALIAS]);
  return Number.isFinite(total) ? total : null;
}

/** The total, or null on error / no-aggregate / budget overrun. Never rejects;
 *  the abort stops the network work once the budget is spent. */
function fetchPreloadTotal(ref: LiveMountRef, budgetMs: number): Promise<number | null | undefined> {
  const abort = new AbortController();
  return new Promise((resolve) => {
    const timer = setTimeout(() => { abort.abort(); resolve(null); }, budgetMs);
    const settle = (total: number | null | undefined): void => { clearTimeout(timer); resolve(total); };
    countRows(ref, abort.signal).then(settle, () => settle(null));
  });
}

/** One notice per cut preload. The adapter does NOT await this (rows first,
 *  total later); `budgetMs` is injectable so tests never wait the real 2 s. */
export async function announceCutPreload(ref: LiveMountRef, loaded: number, budgetMs: number = TOTAL_BUDGET_MS): Promise<void> {
  const total = await fetchPreloadTotal(ref, budgetMs);
  if (total === undefined) return;
  emitLivePreloadNotice({
    dbId: ref.dbId,
    table: ref.table,
    loaded,
    total,
    message: preloadNoticeMessage(loaded, total),
  });
}

const announced = new WeakSet<LiveMountRef>();

export function announcePartialView(ref: LiveMountRef) {
  if (announced.has(ref)) return;
  announced.add(ref);
  emitLivePreloadNotice({ ...ref, loaded: 2000, total: null, message: preloadNoticeMessage(2000, null) });
}
