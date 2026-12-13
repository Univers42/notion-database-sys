/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   temporalText.ts                                    :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { isValidCivil, type CivilFields } from './civilCalendar.ts';

export type TextParts = 'year' | 'year_month' | 'date' | 'date_time' | 'time';

export interface TextShape {
  readonly parts: TextParts;
  readonly separator: '' | 'T' | ' ';
  readonly seconds: boolean;
  readonly fraction: string;
  readonly zone: string;
}

export interface ParsedText {
  readonly fields: CivilFields;
  readonly shape: TextShape;
}

const YEAR_RE = /^([0-9]{4})$/;
const YEAR_MONTH_RE = /^([0-9]{4})-([0-9]{2})$/;
const DATE_RE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const DATE_TIME_RE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})([ T])(.+)$/;
const TIME_RE =
  /^([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]{1,9}))?)?(Z|[+-]([0-9]{2})(?::?([0-9]{2}))?)?$/;

interface ParsedTime {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly seconds: boolean;
  readonly fraction: string;
  readonly zone: string;
}

function parseTimePart(text: string): ParsedTime | null {
  const m = TIME_RE.exec(text);
  if (!m) return null;
  const zone = m[5] ?? '';
  if (zone && zone !== 'Z') {
    const zHour = Number(m[6]);
    const zMin = m[7] !== undefined ? Number(m[7]) : 0;
    if (zHour > 23 || zMin > 59) return null;
  }
  return {
    hour: Number(m[1]),
    minute: Number(m[2]),
    second: m[3] !== undefined ? Number(m[3]) : 0,
    seconds: m[3] !== undefined,
    fraction: m[4] ?? '',
    zone,
  };
}

function buildResult(fields: CivilFields, shape: TextShape): ParsedText | null {
  return isValidCivil(fields) ? { fields, shape } : null;
}

// Caveat: refuses leading/trailing space, a space before the zone, lower-case `z`, a comma
// fraction, `24:00`, second `60`, week dates, compact `20240101`, signed or 5-digit years,
// and non-ASCII digits so unrecognised formats fall back to the plain text editor.
export function parseTemporalText(text: string): ParsedText | null {
  const ym = YEAR_RE.exec(text);
  if (ym) {
    const fields: CivilFields = { year: Number(ym[1]), month: 1, day: 1, hour: 0, minute: 0, second: 0 };
    return buildResult(fields, { parts: 'year', separator: '', seconds: false, fraction: '', zone: '' });
  }
  const ymm = YEAR_MONTH_RE.exec(text);
  if (ymm) {
    const fields: CivilFields = {
      year: Number(ymm[1]), month: Number(ymm[2]), day: 1, hour: 0, minute: 0, second: 0,
    };
    return buildResult(fields, { parts: 'year_month', separator: '', seconds: false, fraction: '', zone: '' });
  }
  const dm = DATE_RE.exec(text);
  if (dm) {
    const fields: CivilFields = {
      year: Number(dm[1]), month: Number(dm[2]), day: Number(dm[3]), hour: 0, minute: 0, second: 0,
    };
    return buildResult(fields, { parts: 'date', separator: '', seconds: false, fraction: '', zone: '' });
  }
  const dtm = DATE_TIME_RE.exec(text);
  if (dtm) {
    const t = parseTimePart(dtm[5]);
    if (!t) return null;
    const fields: CivilFields = {
      year: Number(dtm[1]), month: Number(dtm[2]), day: Number(dtm[3]),
      hour: t.hour, minute: t.minute, second: t.second,
    };
    const separator = dtm[4] as 'T' | ' ';
    return buildResult(fields, {
      parts: 'date_time', separator, seconds: t.seconds, fraction: t.fraction, zone: t.zone,
    });
  }
  const t = parseTimePart(text);
  if (!t) return null;
  const fields: CivilFields = {
    year: 1970, month: 1, day: 1, hour: t.hour, minute: t.minute, second: t.second,
  };
  return buildResult(fields, {
    parts: 'time', separator: '', seconds: t.seconds, fraction: t.fraction, zone: t.zone,
  });
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function formatTimePart(fields: CivilFields, shape: TextShape): string {
  const hhmm = `${pad(fields.hour, 2)}:${pad(fields.minute, 2)}`;
  if (!shape.seconds) return `${hhmm}${shape.zone}`;
  const frac = shape.fraction ? `.${shape.fraction}` : '';
  return `${hhmm}:${pad(fields.second, 2)}${frac}${shape.zone}`;
}

export function formatTemporalText(fields: CivilFields, shape: TextShape): string {
  if (shape.parts === 'year') return pad(fields.year, 4);
  if (shape.parts === 'year_month') return `${pad(fields.year, 4)}-${pad(fields.month, 2)}`;
  const datePart = `${pad(fields.year, 4)}-${pad(fields.month, 2)}-${pad(fields.day, 2)}`;
  if (shape.parts === 'date') return datePart;
  const timePart = formatTimePart(fields, shape);
  if (shape.parts === 'time') return timePart;
  return `${datePart}${shape.separator}${timePart}`;
}

/** Equal for two values written the same way: fraction compared by digit COUNT, zone verbatim. */
export function shapeKey(shape: TextShape): string {
  return `${shape.parts}|${shape.separator}|${shape.seconds ? 1 : 0}|${shape.fraction.length}|${shape.zone}`;
}

/** Same shape with every fraction digit set to 0 — the shape for a brand-new value. */
export function blankShape(shape: TextShape): TextShape {
  return { ...shape, fraction: '0'.repeat(shape.fraction.length) };
}

/** What an empty column gets: YYYY-MM-DD, YYYY-MM-DD HH:MM:SS, HH:MM:SS. */
export function canonicalShape(kind: 'date' | 'datetime' | 'time'): TextShape {
  if (kind === 'date') {
    return { parts: 'date', separator: '', seconds: false, fraction: '', zone: '' };
  }
  if (kind === 'time') {
    return { parts: 'time', separator: '', seconds: true, fraction: '', zone: '' };
  }
  return { parts: 'date_time', separator: ' ', seconds: true, fraction: '', zone: '' };
}
