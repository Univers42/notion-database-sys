/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   temporalEncoding.ts                                :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import {
  MAX_YEAR,
  MIN_YEAR,
  civilFromSeconds,
  secondsFromCivil,
  type CivilFields,
} from './civilCalendar.ts';
import {
  blankShape,
  canonicalShape,
  formatTemporalText,
  parseTemporalText,
  shapeKey,
  type TextShape,
} from './temporalText.ts';
import {
  formatInstantInShape,
  instantFromZonedFields,
  instantToViewerFields,
  systemViewerOffset,
  viewerFieldsToInstant,
  type ViewerOffsetMinutes,
} from './temporalZone.ts';

export type NumericEncoding = 'unix_seconds' | 'unix_millis' | 'julian_day' | 'year_integer';
export type TemporalKind = 'date' | 'datetime' | 'time' | 'year';

export type TextCell = {
  readonly encoding: 'text';
  readonly fields: CivilFields;
  readonly shape: TextShape;
};

export type ZonedTextCell = {
  readonly encoding: 'zoned_text';
  readonly fields: CivilFields;
  readonly shape: TextShape;
  readonly source: string;
  readonly viewerOffset: ViewerOffsetMinutes;
};

export type NumericCell = {
  readonly encoding: NumericEncoding;
  readonly fields: CivilFields;
  readonly source: number;
  readonly sourceText?: string;
};

export type TemporalCell = TextCell | ZonedTextCell | NumericCell;

export type ColumnEncoding =
  | { readonly kind: 'empty' }
  | { readonly kind: 'mixed' }
  | { readonly kind: 'text'; readonly shape: TextShape | null }
  | { readonly kind: NumericEncoding };

const SECONDS_PER_DAY = 86400;
const JULIAN_UNIX_EPOCH = 2440587.5;
const MIN_UNIX_SECONDS = -62167219200;
const MIN_UNIX_MILLIS = -62167219200000;
const MAX_UNIX_MILLIS = 253402300799999;
const MIN_JULIAN_DAY = 1721059.5;
const MAX_JULIAN_DAY = 5373484.499999;

// Caveat: a unix-seconds value between 1970-01-20 and 1970-03-04 is read as a julian day;
// one before 1970-01-20 is refused, because it is ambiguous with a julian day before year 0;
// a seconds value past year 5138 is read as milliseconds, and a milliseconds value within
// ±3 years of 1970 as seconds.
// Caveat: the panel shows numeric dates in UTC; the computer's time zone plays no part.
function readNumericCell(value: number, kind: TemporalKind): NumericCell | null {
  if (!Number.isFinite(value) || kind === 'time') return null;
  if (kind === 'year') {
    if (!Number.isInteger(value) || value < MIN_YEAR || value > MAX_YEAR) return null;
    const fields: CivilFields = { year: value, month: 1, day: 1, hour: 0, minute: 0, second: 0 };
    return { encoding: 'year_integer', fields, source: value };
  }
  if (Math.abs(value) >= 1e11) {
    if (!Number.isInteger(value) || value < MIN_UNIX_MILLIS || value > MAX_UNIX_MILLIS) return null;
    return { encoding: 'unix_millis', fields: civilFromSeconds(Math.floor(value / 1000)), source: value };
  }
  if (value >= MIN_JULIAN_DAY && value <= MAX_JULIAN_DAY) {
    const seconds = Math.round((value - JULIAN_UNIX_EPOCH) * SECONDS_PER_DAY);
    return { encoding: 'julian_day', fields: civilFromSeconds(seconds), source: value };
  }
  if (value >= 0 && value < MIN_JULIAN_DAY) return null;
  if (value >= MIN_UNIX_SECONDS) {
    return { encoding: 'unix_seconds', fields: civilFromSeconds(value), source: value };
  }
  return null;
}

/** One cell → fields plus what is needed to write it back; null = not a date the tools may touch. */
export function readTemporalCell(value: unknown, kind: TemporalKind, advisory = false): TextCell | NumericCell | null {
  if (typeof value === 'number') return readNumericCell(value, kind);
  if (typeof value !== 'string') return null;
  const parsed = parseTemporalText(value);
  if (!parsed) {
    // Caveat: compact dates like 20240501 look like Unix seconds in advisory columns.
    if (!advisory || !/^-?\d+(\.\d+)?$/.test(value)) return null;
    const numeric = readNumericCell(Number(value), kind);
    return numeric && { ...numeric, sourceText: value };
  }
  if (kind === 'time') {
    if (parsed.shape.parts !== 'time' && parsed.shape.parts !== 'date_time') return null;
  } else if (parsed.shape.parts === 'time') {
    return null;
  }
  return { encoding: 'text', fields: parsed.fields, shape: parsed.shape };
}

/** Zoned timestamp text -> viewer's local wall clock + source shape for round-trip commit. */
export function readZonedTemporalCell(
  value: unknown,
  viewerOffset: ViewerOffsetMinutes = systemViewerOffset,
): ZonedTextCell | null {
  if (typeof value !== 'string') return null;
  const cell = readTemporalCell(value, 'datetime');
  if (!cell || cell.encoding !== 'text' || !cell.shape.zone) return null;
  const utcSeconds = instantFromZonedFields(cell.fields, cell.shape.zone);
  if (utcSeconds === null) return null;
  return {
    encoding: 'zoned_text',
    fields: instantToViewerFields(utcSeconds, viewerOffset),
    shape: cell.shape,
    source: value,
    viewerOffset,
  };
}

function sameCivilFields(a: CivilFields, b: CivilFields): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute &&
    a.second === b.second
  );
}

/** The cell with new fields, in the cell's own encoding. Unchanged fields return the original value. */
export function writeTemporalCell(
  cell: TemporalCell,
  fields: CivilFields,
  fraction?: string,
): string | number {
  if (cell.encoding === 'text') {
    const shape = fraction !== undefined && fraction !== cell.shape.fraction
      ? { ...cell.shape, fraction }
      : cell.shape;
    return formatTemporalText(fields, shape);
  }
  if (cell.encoding === 'zoned_text') {
    const fractionChanged = fraction !== undefined && fraction !== cell.shape.fraction;
    if (!fractionChanged && sameCivilFields(fields, cell.fields)) return cell.source;
    const shape = fractionChanged ? { ...cell.shape, fraction } : cell.shape;
    return formatInstantInShape(viewerFieldsToInstant(fields, cell.viewerOffset), shape);
  }
  const value = writeNumericCell(cell, fields);
  if (cell.sourceText === undefined) return value;
  return value === cell.source ? cell.sourceText : String(value);
}

function writeNumericCell(cell: NumericCell, fields: CivilFields): number {
  if (cell.encoding === 'year_integer') return cell.source + (fields.year - cell.fields.year);
  const delta = secondsFromCivil(fields) - secondsFromCivil(cell.fields);
  if (delta === 0) return cell.source;
  if (cell.encoding === 'unix_seconds') return cell.source + delta;
  if (cell.encoding === 'unix_millis') return cell.source + delta * 1000;
  return cell.source + delta / SECONDS_PER_DAY;
}

/** One pass over the loaded values of a column (null / undefined skipped), stops at the first conflict. */
export function detectColumnEncoding(values: Iterable<unknown>, kind: TemporalKind): ColumnEncoding {
  let encoding: (TextCell | NumericCell)['encoding'] | null = null;
  let firstKey = '';
  let shape: TextShape | null = null;

  for (const value of values) {
    if (value === null || value === undefined) continue;
    const cell = readTemporalCell(value, kind);
    if (!cell) return { kind: 'mixed' };
    if (encoding === null) {
      encoding = cell.encoding;
      if (cell.encoding === 'text') {
        firstKey = shapeKey(cell.shape);
        shape = blankShape(cell.shape);
      }
      continue;
    }
    if (cell.encoding !== encoding) return { kind: 'mixed' };
    if (cell.encoding === 'text' && shape !== null && shapeKey(cell.shape) !== firstKey) {
      shape = null;
    }
  }

  if (encoding === null) return { kind: 'empty' };
  if (encoding === 'text') return { kind: 'text', shape };
  return { kind: encoding };
}

/** A value for an EMPTY cell of that column; null = no tool (plain text editor). */
export function newTemporalValue(
  column: ColumnEncoding,
  kind: TemporalKind,
  fields: CivilFields,
): string | number | null {
  if (column.kind === 'empty') {
    if (kind === 'year') return fields.year;
    return formatTemporalText(fields, canonicalShape(kind));
  }
  if (column.kind === 'mixed') return null;
  if (column.kind === 'text') {
    return column.shape ? formatTemporalText(fields, column.shape) : null;
  }
  if (column.kind === 'year_integer') return fields.year;
  const seconds = secondsFromCivil(fields);
  if (column.kind === 'unix_seconds') return seconds;
  if (column.kind === 'unix_millis') return seconds * 1000;
  return seconds / SECONDS_PER_DAY + JULIAN_UNIX_EPOCH;
}
