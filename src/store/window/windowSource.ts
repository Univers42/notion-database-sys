/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   windowSource.ts                                    :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { WindowBlockCache } from './blockCache.ts';
import { SeekIndex } from './seekIndex.ts';
import { SeekScanner } from './seekScanner.ts';
import {
  decodeWindowResponse,
  type SeekIndexRequest,
  type SeekIndexResponse,
  type WindowCellValue,
  type WindowCount,
  type WindowRequest,
  type WindowResponse,
} from './windowQuery.ts';

const STRIDE = 1024;

interface WindowSourceOptions {
  resource: string;
  filter?: unknown;
  order: WindowRequest['order'];
  fetch: (request: WindowRequest, signal: AbortSignal) => Promise<WindowResponse>;
  seek?: (request: SeekIndexRequest, signal: AbortSignal) => Promise<SeekIndexResponse>;
  blockRows?: number;
  cache?: WindowBlockCache;
  onChange: () => void;
}

export class WindowSource {
  private readonly options: WindowSourceOptions;
  private readonly cache: WindowBlockCache;
  private readonly size: number;
  private readonly anchors = new SeekIndex();
  private readonly active = new Map<number, AbortController>();
  private readonly errors = new Map<number, string>();
  private next = 0;
  private last = -1;
  private total: WindowCount | null = null;
  private askedCount = false;
  private frontier = 0;
  private field?: string;
  private walking = false;
  private probe?: AbortController;
  private tailOffset: number | null = null;
  private disposed = false;
  private queued = false;
  private countController?: AbortController;
  private readonly scanner?: SeekScanner;

  constructor(options: WindowSourceOptions) {
    this.options = options;
    this.cache = options.cache ?? new WindowBlockCache();
    this.size = options.blockRows ?? 256;
    if (!Number.isInteger(this.size) || this.size < 1 || this.size > 512) {
      throw new RangeError('blockRows must be an integer from 1 to 512');
    }
    this.field = options.order[0]?.[0];
    if (options.seek) this.scanner = new SeekScanner(options);
  }

  rowAt(row: number): readonly WindowCellValue[] | undefined {
    return this.cache.get(Math.floor(row / this.size))?.rows[row % this.size];
  }

  blockError(row: number): string | undefined {
    return this.errors.get(Math.floor(row / this.size));
  }

  count(): WindowCount | null {
    return this.total;
  }

  reachableRows(): number {
    const end = this.frontier + STRIDE;
    return this.total?.exact ? Math.min(end, this.total.n) : end;
  }

  start(): void {
    this.walking = true;
    this.schedule();
  }

  dispose(): void {
    this.disposed = true;
    this.probe?.abort();
    this.countController?.abort();
    for (const controller of this.active.values()) controller.abort();
    this.active.clear();
  }

  ensureRange(firstRow: number, lastRow: number): void {
    if (this.disposed) return;
    this.next = Math.max(0, Math.floor(firstRow / this.size));
    this.last = Math.floor(lastRow / this.size);
    for (const [block, controller] of this.active) {
      if (block < this.next || block > this.last) {
        this.active.delete(block);
        controller.abort();
      }
    }
    this.schedule();
  }

  private schedule(): void {
    if (this.disposed) return;
    while (this.next <= this.last && this.active.size < 2) {
      const block = this.next;
      if (this.total?.exact && block * this.size >= this.total.n) break;
      if (this.cache.peek(block) || this.active.has(block)) {
        this.next += 1;
        continue;
      }
      const request = this.blockRequest(block);
      if (!request) break;
      this.next += 1;
      this.load(block, request);
    }
    if (!this.active.size && this.walking && !this.probe) this.walk();
  }

  private request(limit: number): WindowRequest {
    const { resource, order, filter } = this.options;
    return { op: 'window', resource, order, limit, count: 'none', ...(filter !== undefined && { filter }) };
  }

  private blockRequest(block: number): WindowRequest | undefined {
    const request = this.request(this.size);
    if (!block) return request;
    const previous = this.cache.peek(block - 1);
    if (previous?.lastKey != null && previous.rowCount === this.size) {
      return { ...request, after: previous.lastKey };
    }
    const before = this.cache.peek(block + 1)?.firstKey;
    if (before != null) return { ...request, before };
    const row = block * this.size;
    const anchor = this.anchors.lookup(row);
    const offset = anchor?.distance ?? row;
    if (offset >= STRIDE) return undefined;
    if (anchor) request.after = anchor.cursor;
    if (offset) request.offset = offset;
    return request;
  }

  private load(block: number, request: WindowRequest): void {
    const controller = new AbortController();
    this.active.set(block, controller);
    this.errors.delete(block);
    void this.receive(block, request, controller.signal);
    if (!this.askedCount) {
      this.askedCount = true;
      this.askCount();
    }
  }

  private askCount(): void {
    const request: WindowRequest = {
      ...this.request(1),
      count: 'exact',
      count_budget_ms: 2000,
    };
    if (this.field !== undefined) request.fields = [this.field];
    this.countController = new AbortController();
    void this.receiveCount(request, this.countController.signal);
  }

  private async receiveCount(request: WindowRequest, signal: AbortSignal): Promise<void> {
    try {
      const page = await this.options.fetch(request, signal);
      if (signal.aborted) return;
      if (page.count?.exact) {
        this.total = page.count;
        this.notify();
      }
    } catch {
      // Count budget misses and transient failures leave the fallback walk unchanged.
    }
  }

  private async receive(block: number, request: WindowRequest, signal: AbortSignal): Promise<void> {
    try {
      const page = await this.options.fetch(request, signal);
      if (signal.aborted) return;
      if (!this.cache.put(block, decodeWindowResponse(page))) {
        throw new Error('Window block exceeds cache capacity');
      }
      const end = block * this.size + page.rows.length;
      if (page.rows.length) this.observe(end, page);
      if (!page.has_more && request.before === undefined && (page.rows.length || !block)) {
        this.total = { n: end, exact: true };
      }
    } catch (error) {
      if (signal.aborted) return;
      this.errors.set(block, error instanceof Error ? error.message : String(error));
      // A synchronous throw must unwind the scheduler before the next block starts.
      await Promise.resolve();
      if (signal.aborted) return;
    }
    this.active.delete(block);
    this.notify();
    this.schedule();
  }

  private observe(end: number, page: WindowResponse): void {
    this.field ??= page.cols[0]?.name;
    if (!this.total?.exact) this.total = { n: Math.max(end, this.total?.n ?? 0), exact: false };
    if (end % STRIDE === 0 && page.last_key != null) {
      // Index by the first row reachable after the cursor, so distance is the wire offset.
      this.anchors.set(end, page.last_key);
      this.frontier = Math.max(this.frontier, end);
    }
  }

  // Caveat: one request per 1,024 rows (~12,700 for 13 M) leaves distant rows
  // unreachable for the first seconds. When seek_index is supported, SeekScanner replaces this walk.
  private walk(): void {
    const base = this.frontier;
    if (this.total?.exact && base + STRIDE >= this.total.n) return;
    const { seek } = this.options;
    if (seek && this.scanner?.enabled) {
      this.probe = new AbortController();
      void this.advanceSeek(base, seek, this.scanner, this.probe.signal);
      return;
    }
    const request = this.request(this.tailOffset === null ? 1 : 512);
    request.offset = this.tailOffset ?? STRIDE - 1;
    const anchor = this.anchors.lookup(base);
    if (anchor) request.after = anchor.cursor;
    if (this.field !== undefined) request.fields = [this.field];
    this.probe = new AbortController();
    void this.advance(base, request, this.probe.signal);
  }

  private async advanceSeek(
    base: number,
    seek: NonNullable<WindowSourceOptions['seek']>,
    scanner: SeekScanner,
    signal: AbortSignal,
  ): Promise<void> {
    const result = await scanner.scan(base, seek, this.anchors, this.frontier, this.total, signal);
    if (signal.aborted) return;
    if (result) {
      this.frontier = result.frontier;
      if (result.total) this.total = result.total;
      if (result.done) this.walking = false;
      if (result.changed) this.notify();
    }
    this.probe = undefined;
    this.schedule();
  }

  private async advance(base: number, request: WindowRequest, signal: AbortSignal): Promise<void> {
    try {
      const page = await this.options.fetch(request, signal);
      if (signal.aborted) return;
      if (base === this.frontier) this.recordProbe(base, page);
    } catch {
      // A later start can resume from the last successful anchor without a retry loop.
      this.walking = false;
    }
    this.probe = undefined;
    this.schedule();
  }

  private recordProbe(base: number, page: WindowResponse): void {
    // An empty skip only bounds the remaining length. Measure the tail in at most two pages.
    if (!page.rows.length && this.tailOffset === null && !this.total?.exact) {
      this.tailOffset = 0;
      return;
    }
    const end = base + (this.tailOffset ?? STRIDE - 1) + page.rows.length;
    if (page.rows.length) this.observe(end, page);
    if (!page.has_more || !page.rows.length) {
      if (!this.total?.exact) this.total = { n: end, exact: true };
      this.walking = false;
    } else if (this.tailOffset !== null) {
      this.tailOffset += page.rows.length;
    }
    this.notify();
  }

  private notify(): void {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      if (!this.disposed) this.options.onChange();
    });
  }
}
