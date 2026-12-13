/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   format.ts                                          :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/03 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/04/04 23:14:05 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { format, parseISO, isValid } from 'date-fns';
import type { SchemaProperty, PropertyValue } from '../types/database';
import { safeString } from './safeString';
import { isCalendarTimestamp, parseCalendarDate } from '../store/live/calendarDate';
import { formatDateValue } from '../components/views/timeline/timelineDatePickerTypes';
import { liveColumnStyle } from '../store/live/liveSchemaMapper';

/** Input accepted by date-formatting helpers. */
type DateInput = string | Date | undefined;

/**
 * Formats a number into a compact human-readable string.
 *
 * @example
 * formatNumber(1400000) // => "1.4M"
 * formatNumber(12000)   // => "12.0K"
 * formatNumber(999)     // => "999"
 */
export function formatNumber(val: number): string {
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (Math.abs(val) >= 10_000)   return `${(val / 1_000).toFixed(1)}K`;
  return val.toLocaleString();
}

/** Format a year value without thousands separators, padding `0` to `0000`. */
export function formatYearValue(value: unknown): string {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 9999) {
    return String(value).padStart(4, '0');
  }
  if (typeof value === 'string' && /^\d{1,4}$/.test(value.trim())) {
    return value.trim().padStart(4, '0');
  }
  return String(value);
}

/** Shared number-cell formatting for live exact and ordinary/friendly views. */
export function formatLiveNumber(value: unknown, isLiveRow: boolean): string {
  if (typeof value === 'string') {
    if (value.trim() === '') return '';
    if (/^-?\d+$/.test(value.trim()) && !Number.isSafeInteger(Number(value))) {
      return value;
    }
  } else if (typeof value !== 'number') {
    return String(value);
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  if (!isLiveRow) return numeric.toLocaleString();
  if (liveColumnStyle() === 'exact') return String(value);
  if (Object.is(numeric, -0)) return '-0';
  const text = String(numeric);
  if (text.includes('e')) return text;
  // A double needs at most 17 significant digits, but 0.0000012345678901234567 needs 22 fraction places.
  return numeric.toLocaleString(undefined, { maximumSignificantDigits: 17 });
}

/**
 * Formats an ISO string or Date into full date+time display.
 *
 * @returns Formatted string like "Jan 5, 2026 3:42 PM", or "—" on failure.
 */
export function formatDateTime(isoOrDate: DateInput): string {
  if (!isoOrDate) return '—';
  try {
    const d = typeof isoOrDate === 'string' ? parseISO(isoOrDate) : isoOrDate;
    if (!isValid(d)) return '—';
    return format(d, 'MMM d, yyyy h:mm a');
  } catch {
    return '—';
  }
}

/**
 * Formats an ISO string or Date into short date display.
 *
 * @returns Formatted string like "Jan 5, 2026", or "—" on failure.
 */
export function formatDate(isoOrDate: DateInput): string {
  if (!isoOrDate) return '—';
  try {
    const d = typeof isoOrDate === 'string' ? parseISO(isoOrDate) : isoOrDate;
    if (!isValid(d)) return '—';
    return format(d, 'MMM d, yyyy');
  } catch {
    return '—';
  }
}

/**
 * Formats an ISO string or Date into compact month+day.
 *
 * @returns Formatted string like "Jan 5", or empty string on failure.
 */
export function formatShortDate(isoOrDate: DateInput): string {
  if (!isoOrDate) return '';
  try {
    const d = typeof isoOrDate === 'string' ? parseISO(isoOrDate) : isoOrDate;
    if (!isValid(d)) return '';
    return format(d, 'MMM d');
  } catch {
    return '';
  }
}

// Calendar labels retain the source day even when a driver adds a UTC time.
// Timestamp cells use formatDateValue to display the viewer's local instant.
export function safeDateFormat(value: unknown, pattern = 'MMM d, yyyy'): string | null {
  if (value === null || value === undefined || value === '') return null;
  const dayOnly = pattern === 'MMM d, yyyy';
  const d = dayOnly && typeof value === 'string' && isCalendarTimestamp(value)
    ? parseCalendarDate(value.slice(0, 10))
    : parseCalendarDate(value);
  if (!d) return null;
  try {
    return format(d, pattern);
  } catch {
    return null;
  }
}

/** A value that already leads with a calendar date, whatever trails it. */
const LEADING_DATE = /^\d{4}-\d{2}-\d{2}/;

/**
 * Narrows any date-ish value to `yyyy-MM-dd`, the only format
 * `<input type="date">` accepts. A live-DB `date` column arrives as a full
 * Postgres timestamptz ("2026-09-19T08:54:05.240944+00:00"); handing that
 * straight to the input makes the browser REJECT it — the field renders blank
 * and the console fills with "does not conform to the required format,
 * yyyy-MM-dd".
 *
 * A string that already leads with the date is SLICED, never re-parsed: a
 * date-only value stored at midnight UTC shifts a day backwards for anyone west
 * of Greenwich if it round-trips through a local-time `Date`. Only values that
 * are not already date-led fall through to parsing. Unparseable → '' so the
 * caller stays a controlled input.
 */
export function toDateInputValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'string') {
    return LEADING_DATE.test(value) ? value.slice(0, 10) : '';
  }
  const d = value instanceof Date ? value : new Date(value as number);
  return isValid(d) ? format(d, 'yyyy-MM-dd') : '';
}

/**
 * Renders a property value as a plain-text string suitable for display.
 *
 * Handles type-specific formatting: numbers use `formatLiveNumber`,
 * selects resolve to their label via `prop.options`, dates use `formatDate`,
 * checkboxes become "✓" or "—". Falls back to `String(val)` for unknown types.
 *
 * @param val  - The raw property value from a page's properties map.
 * @param prop - The schema definition for this property (provides type and options).
 * @returns Human-readable string, or "—" for empty/null values.
 */
export function formatCellValue(val: PropertyValue, prop: SchemaProperty, isLiveRow = false): string {
  if (val === undefined || val === null || val === '') return '—';
  if (prop.type === 'number') {
    if (prop.typeContract?.family === 'year' && !prop.typeContract.affinity) return formatYearValue(val);
    return formatLiveNumber(val, isLiveRow);
  }
  if (prop.type === 'select' || prop.type === 'status') {
    const opt = prop.options?.find(o => o.id === val);
    return opt?.value ?? safeString(val);
  }
  if (prop.type === 'date') {
    const typed24h = Boolean(prop.typeContract && !prop.typeContract.affinity);
    return formatDateValue(val, { format: prop.dateFormat, includeTime: prop.dateIncludeTime, typed24h }) ?? '—';
  }
  if (prop.type === 'checkbox') return val ? '✓' : '—';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

/**
 * Converts a point sequence into a smooth cubic Bézier SVG path string
 * via Catmull-Rom spline interpolation.
 *
 * Pure function with no DOM access. The control points are derived from
 * neighboring points using 1/6 tangent scaling for natural curvature.
 *
 * @param pts - Ordered array of {x, y} points. Needs >= 2 for a valid path.
 * @returns SVG path `d` attribute string, or empty string if fewer than 2 points.
 */
export function smoothLine(pts: ReadonlyArray<{ x: number; y: number }>): string {
  if (pts.length < 2) return '';
  if (pts.length === 2) return `M${pts[0].x} ${pts[0].y} L${pts[1].x} ${pts[1].y}`;
  let path = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    path += ` C${cp1x.toFixed(1)} ${cp1y.toFixed(1)} ${cp2x.toFixed(1)} ${cp2y.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return path;
}
