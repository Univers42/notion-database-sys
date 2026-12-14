/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   calendarDate.ts                                    :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { ColumnTool } from './columnTool';
import type { LiveColumnSchema } from './liveTypes';
import { readTemporalCellForTool } from './temporalCellEdit';
import { canonicalShape, formatTemporalText } from './temporalText';

// A cell shows what it holds: SQLite types are per value, and Oracle's DATE carries a
// time, so the value decides, never the declared type.
export const DATE_ONLY_TEXT = /^\d{4}-\d{2}-\d{2}$/;

// Caveat: SQLite declarations can be arbitrary. TEXT containing timestamps stays text.
export function isTimestampColumn(column: LiveColumnSchema): boolean {
  return column.normalized_type === 'datetime' ||
    (['text', 'date', 'unknown'].includes(column.normalized_type) &&
      /^(?:datetime|timestamp(?:tz)?)\b/i.test(column.native_type.trim()));
}

// ISO date-only strings default to UTC midnight, which can display a day early.
export function parseCalendarDate(text: unknown): Date | null {
  if (text instanceof Date || typeof text === 'number') {
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof text !== 'string') return null;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!day) {
    const instant = new Date(text.replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T')
      .replace(/(T.*[+-]\d{2})$/, '$1:00'));
    return Number.isNaN(instant.getTime()) ? null : instant;
  }
  // setFullYear avoids the constructor's 1900 offset for years below 100.
  const date = new Date(0);
  date.setFullYear(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  date.setHours(0, 0, 0, 0);
  return formatCalendarDate(date) === text ? date : null;
}

export function formatCalendarDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}([ T])(\d{2}:\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}(?::?\d{2})?)?$/i;

export function isCalendarTimestamp(value: string): boolean {
  return TIMESTAMP.test(value);
}

function trimFraction(raw: string | undefined): string {
  return raw ? raw.replace(/\.?0+$/, '') : '';
}

function formatClock24(hhmm: string, seconds: number, rawSeconds: string | undefined, fraction: string): string {
  if (fraction) {
    const secText = rawSeconds ?? String(seconds).padStart(2, '0');
    return `${hhmm}:${secText}${fraction}`;
  }
  if (seconds > 0) {
    const secText = rawSeconds ?? String(seconds).padStart(2, '0');
    return `${hhmm}:${secText}`;
  }
  return hhmm;
}

export function formatClock(
  source: unknown,
  date = parseCalendarDate(source),
  opts?: { typed24h?: boolean },
): string {
  if (typeof source === 'string' && DATE_ONLY_TEXT.test(source)) return '';
  if (!date) return '';
  // A wall clock can fall inside a DST gap in the viewer's zone.
  const parts = typeof source === 'string' && TIMESTAMP.exec(source);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (opts?.typed24h) {
    const fraction = parts ? trimFraction(parts[4]) : '';
    if (parts && !parts[5]) {
      return formatClock24(parts[2], Number(parts[3] ?? 0), parts[3], fraction);
    }
    const hhmm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    return formatClock24(hhmm, date.getSeconds(), undefined, fraction);
  }
  if (parts && !parts[5]) return parts[2] + (Number(parts[3]) ? ':' + parts[3] : '');
  // An instant is shown on the viewer's clock, in the app's 12-hour form; only a
  // wall clock with no zone (above) keeps the engine's own text.
  const hours = date.getHours();
  const seconds = date.getSeconds();
  return `${hours % 12 || 12}:${pad(date.getMinutes())}${seconds ? ':' + pad(seconds) : ''} ${hours < 12 ? 'AM' : 'PM'}`;
}

export function isAdvisoryDateTool(tool: ColumnTool | null | undefined): tool is ColumnTool {
  return Boolean(tool?.advisory && !tool.hinted);
}

/** Return null for free text so the date formatter cannot invent a time for it. */
export function advisoryDateDisplaySource(value: unknown, tool: ColumnTool | undefined): unknown {
  if (!isAdvisoryDateTool(tool)) return value;
  const cell = readTemporalCellForTool(value, tool);
  if (!cell) return null;
  if (cell.encoding === 'text' || cell.encoding === 'zoned_text') return value;
  const { hour, minute, second } = cell.fields;
  const hasTime = hour !== 0 || minute !== 0 || second !== 0;
  return formatTemporalText(cell.fields, canonicalShape(hasTime ? 'datetime' : 'date'));
}

export function advisoryDateLabel(
  value: unknown,
  tool: ColumnTool,
  formatDate: (source: unknown, options: { typed24h: boolean }) => string | null,
): string | null {
  const source = advisoryDateDisplaySource(value, tool);
  const fallback = typeof value === 'string' ? value : null;
  return source === null ? fallback : formatDate(source, { typed24h: true }) ?? fallback;
}

export function serializeCalendarEdit(date: Date, original: unknown, includeTime: boolean): string {
  if (!includeTime) return formatCalendarDate(date);
  if (typeof original === 'string' && DATE_ONLY_TEXT.test(original)
    && date.getHours() === 0 && date.getMinutes() === 0
    && date.getSeconds() === 0 && date.getMilliseconds() === 0) {
    return formatCalendarDate(date);
  }
  const parts = typeof original === 'string' && TIMESTAMP.exec(original);
  if (!parts) return date.toISOString();
  const [, separator, , seconds, fraction, zone] = parts;
  let iso: string;
  if (zone) {
    // Keep the source offset while representing the instant selected locally.
    const digits = zone.slice(1).replace(':', '');
    const minutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2));
    iso = new Date(date.getTime() + (zone[0] === '-' ? -1 : 1) * minutes * 60000).toISOString();
  } else {
    const wall = new Date(date);
    wall.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
    wall.setUTCHours(date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds());
    iso = wall.toISOString();
  }
  const decimal = fraction ? (iso.slice(19, 23) + fraction.slice(4)).slice(0, fraction.length) : '';
  return iso.slice(0, seconds ? 19 : 16).replace('T', separator) + decimal + (zone ?? '');
}
