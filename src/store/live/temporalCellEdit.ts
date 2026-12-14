/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   temporalCellEdit.ts                                :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/13 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/13 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import {
  daysFromCivil,
  daysInMonth,
  shiftCivil,
  weekdayOf,
  type CivilFields,
} from './civilCalendar';
import { TOOL, type ColumnTool, type FamilyName } from './columnTool';
import {
  detectColumnEncoding,
  newTemporalValue,
  readTemporalCell,
  readZonedTemporalCell,
  writeTemporalCell,
  type ColumnEncoding,
  type TemporalCell,
  type TemporalKind,
} from './temporalEncoding';
import { formatTemporalText, parseTemporalText, type TextShape } from './temporalText';
import {
  formatInstantInShape,
  systemViewerOffset,
  viewerFieldsToInstant,
  type ViewerOffsetMinutes,
} from './temporalZone';

export type PanelTemporalKind = 'date' | 'datetime' | 'time';

export function temporalKindOf(tool: ColumnTool | undefined): PanelTemporalKind | null {
  if (!tool) return null;
  if (tool.kind === TOOL.date) return 'date';
  if (tool.kind === TOOL.datetime) return 'datetime';
  if (tool.kind === TOOL.time) return 'time';
  return null;
}

export function isBlankCell(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

/** Read a cell according to its ColumnTool (zoned viewer wall clock for `datetime_tz`). */
export function readTemporalCellForTool(
  value: unknown,
  tool: ColumnTool | undefined,
  viewerOffset: ViewerOffsetMinutes = systemViewerOffset,
): TemporalCell | null {
  const kind = temporalKindOf(tool);
  if (!tool || !kind) return null;
  const advisory = tool.advisory && !tool.hinted;
  if (tool.family === 'datetime_tz') {
    const zoned = readZonedTemporalCell(value, viewerOffset);
    if (zoned || !advisory) return zoned;
  }
  return readTemporalCell(value, kind, advisory);
}

export const NO_ZONE_ERROR = 'This column has no time zone. Remove the zone or type the local time.';
const UNZONED_FAMILIES = new Set<FamilyName>(['datetime', 'date', 'time', 'year']);

/** Refuse explicit zone suffixes (`Z`, `+hh:mm`, `-hh:mm`, `+hhmm`) on unzoned columns. */
export function validateTemporalTextInput(text: string, tool: ColumnTool | undefined): string | null {
  if (!tool || tool.advisory || tool.hinted || !UNZONED_FAMILIES.has(tool.family)) return null;
  const parsed = parseTemporalText(text.trim());
  if (parsed && parsed.shape.zone !== '') return NO_ZONE_ERROR;
  return null;
}

export function usesTemporalEditor(
  propertyType: string,
  tool: ColumnTool | undefined,
  value: unknown,
): boolean {
  if (!tool || tool.shownAsText) return false;
  if (propertyType === 'date') {
    if (tool.hinted) return false;
  } else if (propertyType !== 'text') {
    return false;
  }
  const kind = temporalKindOf(tool);
  if (!kind) return false;
  return isBlankCell(value) || readTemporalCellForTool(value, tool) !== null;
}

/** Output shape for a blank cell in a declared temporal column. */
export function declaredEmptyShape(
  family: FamilyName,
  columnValues: Iterable<unknown>,
): TextShape | null {
  if (family === 'date') return { parts: 'date', separator: '', seconds: false, fraction: '', zone: '' };
  if (family === 'time') return { parts: 'time', separator: '', seconds: true, fraction: '', zone: '' };
  if (family === 'datetime') return { parts: 'date_time', separator: 'T', seconds: true, fraction: '', zone: '' };
  if (family === 'datetime_tz') {
    const col = detectColumnEncoding(columnValues, 'datetime');
    if (col.kind === 'text' && col.shape && col.shape.zone) return col.shape;
    return { parts: 'date_time', separator: 'T', seconds: true, fraction: '', zone: '+00:00' };
  }
  return null;
}

/** Format a newly picked value for a blank cell in a declared temporal column. */
export function newDeclaredTemporalValue(
  family: FamilyName,
  shape: TextShape,
  fields: CivilFields,
  viewerOffset: ViewerOffsetMinutes = systemViewerOffset,
): string {
  const clamped = clampDay(fields);
  if (family === 'datetime_tz') {
    return formatInstantInShape(viewerFieldsToInstant(clamped, viewerOffset), shape);
  }
  return formatTemporalText(clamped, shape);
}

export type TemporalCommit = { kind: 'write'; value: string | number } | { kind: 'unchanged' };

export function commitTemporal(
  cell: TemporalCell,
  fields: CivilFields,
  previous: unknown,
  fraction?: string,
): TemporalCommit {
  const value = writeTemporalCell(cell, fields, fraction);
  return value === previous ? { kind: 'unchanged' } : { kind: 'write', value };
}

export function commitNewTemporal(
  column: ColumnEncoding,
  kind: TemporalKind,
  fields: CivilFields,
): TemporalCommit | null {
  const value = newTemporalValue(column, kind, fields);
  return value === null ? null : { kind: 'write', value };
}

export interface MonthGrid {
  readonly leadingBlanks: number;
  readonly days: number;
}

export function monthGrid(year: number, month: number): MonthGrid {
  const days = daysInMonth(year, month);
  if (days === 0) return { leadingBlanks: 0, days: 0 };
  return { leadingBlanks: weekdayOf(daysFromCivil(year, month, 1)), days };
}

export function clampDay(fields: CivilFields): CivilFields {
  const max = daysInMonth(fields.year, fields.month);
  if (max === 0 || fields.day <= max) return fields;
  return { ...fields, day: max };
}

export function todayCivil(): CivilFields {
  const now = new Date();
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
    hour: 0,
    minute: 0,
    second: 0,
  };
}

export type CommitDecision =
  | { readonly kind: 'write'; readonly value: string | number }
  | { readonly kind: 'none' };

export interface CommitDecisionInput {
  readonly cell: TemporalCell | null;
  readonly column: ColumnEncoding | null;
  readonly kind: TemporalKind;
  readonly draft: CivilFields;
  readonly fraction?: string;
  readonly userChanged: boolean;
  readonly original: unknown;
}

/** Decide whether closing the temporal panel should write a value or do nothing. */
export function commitDecision(input: CommitDecisionInput): CommitDecision {
  const fields = clampDay(input.draft);
  if (input.cell) {
    const res = commitTemporal(input.cell, fields, input.original, input.fraction);
    return res.kind === 'write' ? res : { kind: 'none' };
  }
  if (!input.userChanged || !input.column) return { kind: 'none' };
  const column =
    input.column.kind === 'text' && input.column.shape && input.fraction !== undefined
      ? { ...input.column, shape: { ...input.column.shape, fraction: input.fraction } }
      : input.column;
  const res = commitNewTemporal(column, input.kind, fields);
  return res?.kind === 'write' ? res : { kind: 'none' };
}

export interface PanelPlacement {
  readonly top: number;
  readonly left: number;
  readonly above: boolean;
}

/** Place the panel below the anchor cell, flipping above when room runs out and clamping to viewport. */
export function placeTemporalPanel(
  anchor: { readonly top: number; readonly bottom: number; readonly left: number },
  panel: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
  pad = 8,
  gap = 4,
): PanelPlacement {
  const above = anchor.bottom + gap + panel.height > viewport.height - pad;
  const rawTop = above ? anchor.top - gap - panel.height : anchor.bottom + gap;
  const maxTop = Math.max(pad, viewport.height - panel.height - pad);
  const maxLeft = Math.max(pad, viewport.width - panel.width - pad);
  return {
    top: Math.max(pad, Math.min(rawTop, maxTop)),
    left: Math.max(pad, Math.min(anchor.left, maxLeft)),
    above,
  };
}

/** Step a 0..max time unit forward or backward with wrap-around. */
export function stepTimeUnit(value: number, max: number, delta: 1 | -1): number {
  const span = max + 1;
  return (((value + delta) % span) + span) % span;
}

export interface DigitBufferResult {
  readonly value: number | null;
  readonly nextBuffer: string;
  readonly advance: boolean;
}

/** Accumulate up to two typed digits for a bounded time unit (0..max). */
export function pushTimeDigit(buffer: string, digit: string, max: number): DigitBufferResult {
  if (!/^[0-9]$/.test(digit)) {
    return { value: null, nextBuffer: buffer, advance: false };
  }
  const combined = buffer + digit;
  const num = Number(combined);
  const advance = combined.length >= 2;
  return {
    value: num <= max ? num : null,
    nextBuffer: advance ? '' : combined,
    advance,
  };
}

/** Format month names in UTC so western timezones never shift the 1st of the month back. */
export function monthLabels(style: 'long' | 'short', locale?: string): readonly string[] {
  const fmt = new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' });
  return Array.from({ length: 12 }, (_, i) => fmt.format(new Date(Date.UTC(2024, i, 1))));
}

/** Format Monday-first narrow weekday initials in UTC (2024-01-01 is a Monday). */
export function weekdayInitials(locale?: string): readonly string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' });
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2024, 0, 1 + i))));
}

/** Map a calendar grid navigation key to the next focused CivilFields, or null if unhandled. */
export function stepDayByKey(key: string, shiftKey: boolean, focused: CivilFields): CivilFields | null {
  if (key === 'ArrowLeft') return shiftCivil(focused, 'day', -1);
  if (key === 'ArrowRight') return shiftCivil(focused, 'day', 1);
  if (key === 'ArrowUp') return shiftCivil(focused, 'day', -7);
  if (key === 'ArrowDown') return shiftCivil(focused, 'day', 7);
  if (key === 'PageUp') return shiftCivil(focused, shiftKey ? 'year' : 'month', -1);
  if (key === 'PageDown') return shiftCivil(focused, shiftKey ? 'year' : 'month', 1);
  const wd = weekdayOf(daysFromCivil(focused.year, focused.month, focused.day));
  if (key === 'Home') return shiftCivil(focused, 'day', -wd);
  if (key === 'End') return shiftCivil(focused, 'day', 6 - wd);
  return null;
}
