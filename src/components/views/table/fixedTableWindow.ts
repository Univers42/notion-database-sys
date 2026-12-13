/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   fixedTableWindow.ts                                :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/13 18:30:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/13 18:30:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

export interface FixedWindow {
  paddingTop: number;
  paddingBottom: number;
  firstIndex: number;
  lastIndex: number;
}

// flushSync keeps the DOM window atomic with scrollTop on wheel and drag, so 3
// rows of overscan (~102px) suffice without mounting extra offscreen rows.
export const FIXED_OVERSCAN_ROWS = 3;

/** Pure fixed-height window calculation for ungrouped tables. */
export function computeFixedWindow(
  scrollTop: number,
  viewportHeight: number,
  scrollMargin: number,
  count: number,
  rowHeight: number,
  overscan = FIXED_OVERSCAN_ROWS,
): FixedWindow {
  if (count <= 0 || viewportHeight <= 0) {
    return { paddingTop: 0, paddingBottom: 0, firstIndex: 0, lastIndex: -1 };
  }
  const bodyTop = Math.max(0, scrollTop - scrollMargin);
  const firstIndex = Math.max(0, Math.floor(bodyTop / rowHeight) - overscan);
  const lastIndex = Math.min(count - 1, Math.ceil((bodyTop + viewportHeight) / rowHeight) + overscan);
  return {
    paddingTop: firstIndex * rowHeight,
    paddingBottom: Math.max(0, (count - 1 - lastIndex) * rowHeight),
    firstIndex,
    lastIndex,
  };
}

/** True when two fixed-height windows describe the exact same slice and spacers. */
export function sameFixedWindow(a: FixedWindow, b: FixedWindow): boolean {
  return a.firstIndex === b.firstIndex && a.lastIndex === b.lastIndex
    && a.paddingTop === b.paddingTop && a.paddingBottom === b.paddingBottom;
}
