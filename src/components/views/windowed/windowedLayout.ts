/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   windowedLayout.ts                                  :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { createScrollMap } from '../../../store/window/scrollMap.ts';
import type { WindowCount } from '../../../store/window/windowQuery';

export const ROW = 34;
export const NUMBER_WIDTH = 72;
export const COLUMN = 180;
const BUFFER = 8;

export function rowLayout(position: number, height: number) {
  const visible = Math.ceil(height / ROW);
  const first = Math.floor(position) - BUFFER;
  return { visible, first, slots: visible + BUFFER * 2, translate: (first - position) * ROW };
}

export function columnWindow(left: number, width: number, count: number) {
  const first = Math.min(count, Math.max(0, Math.floor((left - NUMBER_WIDTH) / COLUMN) - 2));
  const end = Math.min(count, Math.ceil((left + width - NUMBER_WIDTH) / COLUMN) + 2);
  return { first, end, offset: first * COLUMN };
}

export function wheelRows(delta: number, mode: number, height: number) {
  if (mode === 1) return delta;
  return delta * (mode === 2 ? height : 1) / ROW;
}

export function keyPosition(key: string, position: number, height: number) {
  const page = Math.max(1, Math.floor(height / ROW));
  switch (key) {
    case 'Home': return 0;
    case 'End': return Infinity;
    case 'ArrowUp': return position - 1;
    case 'ArrowDown': return position + 1;
    case 'PageUp': return position - page;
    case 'PageDown': return position + page;
    default: return undefined;
  }
}

export function scrollBounds(count: WindowCount | null, reachable: number, height: number) {
  const rows = count?.exact ? count.n : Math.max(count?.n ?? 0, reachable);
  const map = createScrollMap(rows, ROW);
  // The thumb travels one viewport less than the spacer. Scale the two
  // travel distances so the last viewport remains reachable under compression.
  const pixels = Math.max(0, map.totalHeightPx - height);
  const travel = Math.max(0, rows - height / ROW);
  const last = Math.max(0, Math.min(rows, reachable) - height / ROW);
  const clamp = (row: number) => Math.max(0, Math.min(last, row));
  return {
    height: map.totalHeightPx, clamp,
    toPixel: (row: number) => travel ? clamp(row) * pixels / travel : 0,
    toRow: (px: number) => pixels ? clamp(px * travel / pixels) : 0,
  };
}
