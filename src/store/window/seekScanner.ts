/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   seekScanner.ts                                     :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { orderIndex, type WindowRequest, type WindowResponse } from './windowQuery.ts';
import { SeekIndex } from './seekIndex.ts';
import type {
  OpaqueCursor,
  SeekIndexRequest,
  SeekIndexResponse,
  WindowCount,
  WindowOrderKey,
} from './windowQuery.ts';

export const SEEK_STRIDE = 1024;

// Caveat: 250 ms is a fixed server scan budget; on unindexed sorts or cold caches
// it can expire before crossing one 1,024-row stride, producing an empty response.
const SEEK_BUDGET_MS = 250;

// Caveat: two consecutive empty responses trigger permanent fallback to the walk
// for this source; a transient stall followed by another slow stride disables seek_index.
const MAX_NO_PROGRESS = 2;

export interface SeekTarget {
  readonly resource: string;
  readonly order: readonly WindowOrderKey[];
  readonly filter?: unknown;
}

export interface SeekScanResult {
  readonly frontier: number;
  readonly total?: WindowCount;
  readonly done: boolean;
  readonly changed: boolean;
}

/**
 * Tracks router `seek_index` progress and decides when to fall back to the
 * per-stride walk after errors or repeated empty scans.
 */
export class SeekScanner {
  private readonly target: SeekTarget;
  private disabled = false;
  private noProgress = 0;

  constructor(target: SeekTarget) {
    this.target = target;
  }

  get enabled(): boolean {
    return !this.disabled;
  }

  request(after?: OpaqueCursor): SeekIndexRequest {
    const { resource, order, filter } = this.target;
    return {
      op: 'seek_index',
      resource,
      order,
      stride: SEEK_STRIDE,
      budget_ms: SEEK_BUDGET_MS,
      ...(filter !== undefined && { filter }),
      ...(after !== undefined && { after }),
    };
  }

  apply(
    base: number,
    response: SeekIndexResponse,
    anchors: SeekIndex,
    currentFrontier: number,
    currentTotal: WindowCount | null,
  ): SeekScanResult {
    const count = response.anchors.length;
    for (let i = 0; i < count; i += 1) {
      anchors.set(base + (i + 1) * SEEK_STRIDE, response.anchors[i]);
    }
    const frontier = Math.max(currentFrontier, base + count * SEEK_STRIDE);

    if (response.done) {
      this.noProgress = 0;
      const total = currentTotal?.exact
        ? undefined
        : { n: base + response.scanned, exact: true };
      return { frontier, total, done: true, changed: true };
    }

    if (count === 0) {
      if (orderIndex(response) !== 'building') this.noProgress += 1;
      if (this.noProgress >= MAX_NO_PROGRESS) this.disabled = true;
      return { frontier, done: false, changed: false };
    }

    this.noProgress = 0;
    const end = base + Math.max(response.scanned, count * SEEK_STRIDE);
    const total = currentTotal?.exact
      ? undefined
      : { n: Math.max(end, currentTotal?.n ?? 0), exact: false };
    return { frontier, total, done: false, changed: true };
  }

  async scan(
    base: number,
    seek: (request: SeekIndexRequest, signal: AbortSignal) => Promise<SeekIndexResponse>,
    anchors: SeekIndex,
    currentFrontier: number,
    currentTotal: WindowCount | null,
    signal: AbortSignal,
  ): Promise<SeekScanResult | null> {
    const after = anchors.lookup(base)?.cursor;
    try {
      const response = await seek(this.request(after), signal);
      if (signal.aborted) return null;
      return this.apply(base, response, anchors, currentFrontier, currentTotal);
    } catch (error) {
      if (!signal.aborted && orderIndex(error) !== 'building') this.disabled = true;
      return null;
    }
  }
}

export class SeekProgress {
  readonly anchors = new SeekIndex();
  frontier = 0;
  field?: string;
  total: WindowCount | null = null;
  walking = false;
  private tailOffset: number | null = null;
  private readonly notify: () => void;

  constructor(notify: () => void) {
    this.notify = notify;
  }

  complete(): boolean {
    return !!this.total?.exact && this.frontier + SEEK_STRIDE >= this.total.n;
  }

  apply(result: SeekScanResult): void {
    this.frontier = result.frontier;
    if (result.total) this.total = result.total;
    if (result.done) this.walking = false;
    if (result.changed) this.notify();
  }

  probe(base: number, request: WindowRequest): WindowRequest {
    request.limit = this.tailOffset === null ? 1 : 512;
    request.offset = this.tailOffset ?? SEEK_STRIDE - 1;
    const anchor = this.anchors.lookup(base);
    if (anchor) request.after = anchor.cursor;
    if (this.field !== undefined) request.fields = [this.field];
    return request;
  }

  observe(end: number, page: WindowResponse): void {
    this.field ??= page.cols[0]?.name;
    if (!this.total?.exact) this.total = { n: Math.max(end, this.total?.n ?? 0), exact: false };
    if (end % SEEK_STRIDE === 0 && page.last_key != null) {
      // Index by the first row reachable after the cursor, so distance is the wire offset.
      this.anchors.set(end, page.last_key);
      this.frontier = Math.max(this.frontier, end);
    }
  }

  recordProbe(base: number, page: WindowResponse): void {
    // An empty skip only bounds the remaining length. Measure the tail in at most two pages.
    if (!page.rows.length && this.tailOffset === null && !this.total?.exact) {
      this.tailOffset = 0;
      return;
    }
    const end = base + (this.tailOffset ?? SEEK_STRIDE - 1) + page.rows.length;
    if (page.rows.length) this.observe(end, page);
    if (!page.has_more || !page.rows.length) {
      if (!this.total?.exact) this.total = { n: end, exact: true };
      this.walking = false;
    } else if (this.tailOffset !== null) {
      this.tailOffset += page.rows.length;
    }
    this.notify();
  }
}
