/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   calendarDragMath.ts                                 :+:      :+:    :+:  */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/07/08 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/07/08 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

// ─── calendarDragMath — hit-testing, previews, single-commit appliers ───────
// Pure (no React/DOM). Commit functions take injected updateProp/ensureEndProp
// callbacks (the timelineDragUtils shape) so they unit-test with stubs and the
// hook stays a thin wiring layer.

import { parseCalendarDate, serializeCalendarEdit } from '../../../../store/live/calendarDate';
import { storedNumericDateFor, type DateWriteContext } from '../../../../store/live/storedDateWrite';
import { addDays } from 'date-fns';
import type { CalendarDragKind, CalEvent, CellRect, DayKey } from './calendarTypes';
import { diffDayKeys, fromDayKey } from './calendarGrid';

/**
 * Day under the pointer. Containment first; otherwise the NEAREST cell (by
 * clamped distance) so a drag never "loses" the grid at its edges. Null only
 * for an empty snapshot.
 */
export function hitTestDay(cells: readonly CellRect[], x: number, y: number): DayKey | null {
  let best: CellRect | null = null;
  let bestDist = Infinity;
  for (const cell of cells) {
    const dx = Math.max(cell.left - x, 0, x - cell.right);
    const dy = Math.max(cell.top - y, 0, y - cell.bottom);
    const dist = dx * dx + dy * dy;
    if (dist === 0) return cell.dayKey;
    if (dist < bestDist) { bestDist = dist; best = cell; }
  }
  return best?.dayKey ?? null;
}

export interface DragOrigin {
  startKey: DayKey;
  endKey: DayKey;
  /** The day the pointer went down on. */
  anchorKey: DayKey;
}

export interface DragPreview {
  startKey: DayKey;
  endKey: DayKey;
}

const shiftKey = (key: DayKey, days: number): DayKey => {
  const d = addDays(fromDayKey(key), days);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * The live range for a drag. move preserves duration; resizes clamp so the
 * range never inverts (collapsing to a point at worst); create draws in both
 * directions from the anchor.
 */
export function previewDrag(
  kind: CalendarDragKind,
  origin: DragOrigin,
  currentKey: DayKey,
): DragPreview {
  if (kind === 'move') {
    const delta = diffDayKeys(currentKey, origin.anchorKey);
    return { startKey: shiftKey(origin.startKey, delta), endKey: shiftKey(origin.endKey, delta) };
  }
  if (kind === 'resize-left') {
    return {
      startKey: currentKey <= origin.endKey ? currentKey : origin.endKey,
      endKey: origin.endKey,
    };
  }
  if (kind === 'resize-right') {
    return {
      startKey: origin.startKey,
      endKey: currentKey >= origin.startKey ? currentKey : origin.startKey,
    };
  }
  // create
  return currentKey < origin.anchorKey
    ? { startKey: currentKey, endKey: origin.anchorKey }
    : { startKey: origin.anchorKey, endKey: currentKey };
}

/** Shifts an ISO datetime by whole days, keeping its time-of-day. */
export function shiftIsoPreservingTime(
  iso: string,
  days: number,
  ctx?: DateWriteContext,
  pageId?: string,
  propId?: string,
): string | number {
  const date = parseCalendarDate(iso);
  if (!date) return iso;
  return (propId ? storedNumericDateFor(addDays(date, days), propId, ctx, pageId) : null)
    ?? serializeCalendarEdit(addDays(date, days), iso, iso.length > 10);
}

type UpdateFn = (pageId: string, propId: string, value: string | number) => void;
type EnsureFn = () => { id: string } | null;

/** Move: shift start (and end when ranged) by the drag delta. Never creates
 *  an end property (mirrors timeline applyMoveDrag). */
export function applyMoveDrag(
  ev: CalEvent,
  deltaDays: number,
  startPropId: string,
  updateProp: UpdateFn,
  ensureEndProp: EnsureFn,
  ctx?: DateWriteContext,
): void {
  if (deltaDays === 0) return;
  updateProp(ev.pageId, startPropId, shiftIsoPreservingTime(ev.startIso, deltaDays, ctx, ev.pageId, startPropId));
  if (!ev.endIso) return;
  const endProp = ensureEndProp();
  if (!endProp) return;
  updateProp(ev.pageId, endProp.id, shiftIsoPreservingTime(ev.endIso, deltaDays, ctx, ev.pageId, endProp.id));
}

/** Resize-left: move the start to `newStartKey` (time-of-day preserved). */
export function applyResizeStartDrag(
  ev: CalEvent,
  newStartKey: DayKey,
  startPropId: string,
  updateProp: UpdateFn,
  ctx?: DateWriteContext,
): void {
  const delta = diffDayKeys(newStartKey, ev.startKey);
  if (delta === 0) return;
  updateProp(ev.pageId, startPropId, shiftIsoPreservingTime(ev.startIso, delta, ctx, ev.pageId, startPropId));
}

/** Resize-right: write the end — the gesture that upgrades a point event to
 *  a range (creates + pairs the End Date property on first use). */
export function applyResizeEndDrag(
  ev: CalEvent,
  newEndKey: DayKey,
  updateProp: UpdateFn,
  ensureEndProp: EnsureFn,
  ctx?: DateWriteContext,
): void {
  const endProp = ensureEndProp();
  if (!endProp) return;
  const base = ev.endIso ?? ev.startIso;
  const baseKey = ev.endIso ? ev.endKey : ev.startKey;
  updateProp(ev.pageId, endProp.id, shiftIsoPreservingTime(base, diffDayKeys(newEndKey, baseKey), ctx, ev.pageId, endProp.id));
}

/** Properties for a drag-created page: start always, end only for a span. */
export function buildCreateProperties(
  preview: DragPreview,
  startPropId: string,
  endPropId: string | null,
  ctx?: DateWriteContext,
): Record<string, string | number> {
  const props: Record<string, string | number> = {
    [startPropId]: storedNumericDateFor(fromDayKey(preview.startKey), startPropId, ctx) ?? fromDayKey(preview.startKey).toISOString(),
  };
  if (endPropId && preview.endKey !== preview.startKey) {
    props[endPropId] = storedNumericDateFor(fromDayKey(preview.endKey), endPropId, ctx) ?? fromDayKey(preview.endKey).toISOString();
  }
  return props;
}
