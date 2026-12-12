/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   scrollMap.ts                                       :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * Browser element height ceiling in pixels.
 * Chromium saturates around 33.5M px and Firefox around 17.8M px; 15M px stays
 * safely below all browser layout limits while preserving full-range scrolling.
 */
export const MAX_SCROLL_HEIGHT_PX = 15_000_000;

/**
 * Caveat: Added before `Math.floor(px / scale)` in `pxToRow` because `row * scale`
 * with non-binary-exact `scale` (e.g. `15_000_000 / 10^9`) can round down by ~1 ULP
 * (~2e-7 rows at 10^9), which would otherwise drop `rowToPx(r)` to `r - 1`.
 */
const ROUNDING_BIAS = 1e-5;

export interface ScrollMap {
  readonly rowCount: number;
  readonly rowHeight: number;
  readonly totalHeightPx: number;
  rowToPx(row: number): number;
  pxToRow(px: number): number;
}

/**
 * Creates a linear, monotonic pixel ↔ row mapping for up to 10^9 rows under the
 * browser's element height ceiling so native scroll limits never truncate huge tables.
 */
export function createScrollMap(rowCount: number, rowHeight: number): ScrollMap {
  if (!Number.isFinite(rowCount) || rowCount < 0) {
    throw new RangeError(`Invalid rowCount: ${rowCount}`);
  }
  if (!Number.isFinite(rowHeight) || rowHeight <= 0) {
    throw new RangeError(`Invalid rowHeight: ${rowHeight}`);
  }

  const count = Math.trunc(rowCount);
  if (count === 0) {
    return {
      rowCount: 0,
      rowHeight,
      totalHeightPx: 0,
      rowToPx: () => 0,
      pxToRow: () => 0,
    };
  }

  const totalHeightPx = Math.min(count * rowHeight, MAX_SCROLL_HEIGHT_PX);
  const scale = totalHeightPx / count;
  const maxRow = count - 1;

  return {
    rowCount: count,
    rowHeight,
    totalHeightPx,
    rowToPx(row: number): number {
      const clamped = Math.min(maxRow, Math.max(0, Math.trunc(row)));
      return clamped * scale;
    },
    pxToRow(px: number): number {
      if (!Number.isFinite(px) || px <= 0) return 0;
      if (px >= totalHeightPx) return maxRow;
      return Math.min(maxRow, Math.floor(px / scale + ROUNDING_BIAS));
    },
  };
}
