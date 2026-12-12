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

import type { SeekIndex } from './seekIndex.ts';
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
      this.noProgress += 1;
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
    } catch {
      if (!signal.aborted) this.disabled = true;
      return null;
    }
  }
}
