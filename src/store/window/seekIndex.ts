/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   seekIndex.ts                                       :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { WindowBlockCache } from './blockCache.ts';
import type { OpaqueCursor, WindowRequest } from './windowQuery.ts';

export interface SeekAnchor {
  readonly row: number;
  readonly cursor: OpaqueCursor;
}

export interface SeekAnchorMatch extends SeekAnchor {
  /** Remainder rows to skip after the anchor (`targetRow - anchor.row`). */
  readonly distance: number;
}

/**
 * Sparse sorted map from row index to opaque router-issued cursor (HT3).
 * Enables O(log K) scrollbar jumps by resolving the nearest anchor at or before
 * a target row without ever parsing, building, or editing cursor strings.
 */
export class SeekIndex {
  private readonly rows: number[] = [];
  private readonly cursors: OpaqueCursor[] = [];

  /** Inserts or updates the opaque cursor for an exact non-negative integer row. */
  set(row: number, cursor: OpaqueCursor): void {
    if (!Number.isSafeInteger(row) || row < 0) {
      throw new RangeError(`SeekIndex row must be a non-negative safe integer, got ${row}`);
    }

    const len = this.rows.length;
    if (len === 0 || row > this.rows[len - 1]) {
      this.rows.push(row);
      this.cursors.push(cursor);
      return;
    }

    const idx = this.lowerBound(row);
    if (this.rows[idx] === row) {
      this.cursors[idx] = cursor;
      return;
    }

    this.rows.splice(idx, 0, row);
    this.cursors.splice(idx, 0, cursor);
  }

  /**
   * Returns the nearest known anchor at or before `targetRow` and the remaining
   * row distance, or `null` when no anchor precedes `targetRow`.
   */
  lookup(targetRow: number): SeekAnchorMatch | null {
    if (this.rows.length === 0 || targetRow < this.rows[0]) {
      return null;
    }

    const idx = this.lowerBound(targetRow);
    const anchorIdx =
      idx < this.rows.length && this.rows[idx] === targetRow ? idx : idx - 1;
    const anchorRow = this.rows[anchorIdx];
    return {
      row: anchorRow,
      cursor: this.cursors[anchorIdx],
      distance: targetRow - anchorRow,
    };
  }

  page(block: number, request: WindowRequest, cache: WindowBlockCache, stride: number): WindowRequest | undefined {
    const previous = cache.peek(block - 1);
    if (previous?.lastKey != null && previous.rowCount === request.limit) {
      return { ...request, after: previous.lastKey };
    }
    const before = cache.peek(block + 1)?.firstKey;
    if (before != null) return { ...request, before };
    const row = block * request.limit;
    const anchor = this.lookup(row);
    const offset = anchor?.distance ?? row;
    if (offset >= stride) return undefined;
    if (anchor) request.after = anchor.cursor;
    if (offset) request.offset = offset;
    return request;
  }

  /** Drops all anchors (used when sort, filter, or table version changes). */
  clear(): void {
    this.rows.length = 0;
    this.cursors.length = 0;
  }

  /** Number of sparse anchors currently stored. */
  get size(): number {
    return this.rows.length;
  }

  private lowerBound(target: number): number {
    let lo = 0;
    let hi = this.rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.rows[mid] < target) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }
}
