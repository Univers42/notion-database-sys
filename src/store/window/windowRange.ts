/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   windowRange.ts                                     :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { WindowBlockCache } from './blockCache.ts';
import type { SeekIndexRequest, SeekIndexResponse, WindowRequest, WindowResponse } from './windowQuery.ts';

export interface WindowSourceOptions {
  resource: string;
  filter?: unknown;
  order: WindowRequest['order'];
  fetch: (request: WindowRequest, signal: AbortSignal) => Promise<WindowResponse>;
  seek?: (request: SeekIndexRequest, signal: AbortSignal) => Promise<SeekIndexResponse>;
  blockRows?: number;
  cache?: WindowBlockCache;
  onChange: () => void;
}

export class WindowRange {
  readonly active = new Map<number, AbortController>();
  private build?: string;
  private legacyReady = false;
  private first = 0;
  private last = -1;
  private next = 0;
  private forward = true;
  private ahead = 0;

  set(first: number, last: number, ready: boolean, forward = first === this.first ? this.forward : first > this.first): void {
    this.first = first;
    this.last = last;
    this.forward = forward;
    this.next = first;
    this.resetAhead(ready);
  }

  observeBuild(page: WindowResponse): boolean {
    const tag = page.order_index_build;
    // A ready seek alone cannot tell us whether the router serves tagged pages.
    this.legacyReady = this.build === undefined && tag === undefined && Array.isArray(page.rows);
    if (tag === undefined) return false;
    const changed = this.build !== undefined && tag !== this.build;
    this.build = tag;
    if (changed) this.restart();
    return changed;
  }

  canLoad(request: WindowRequest, stride: number): boolean {
    // A tagged vector can disappear between reads. Avoid a burst of rejected offsets.
    return this.legacyReady || (request.offset ?? 0) < stride || !this.active.size;
  }

  restart(): void {
    for (const controller of this.active.values()) controller.abort();
    this.active.clear();
    this.next = this.first;
    this.ahead = 0;
  }

  resetAhead(ready: boolean): void {
    this.ahead = 0;
    for (const [block, controller] of this.active) {
      if (block >= this.first && block <= this.last) continue;
      const distance = this.forward ? block - this.last : this.first - block;
      if (ready && distance > 0 && distance <= READ_AHEAD) continue;
      this.active.delete(block);
      controller.abort();
    }
  }

  schedule(ready: boolean, end: number, counting: boolean, load: (block: number) => boolean): void {
    // Caveat: four cached reads can briefly compete for heavy slots if the router drops the order.
    const slots = ready ? 4 - Number(counting) : 2;
    while (this.next <= this.last && this.active.size < slots) {
      if (this.next >= end || !load(this.next)) return;
      this.next += 1;
    }
    if (!ready || this.last < 0) return;
    while (this.ahead < READ_AHEAD && this.active.size < slots) {
      this.ahead += 1;
      const block = this.forward ? this.last + this.ahead : this.first - this.ahead;
      if (block < 0 || block >= end) break;
      if (!load(block)) {
        if (this.ahead) this.ahead -= 1;
        return;
      }
    }
  }
}

// Caveat: three extra blocks cover several wheel frames but waste reads on a sudden reversal.
const READ_AHEAD = 3;
