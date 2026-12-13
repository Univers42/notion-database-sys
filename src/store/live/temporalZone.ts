/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   temporalZone.ts                                    :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/13 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/13 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import {
  civilFromSeconds,
  secondsFromCivil,
  type CivilFields,
} from './civilCalendar';
import { canonicalShape, formatTemporalText, parseTemporalText, type TextShape } from './temporalText';

/** Returns `local - UTC` in minutes at `utcSeconds` (e.g. +120 for +02:00, -300 for -05:00). */
export type ViewerOffsetMinutes = (utcSeconds: number) => number;

const ZONE_OFFSET_RE = /^([+-])([0-9]{2})(?::?([0-9]{2}))?$/;

export function systemViewerOffset(utcSeconds: number): number {
  const offset = -new Date(utcSeconds * 1000).getTimezoneOffset();
  return offset === 0 ? 0 : offset;
}

/** Format the viewer's offset at `utcSeconds` as `+HH:MM` / `-HH:MM`. */
export function formatViewerOffset(
  utcSeconds: number,
  viewerOffset: ViewerOffsetMinutes = systemViewerOffset,
): string {
  const mins = viewerOffset(utcSeconds);
  const sign = mins < 0 ? '-' : '+';
  const abs = Math.abs(mins);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

export function parseZoneOffsetMinutes(zone: string): number | null {
  if (zone === '') return null;
  if (zone === 'Z') return 0;
  const m = ZONE_OFFSET_RE.exec(zone);
  if (!m) return null;
  const hours = Number(m[2]);
  const minutes = m[3] !== undefined ? Number(m[3]) : 0;
  if (hours > 23 || minutes > 59) return null;
  const total = (m[1] === '-' ? -1 : 1) * (hours * 60 + minutes);
  return total === 0 ? 0 : total;
}

/** Zoned civil fields + ISO offset string -> UTC epoch seconds. */
export function instantFromZonedFields(fields: CivilFields, zone: string): number | null {
  const offsetMinutes = parseZoneOffsetMinutes(zone);
  if (offsetMinutes === null) return null;
  return secondsFromCivil(fields) - offsetMinutes * 60;
}

/** UTC epoch seconds -> wall-clock fields in the viewer's zone. */
export function instantToViewerFields(
  utcSeconds: number,
  viewerOffset: ViewerOffsetMinutes = systemViewerOffset,
): CivilFields {
  return civilFromSeconds(utcSeconds + viewerOffset(utcSeconds) * 60);
}

// Caveat: a wall clock inside a DST gap does not exist (this shifts it forward by the gap
// into the post-transition offset, matching Date) and one inside an overlap names two instants
// (this picks the later, standard-time instant).
/** Viewer wall-clock fields -> UTC epoch seconds. */
export function viewerFieldsToInstant(
  fields: CivilFields,
  viewerOffset: ViewerOffsetMinutes = systemViewerOffset,
): number {
  const wallSeconds = secondsFromCivil(fields);
  const guess = wallSeconds - viewerOffset(wallSeconds) * 60;
  return wallSeconds - viewerOffset(guess) * 60;
}

/** UTC epoch seconds -> text formatted in `shape` at `shape`'s own fixed offset. */
export function formatInstantInShape(utcSeconds: number, shape: TextShape): string {
  const offsetMinutes = parseZoneOffsetMinutes(shape.zone) ?? 0;
  const localFields = civilFromSeconds(utcSeconds + offsetMinutes * 60);
  return formatTemporalText(localFields, shape);
}

export type TemporalContractFamily = 'date' | 'datetime' | 'datetime_tz' | 'time';

export function isTemporalContractFamily(family: string | undefined): family is TemporalContractFamily {
  return family === 'date' || family === 'datetime' || family === 'datetime_tz' || family === 'time';
}

/** Normalize a temporal text value to the exact shape accepted by a contract-bearing column. */
export function encodeContractDateValue(
  text: string,
  family: TemporalContractFamily,
  viewerOffset: ViewerOffsetMinutes = systemViewerOffset,
): string {
  const parsed = parseTemporalText(text);
  if (!parsed || family === 'time') return text;
  const { fields, shape } = parsed;
  if (family === 'date') {
    if (shape.parts !== 'date_time') return text;
    if (!shape.zone) return text.slice(0, 10);
    const utc = instantFromZonedFields(fields, shape.zone);
    return utc === null ? text : formatTemporalText(instantToViewerFields(utc, viewerOffset), canonicalShape('date'));
  }
  if (family === 'datetime') {
    if (shape.parts === 'date') {
      return formatTemporalText(fields, { parts: 'date_time', separator: 'T', seconds: true, fraction: '', zone: '' });
    }
    if (shape.parts !== 'date_time' || !shape.zone) return text;
    const utc = instantFromZonedFields(fields, shape.zone);
    return utc === null ? text : formatTemporalText(instantToViewerFields(utc, viewerOffset), { ...shape, seconds: true, zone: '' });
  }
  if (shape.parts === 'date_time' && shape.zone) return text;
  if (shape.parts !== 'date' && shape.parts !== 'date_time') return text;
  const utc = viewerFieldsToInstant(fields, viewerOffset);
  return formatInstantInShape(utc, { parts: 'date_time', separator: 'T', seconds: true, fraction: shape.fraction, zone: '+00:00' });
}
