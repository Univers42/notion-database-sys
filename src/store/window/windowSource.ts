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

import { WindowRange, type WindowSourceOptions } from './windowRange.ts';
import { WindowBlockCache } from './blockCache.ts';
import { SeekProgress, SeekScanner, SEEK_STRIDE } from './seekScanner.ts';
import {
  decodeWindowResponse,
  orderIndex,
  pauseOrder,
  requestOrder,
  offsetRejected,
  pollOrder,
  type OrderIndex,
  type WindowCellValue,
  type WindowCount,
  type WindowRequest,
  type WindowResponse,
} from './windowQuery.ts';

export class WindowSource {
  private readonly options: WindowSourceOptions;
  private readonly cache: WindowBlockCache;
  private readonly size: number;
  private readonly progress = new SeekProgress(() => this.notify());
  private readonly range = new WindowRange();
  private readonly errors = new Map<number, string>();
  private state?: OrderIndex;
  private pause?: AbortController;
  private recovering = false;
  private askedCount = false;
  private probe?: AbortController;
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
    this.progress.field = options.order[0]?.[0];
    if (options.seek) this.scanner = new SeekScanner(options);
  }

  rowAt(row: number): readonly WindowCellValue[] | undefined {
    return this.cache.get(Math.floor(row / this.size))?.rows[row % this.size];
  }

  blockError(row: number): string | undefined {
    return this.errors.get(Math.floor(row / this.size));
  }

  count(): WindowCount | null {
    return this.progress.total;
  }

  reachableRows(): number {
    if (this.ready && this.progress.total?.exact) return this.progress.total.n;
    const end = this.progress.frontier + SEEK_STRIDE;
    return this.progress.total?.exact ? Math.min(end, this.progress.total.n) : end;
  }

  start(): void {
    this.progress.walking = true;
    this.schedule();
  }

  dispose(): void {
    this.disposed = true;
    this.pause?.abort();
    this.probe?.abort();
    this.countController?.abort();
    this.range.restart();
  }

  get orderState(): OrderIndex | undefined {
    return this.state;
  }

  private get ready(): boolean {
    return this.state === 'ready';
  }

  ensureRange(firstRow: number, lastRow: number, forward?: boolean): void {
    if (this.disposed) return;
    const first = Math.max(0, Math.floor(firstRow / this.size));
    this.range.set(first, Math.floor(lastRow / this.size), this.ready, forward);
    this.schedule();
  }

  private schedule(): void {
    if (this.disposed || this.recovering) return;
    const end = this.progress.total?.exact ? Math.ceil(this.progress.total.n / this.size) : Infinity;
    this.range.schedule(this.ready, end, !!this.countController, block => {
      if (this.cache.peek(block) || this.range.active.has(block)) return true;
      const request = this.blockRequest(block);
      if (!request || !this.range.canLoad(request, SEEK_STRIDE)) return false;
      this.load(block, request);
      return this.range.active.has(block);
    });
    if (!this.range.active.size && this.progress.walking && !this.probe && !this.ready && !this.pause) this.walk();
  }

  private answer = (answer: unknown): void => {
    const state = orderIndex(answer);
    const page = answer as WindowResponse;
    const changed = state === 'ready' && this.range.observeBuild(page);
    if (changed) {
      this.cache.clear();
      this.errors.clear();
    }
    const rejected = offsetRejected(answer);
    if (changed || rejected) {
      this.countController?.abort();
      this.countController = undefined;
      this.recovering = false;
    }
    if (rejected) {
      this.range.restart();
      this.progress.walking = true;
      if (state === 'building') this.askCount(answer);
    }
    if (state === 'ready' && page.count?.exact) this.progress.total = page.count;
    if (this.state === state && !changed && !rejected) return;
    queueMicrotask(() => this.schedule());
    this.state = state;
    this.pause?.abort();
    this.pause = undefined;
    if (this.ready) {
      this.probe?.abort();
      if (!this.progress.total?.exact && !this.countController) this.askCount();
      this.probe = undefined;
    }
    this.range.resetAhead(this.ready);
    this.notify();
  };

  private request(limit: number): WindowRequest {
    const { resource, order, filter } = this.options;
    return { op: 'window', resource, order, limit, count: 'none', ...(filter !== undefined && { filter }) };
  }

  private blockRequest(block: number): WindowRequest | undefined {
    const request = this.request(this.size);
    if (this.ready) return { ...request, offset: block * this.size };
    if (!block) return request;
    return this.progress.anchors.page(block, request, this.cache, SEEK_STRIDE);
  }

  private load(block: number, request: WindowRequest): void {
    const controller = new AbortController();
    this.range.active.set(block, controller);
    this.errors.delete(block);
    void this.receive(block, request, controller.signal);
    if (!this.askedCount && !this.ready) this.askCount();
  }

  private askCount(rejection?: unknown): void {
    this.recovering = rejection !== undefined;
    const request: WindowRequest = { ...this.request(1), count: 'exact', count_budget_ms: 2000 };
    if (this.progress.field !== undefined) request.fields = [this.progress.field];
    this.askedCount = true;
    this.countController = new AbortController();
    void this.receiveCount(request, this.countController.signal, rejection);
  }

  private async receiveCount(request: WindowRequest, signal: AbortSignal, rejection?: unknown): Promise<void> {
    try {
      const send = (token: AbortSignal) => this.options.fetch(request, token);
      const page = rejection ? await pollOrder(send, signal, this.answer, rejection)
        : await requestOrder(send, signal, this.answer);
      if (signal.aborted) return;
      if (page.count?.exact) {
        this.progress.total = page.count;
        this.notify();
      }
    } catch (error) {
      if (signal.aborted) return;
      if (orderIndex(error) === 'building') this.progress.walking = false;
    }
    this.recovering = false;
    this.countController = undefined;
    if (this.state || rejection) this.schedule();
  }

  private async receive(block: number, request: WindowRequest, signal: AbortSignal): Promise<void> {
    try {
      const page = await requestOrder(s => this.options.fetch(request, s), signal, this.answer);
      if (signal.aborted) return;
      if (!this.cache.put(block, decodeWindowResponse(page))) {
        throw new Error('Window block exceeds cache capacity');
      }
      const end = block * this.size + page.rows.length;
      // A deep absolute page after eviction cannot bridge the missing intermediate anchors.
      const absolute = (request.offset ?? 0) >= SEEK_STRIDE;
      if (page.rows.length && !absolute && orderIndex(page) !== 'ready') this.progress.observe(end, page);
      if (!page.has_more && request.before === undefined && (page.rows.length || !block)) {
        this.progress.total = { n: end, exact: true };
      }
    } catch (error) {
      if (signal.aborted) return;
      if (orderIndex(error) === 'building') {
        this.progress.walking = false;
        this.answer(undefined);
      }
      this.errors.set(block, error instanceof Error ? error.message : String(error));
      // A synchronous throw must unwind the scheduler before the next block starts.
      await Promise.resolve();
      if (signal.aborted) return;
    }
    this.range.active.delete(block);
    this.notify();
    this.schedule();
  }

  // Caveat: one request per 1,024 rows (~12,700 for 13 M) leaves distant rows
  // unreachable for the first seconds. When seek_index is supported, SeekScanner replaces this walk.
  private walk(): void {
    if (this.state === 'building') {
      const pause = new AbortController();
      this.pause = pause;
      void pauseOrder(pause.signal).then(() => {
        if (pause.signal.aborted) return;
        this.pause = undefined;
        if (this.range.active.size) return;
        if (this.scanner?.enabled && !this.progress.complete()) this.scanOrWalk();
        else if (!this.countController) this.askCount();
      });
      return;
    }
    this.scanOrWalk();
  }

  private scanOrWalk(): void {
    const base = this.progress.frontier;
    if (this.progress.complete()) return;
    const { seek } = this.options;
    if (seek && this.scanner?.enabled) {
      this.probe = new AbortController();
      void this.advanceSeek(base, seek, this.scanner, this.probe.signal);
      return;
    }
    const request = this.progress.probe(base, this.request(1));
    this.probe = new AbortController();
    void this.advance(base, request, this.probe.signal);
  }

  private async advanceSeek(
    base: number,
    seek: NonNullable<WindowSourceOptions['seek']>,
    scanner: SeekScanner,
    signal: AbortSignal,
  ): Promise<void> {
    const { anchors, frontier, total } = this.progress;
    const result = await scanner.scan(base, (req, token) =>
      requestOrder(s => seek(req, s), token, this.answer), anchors, frontier, total, signal);
    if (signal.aborted) return;
    if (result) this.progress.apply(result);
    else if (this.state === 'building') this.progress.walking = false;
    this.probe = undefined;
    this.schedule();
  }

  private async advance(base: number, request: WindowRequest, signal: AbortSignal): Promise<void> {
    try {
      const page = await requestOrder(s => this.options.fetch(request, s), signal, this.answer);
      if (signal.aborted) return;
      if (base === this.progress.frontier) this.progress.recordProbe(base, page);
    } catch {
      if (signal.aborted) return;
      // A later start can resume from the last successful anchor without a retry loop.
      this.progress.walking = false;
    }
    this.probe = undefined;
    this.schedule();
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
