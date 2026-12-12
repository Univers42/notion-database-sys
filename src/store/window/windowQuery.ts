/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   windowQuery.ts                                     :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/** Opaque keyset cursor issued by the router; never parsed or built on the client (HT3). */
export type OpaqueCursor = WindowCellValue | readonly OpaqueCursor[] | { readonly [key: string]: OpaqueCursor };

export type WindowOrderDirection = 'asc' | 'desc';

export type WindowOrderKey = readonly [column: string, direction: WindowOrderDirection];

export type WindowCountMode = 'none' | 'estimate' | 'exact';

export interface WindowRequest {
  op: 'window';
  resource: string;
  filter?: unknown;
  order: readonly WindowOrderKey[];
  after?: OpaqueCursor | null;
  before?: OpaqueCursor | null;
  offset?: number;
  limit: number;
  count?: WindowCountMode;
  count_budget_ms?: number;
  fields?: readonly string[];
  cell_cap?: number;
}

export interface WindowColumn {
  name: string;
  type: string;
}

export type WindowCellTagKind =
  | 'bytes'
  | 'nan'
  | 'inf'
  | '-inf'
  | 'badutf8'
  | `trunc:${number}`;

export type WindowCellTag = readonly [row: number, col: number, kind: WindowCellTagKind];

export type WindowCellValue = string | number | boolean | null;

export interface WindowCount {
  n: number;
  exact: boolean;
}

export type OrderIndex = 'building' | 'waiting' | 'ready' | 'refused';

export function orderIndex(answer: unknown): OrderIndex | undefined {
  const state = (answer as { order_index?: unknown } | null)?.order_index;
  if (state === 'building' || state === 'waiting' || state === 'ready' || state === 'refused') return state;
  return undefined;
}

export interface WindowResponse {
  order_index?: OrderIndex;
  cols: readonly WindowColumn[];
  rows: readonly (readonly WindowCellValue[])[];
  tags?: readonly WindowCellTag[];
  first_key: OpaqueCursor | null;
  last_key: OpaqueCursor | null;
  has_more: boolean;
  count?: WindowCount;
}

export interface SeekIndexRequest {
  op: 'seek_index';
  resource: string;
  filter?: unknown;
  order: readonly WindowOrderKey[];
  stride: number;
  after?: OpaqueCursor | null;
  budget_ms?: number;
}

export interface SeekIndexResponse {
  order_index?: OrderIndex;
  count?: WindowCount;
  anchors: readonly OpaqueCursor[];
  scanned: number;
  done: boolean;
}

export interface DecodedWindowBlock {
  cols: readonly WindowColumn[];
  rows: readonly (readonly WindowCellValue[])[];
  rowCount: number;
  colCount: number;
  /** Sparse tag index keyed by `row * colCount + col` to avoid per-cell wrapper objects. */
  tagsByCell: ReadonlyMap<number, WindowCellTagKind>;
  firstKey: OpaqueCursor | null;
  lastKey: OpaqueCursor | null;
  hasMore: boolean;
  count?: WindowCount;
}

const EMPTY_TAGS: ReadonlyMap<number, WindowCellTagKind> = new Map();

/**
 * Decodes one columnar `op:'window'` response into a block without copying or rounding
 * cell values, preserving exact wire strings (bigint, decimal, dates) and JSON numbers.
 */
export function decodeWindowResponse(response: WindowResponse): DecodedWindowBlock {
  const colCount = response.cols.length;
  const rowCount = response.rows.length;
  const rawTags = response.tags;

  let tagsByCell = EMPTY_TAGS;
  if (rawTags && rawTags.length > 0 && colCount > 0) {
    const map = new Map<number, WindowCellTagKind>();
    for (let i = 0; i < rawTags.length; i += 1) {
      const [r, c, kind] = rawTags[i];
      if (r >= 0 && r < rowCount && c >= 0 && c < colCount) {
        map.set(r * colCount + c, kind);
      }
    }
    tagsByCell = map;
  }

  return {
    cols: response.cols,
    rows: response.rows,
    rowCount,
    colCount,
    tagsByCell,
    firstKey: response.first_key,
    lastKey: response.last_key,
    hasMore: response.has_more,
    count: response.count,
  };
}

/**
 * Looks up the fidelity tag (e.g. `nan`, `bytes`, `trunc:<len>`) for one cell in O(1)
 * without allocating per-cell metadata during block decode.
 */
export function getCellTag(
  block: DecodedWindowBlock,
  row: number,
  col: number,
): WindowCellTagKind | undefined {
  if (row < 0 || row >= block.rowCount || col < 0 || col >= block.colCount) {
    return undefined;
  }
  return block.tagsByCell.get(row * block.colCount + col);
}

// Caveat: polling once a second can leave a newly ready page idle for almost a second.
export function pauseOrder(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    const timer = setTimeout(finish, 1000);
    signal.addEventListener('abort', finish, { once: true });
    if (signal.aborted) finish();
  });
}

export interface WindowFailure {
  status?: number;
  order_index?: OrderIndex;
  message?: string;
  error?: unknown;
  code?: unknown;
}

function preparing(error: unknown): boolean {
  if (orderIndex(error) !== 'building') return false;
  const failure = error as WindowFailure;
  return failure.status === 429 || (failure.status === 422 &&
    [failure.error, failure.message, failure.code].some(value => typeof value === 'string' && value.includes('window_page_timeout')));
}

// A build poll must surface a plain 429 immediately, even though initial reads retry busy slots.
const polls = new WeakSet<AbortSignal>();

export function isOrderPoll(signal: AbortSignal): boolean {
  return polls.has(signal);
}

type Send<T> = (signal: AbortSignal) => Promise<T>;
type Observe = (answer: unknown) => void;

export async function requestOrder<T>(send: Send<T>, signal: AbortSignal, observe: Observe): Promise<T> {
  try {
    const answer = await send(signal);
    if (!signal.aborted) observe(answer);
    return answer;
  } catch (error) {
    if (signal.aborted) throw error;
    observe(error);
    if (!preparing(error)) throw error;
    return pollOrder(send, signal, observe, error);
  }
}

async function pollOrder<T>(send: Send<T>, signal: AbortSignal, observe: Observe, initial: unknown): Promise<T> {
  const deadline = new AbortController();
  const retry = AbortSignal.any([signal, deadline.signal]);
  polls.add(retry);
  // Caveat: a build taking over 90 s still needs a manual retry, even if nearly done.
  const timer = setTimeout(() => deadline.abort(), 90_000);
  let lastError = initial;
  try {
    while (!retry.aborted) {
      await pauseOrder(retry);
      if (retry.aborted) break;
      try {
        const answer = await send(retry);
        if (retry.aborted) break;
        observe(answer);
        return answer;
      } catch (error) {
        if (retry.aborted) break;
        observe(error);
        if (!preparing(error)) throw error;
        lastError = error;
      }
    }
    throw lastError;
  } finally {
    clearTimeout(timer);
  }
}

export class WindowRange {
  readonly active = new Map<number, AbortController>();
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
      load(block);
    }
  }
}

// Caveat: three extra blocks cover several wheel frames but waste reads on a sudden reversal.
const READ_AHEAD = 3;
