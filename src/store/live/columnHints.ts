/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   columnHints.ts                                     :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { Page, SchemaProperty } from '../../component/types';
import type { FamilyName } from './columnTool';
import { parseTemporalText, type TextParts } from './temporalText';

export type ColumnHints = ReadonlyMap<string, FamilyName>;
export const noHints: ColumnHints = new Map();
export const HINT_SAMPLE = 200;
/** Ruling Q4: fewer matching values than this are no evidence. */
export const HINT_MIN_VALUES = 5;

const blank = /^\s*$/;
const whole = /^-?(?:0|[1-9]\d{0,14})$/;
const year = /^[12]\d{3}$/;
const decimal = /^-?(?:0|[1-9]\d{0,14})\.\d{1,15}$/;
const nameWords = /[^\p{L}]+|(?=\p{Lu}\p{Ll})/u;
// Four digits are as likely a count or a code as a year: the name has to say so (ruling Q4).
const yearWords = new Set(['year', 'years', 'yr', 'annee', 'année', 'año', 'jahr', 'anno']);
// Digits that identify rather than count: a stepper on them invites a wrong edit.
const codeWords = new Set([
  'id', 'ref', 'code', 'phone', 'tel', 'zip', 'zipcode', 'postal', 'postcode',
  'sku', 'isbn', 'ean', 'upc', 'iban', 'ssn', 'pin', 'siret', 'siren',
]);

function words(name: string): string[] {
  return name.split(nameWords).filter(Boolean).map(word => word.toLowerCase());
}

type Shape = 'year' | 'integer' | 'decimal';

function sampleColumn(id: string, pages: readonly Page[]): { shape: Shape; count: number } | undefined {
  let shape: Shape | undefined;
  let count = 0;
  const limit = Math.min(pages.length, HINT_SAMPLE);
  for (let index = 0; index < limit; index++) {
    const value: unknown = pages[index]?.properties[id];
    if (value === null || value === undefined) continue;
    if (typeof value !== 'string') return undefined;
    if (blank.test(value)) continue;
    count++;
    if (decimal.test(value)) {
      shape = 'decimal';
      continue;
    }
    if (!whole.test(value)) return undefined;
    if (shape !== 'decimal' && shape !== 'integer') shape = year.test(value) ? 'year' : 'integer';
  }
  return shape && { shape, count };
}

const TEMPORAL_FAMILY: Readonly<Partial<Record<TextParts, FamilyName>>> = {
  date: 'date',
  year_month: 'date',
  date_time: 'datetime',
  time: 'time',
};

function sampleTemporal(id: string, pages: readonly Page[]): FamilyName | undefined {
  let parts: TextParts | undefined;
  let count = 0;
  const limit = Math.min(pages.length, HINT_SAMPLE);
  for (let index = 0; index < limit; index++) {
    const value: unknown = pages[index]?.properties[id];
    if (value === null || value === undefined) continue;
    if (typeof value !== 'string') return undefined;
    if (blank.test(value)) continue;
    const parsed = parseTemporalText(value);
    if (!parsed) return undefined;
    if (parts === undefined) parts = parsed.shape.parts;
    else if (parsed.shape.parts !== parts) return undefined;
    count++;
  }
  if (count < HINT_MIN_VALUES || parts === undefined) return undefined;
  return TEMPORAL_FAMILY[parts];
}

function hintOf(property: SchemaProperty, pages: readonly Page[]): FamilyName | undefined {
  const temporal = sampleTemporal(property.id, pages);
  if (temporal) return temporal;
  const sample = sampleColumn(property.id, pages);
  if (!sample || sample.count < HINT_MIN_VALUES) return undefined;
  const named = words(property.name ?? '');
  if (named.some(word => codeWords.has(word))) return undefined;
  if (sample.shape !== 'year') return sample.shape;
  return named.some(word => yearWords.has(word)) ? 'year' : 'integer';
}

// Caveat: a guess from at most HINT_SAMPLE loaded rows, and from the column name. A count
// named like nothing in codeWords gets a stepper even when it is really a code; a column
// of HH:MM texts that are really scores or durations gets the time tool (a value like
// 90:15 does not parse, so one such value removes the hint); a value further down that is
// not a number or date is not seen. Leading zeros ("007", "01234") never match, so zip
// codes stay text even when unnamed. The escape hatch is "Show as text" on the column;
// nothing is refused on a guessed column (see commitNumberText).
export function hintColumns(
  properties: Readonly<Record<string, SchemaProperty>>, pages: readonly Page[],
): ColumnHints {
  const hints = new Map<string, FamilyName>();
  for (const property of Object.values(properties)) {
    if (property.type !== 'text' || property.typeContract?.family !== 'text') continue;
    const hint = hintOf(property, pages);
    if (hint) hints.set(property.id, hint);
  }
  return hints.size ? hints : noHints;
}
