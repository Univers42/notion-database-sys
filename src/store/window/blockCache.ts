/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   blockCache.ts                                      :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type {
  DecodedWindowBlock,
  WindowCellTagKind,
  WindowCellValue,
} from './windowQuery.ts';
import { getCellTag } from './windowQuery.ts';

/** Maximum number of blocks retained in memory (HT18). */
export const DEFAULT_MAX_BLOCKS = 64;

/** Maximum measured byte budget across all cached blocks (64 MB, HT18). */
export const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;

export interface BlockCacheOptions {
  maxBlocks?: number;
  maxBytes?: number;
}

interface CacheEntry {
  block: DecodedWindowBlock;
  bytes: number;
  /** Memoised display strings owned by this entry so eviction frees them together. */
  formatted: Map<number, string>;
}

/**
 * Estimates the retained JS heap size of a decoded block at insertion time (HT18).
 *
 * Caveat: Approximates V8 heap layout using UTF-16 string length (32 B header + 2 B/char)
 * and 8 B per array slot; actual memory can differ by ±30% due to pointer compression,
 * string interning, and lazily memoised display strings that are not re-billed after put.
 */
export function estimateBlockBytes(block: DecodedWindowBlock): number {
  let bytes = 128 + block.cols.length * 64 + block.tagsByCell.size * 48;
  for (let r = 0; r < block.rows.length; r += 1) {
    const row = block.rows[r];
    bytes += 32 + row.length * 8;
    for (let c = 0; c < row.length; c += 1) {
      const cell = row[c];
      if (typeof cell === 'string') {
        bytes += 32 + cell.length * 2;
      }
    }
  }
  return bytes;
}

/**
 * Bounded LRU cache of decoded window blocks keyed by block index (HT18).
 * Enforces both block-count and measured-byte ceilings so memory stays O(1) for 10^9 rows.
 */
export class WindowBlockCache {
  private readonly maxBlocks: number;
  private readonly maxBytes: number;
  private readonly entries = new Map<number, CacheEntry>();
  private totalBytes = 0;

  constructor(options: BlockCacheOptions = {}) {
    this.maxBlocks = options.maxBlocks ?? DEFAULT_MAX_BLOCKS;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  }

  /** Returns the cached block and marks it most-recently-used. */
  get(blockIndex: number): DecodedWindowBlock | undefined {
    const entry = this.entries.get(blockIndex);
    if (!entry) return undefined;
    // Map iteration order is insertion order; delete+set promotes to MRU in O(1).
    this.entries.delete(blockIndex);
    this.entries.set(blockIndex, entry);
    return entry.block;
  }

  /** Returns the cached block without altering LRU order (for inspection and tests). */
  peek(blockIndex: number): DecodedWindowBlock | undefined {
    return this.entries.get(blockIndex)?.block;
  }

  /**
   * Stores a block if its measured size fits within the cache byte ceiling.
   * Refuses oversized blocks rather than evicting the whole cache for one giant block.
   */
  put(blockIndex: number, block: DecodedWindowBlock): boolean {
    const bytes = estimateBlockBytes(block);
    if (bytes > this.maxBytes || this.maxBlocks <= 0) {
      return false;
    }

    const existing = this.entries.get(blockIndex);
    if (existing) {
      this.totalBytes -= existing.bytes;
      this.entries.delete(blockIndex);
    }

    while (
      this.entries.size >= this.maxBlocks ||
      this.totalBytes + bytes > this.maxBytes
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      if (oldest) {
        this.totalBytes -= oldest.bytes;
      }
      this.entries.delete(oldestKey);
    }

    this.entries.set(blockIndex, { block, bytes, formatted: new Map() });
    this.totalBytes += bytes;
    return true;
  }

  /**
   * Returns a memoised display string for `(row, col)` in a cached block, computing
   * and caching it lazily on first access so off-screen cells pay zero formatting cost.
   */
  getOrFormat(
    blockIndex: number,
    row: number,
    col: number,
    format: (value: WindowCellValue, tag: WindowCellTagKind | undefined) => string,
  ): string | undefined {
    const entry = this.entries.get(blockIndex);
    if (!entry) return undefined;
    const { block, formatted } = entry;
    if (row < 0 || row >= block.rowCount || col < 0 || col >= block.colCount) {
      return undefined;
    }
    const cellKey = row * block.colCount + col;
    const cached = formatted.get(cellKey);
    if (cached !== undefined) return cached;

    const value = block.rows[row][col] ?? null;
    const text = format(value, getCellTag(block, row, col));
    formatted.set(cellKey, text);
    return text;
  }

  /** Removes one block and releases its memoised display strings. */
  delete(blockIndex: number): boolean {
    const entry = this.entries.get(blockIndex);
    if (!entry) return false;
    this.totalBytes -= entry.bytes;
    return this.entries.delete(blockIndex);
  }

  /** Drops all cached blocks and their memoised display strings. */
  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }

  /** Number of blocks currently held. */
  get size(): number {
    return this.entries.size;
  }

  /** Sum of measured byte sizes of all blocks currently held. */
  get byteSize(): number {
    return this.totalBytes;
  }
}
