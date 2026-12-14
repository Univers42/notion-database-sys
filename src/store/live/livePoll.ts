/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   livePoll.ts                                         :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/10 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/10 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * Poll fallback for live mounts: every 15s (while the realtime socket is
 * down, the tab visible, and the outbox empty) refetch the first page and
 * hash-compare against what the host last loaded — `state-replaced` only on
 * a real change. The baseline is seeded by loadState (noteBaseline) so the
 * comparison means "did the server diverge from what the host shows", and a
 * pending outbox pauses polling entirely: a refetch mid-edit would clobber
 * the optimistic UI with pre-write server rows. The realtime orchestrator
 * reuses `pollNow` for its coalesced no-pk refreshes (ignoring visibility —
 * an event is change evidence, not a periodic guess).
 */

import { permissionDeniedMessage } from './liveNotice';
import { encodeLiveKey } from './liveRowIdentity';

export const LIVE_POLL_INTERVAL_MS = 15_000;

export interface LivePollDeps {
  /** First page of rows, same limit the adapter loads (raw wire rows). */
  fetchRows: () => Promise<Record<string, unknown>[]>;
  /** Outbox depth; >0 pauses polling (optimistic state must win). */
  pendingWrites: () => number;
  /** The first page diverged from the baseline → host should reload. */
  onChanged: () => void;
  /** A PERMANENT fetch denial (403 not-accessible / 401) — the poll has
   *  already stopped; the caller tears realtime down so it never restarts. */
  onPermanentError?: (error: unknown) => void;
  intervalMs?: number;
}

/** 403 (no workspace access) / 401 (no session) are permanent for this table —
 *  retrying just hammers the bridge. Matches status or the bridge's message.
 *  503/network (FETCH_FAILED) is DELIBERATELY excluded: a transient bridge blip
 *  (rebuild DNS hiccup, momentary unavailability) must NOT latch the adapter's
 *  `forbidden` state — that poisoned every mount for the SPA lifetime and forced
 *  a hard reload. Transient errors fall through to retry on the next load. */
export function isPermanentDenial(error: unknown): boolean {
  // A missing table/row/column privilege is scoped to that operation, not the whole mount.
  if (permissionDeniedMessage(error) !== null) return false;
  const e = error as { status?: number; statusCode?: number; code?: unknown; message?: unknown } | null;
  const status = e?.status ?? e?.statusCode;
  if (status === 403 || status === 401) return true;
  if (status === 503 && e?.code === 'locked') return true;
  return typeof e?.message === 'string' && /accessible workspace|forbidden|unauthor|HTTP 40[13]/i.test(e.message);
}

/** A 4xx other than 401/403 (handled as a denial above) and 408/429 (the server asks
 *  for a retry) means the request itself does not fit: the table or column it names
 *  is gone, or the body is invalid. Repeating it unchanged gets the same answer, and each
 *  answer is a console error, so the poll stops; the next loadState starts it again. */
export function isRequestRejected(error: unknown): boolean {
  if (permissionDeniedMessage(error) !== null) return true;
  const e = error as { status?: number; statusCode?: number } | null;
  const status = e?.status ?? e?.statusCode;
  return typeof status === 'number' && status >= 400 && status < 500
    && ![401, 403, 408, 429].includes(status);
}

/** Cheap order-insensitive fingerprint: rows sorted by their pk string, then
 *  djb2 folded row by row (each row's JSON, then a '\n' boundary so adjacent
 *  rows can't alias) — never one joined MB-scale string. Mongo wire alias:
 *  rows surface `_id` as `id` (normalize_doc) — without the fallback every pk
 *  is '' and natural-order drift flips the hash (false reloads). */
export function hashLiveRows(rows: Record<string, unknown>[], pkColumns: string[]): string {
  if (pkColumns.length === 0) {
    let hash = 5381;
    rows.forEach((row, position) => {
      const text = `${position}:${JSON.stringify(row)}`;
      for (let index = 0; index < text.length; index += 1) {
        hash = (Math.imul(hash, 33) ^ text.charCodeAt(index)) >>> 0;
      }
      hash = (Math.imul(hash, 33) ^ 10) >>> 0;
    });
    return `${rows.length}:${hash.toString(36)}`;
  }
  const keyed = rows.map((row) => ({
    pk: encodeLiveKey(pkColumns
      .map((column) => String(row[column] ?? (column === '_id' ? row.id : undefined) ?? ''))),
    json: JSON.stringify(row),
  }));
  keyed.sort((a, b) => (a.pk < b.pk ? -1 : a.pk > b.pk ? 1 : 0));
  let hash = 5381;
  for (const entry of keyed) {
    const text = entry.json;
    for (let index = 0; index < text.length; index += 1) {
      hash = (Math.imul(hash, 33) ^ text.charCodeAt(index)) >>> 0;
    }
    hash = (Math.imul(hash, 33) ^ 10) >>> 0; // '\n' row boundary
  }
  return `${rows.length}:${hash.toString(36)}`;
}

function isDocumentVisible(): boolean {
  const doc = (globalThis as { document?: { visibilityState?: string } }).document;
  return !doc || doc.visibilityState !== 'hidden';
}

export class LivePoll {
  private readonly deps: LivePollDeps;
  private baseline: string | null = null;
  private pkColumns: string[] = ['id'];
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;

  constructor(deps: LivePollDeps) {
    this.deps = deps;
  }

  /** Seed/refresh the comparison point from a loadState result. */
  noteBaseline(rows: Record<string, unknown>[], pkColumns?: string[]): void {
    if (pkColumns) this.pkColumns = pkColumns;
    this.baseline = hashLiveRows(rows, this.pkColumns);
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(
      () => { void this.pollNow(); },
      this.deps.intervalMs ?? LIVE_POLL_INTERVAL_MS,
    );
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  /** One compare pass. `false` = gated (hidden tab / pending writes / already
   *  in flight) so callers may retry; a failed fetch still counts as ran. */
  async pollNow(options: { ignoreVisibility?: boolean } = {}): Promise<boolean> {
    if (this.inFlight) return false;
    if (!options.ignoreVisibility && !isDocumentVisible()) return false;
    if (this.deps.pendingWrites() > 0) return false;
    this.inFlight = true;
    try {
      const rows = await this.deps.fetchRows();
      const hash = hashLiveRows(rows, this.pkColumns);
      const changed = this.baseline !== null && hash !== this.baseline;
      this.baseline = hash;
      if (changed) this.deps.onChanged();
    } catch (error) {
      if (isPermanentDenial(error)) {
        this.stop(); // no access — stop the 15s loop instead of hammering the bridge
        this.deps.onPermanentError?.(error);
      } else if (isRequestRejected(error)) {
        this.stop();
      } // else transient — next pass converges
    } finally {
      this.inFlight = false;
    }
    return true;
  }
}
