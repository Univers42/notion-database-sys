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

export interface WindowResponse {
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
