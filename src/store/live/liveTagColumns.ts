import type { SchemaProperty } from '../../component/types';
import { enumOptions } from './liveSchemaMapper';
import type { LiveColumnSchema } from './liveTypes';
import { toDisplayString } from './liveValueCodec';

/**
 * Which columns choose from a set of values (#272). The engine's schema decides first:
 * an enum is a select and a MySQL SET a multi-select with their declared values. What the
 * unified schema leaves untyped is read from the rows: a list held in json or text
 * (`["read","update"]`), an array with no declared values, and text that keeps repeating
 * a few short values with no enum behind it.
 *
 * Caveat: the rows are a sample. A list column whose rows are all empty stays text, the
 * promotion decision reads at most MAX_OPTIONS / MAX_REPEATING_VALUES values, and a text
 * column that merely looks like a list, or repeats a few values by chance, is offered as
 * tags too. A select still accepts a new value, so a wrong guess costs a differently drawn
 * cell, never a refused edit. The sample only DECIDES the type: growTagOptions then adds
 * every value the rows hold, so a value past the sample is never drawn as "Empty".
 */
const SAMPLE_ROWS = 50;
const MAX_TAG_LENGTH = 40;
const MAX_OPTIONS = 30;
const MIN_REPEATING_ROWS = 20;
const MAX_REPEATING_VALUES = 12;
const MIN_REPEATS_PER_VALUE = 3;
const MAX_CHOICE_LENGTH = 30;
const MYSQL_SET = /^set\((.*)\)$/i;

/** The values a MySQL `SET('a','b')` declares; null for any other native type. */
export function mysqlSetValues(nativeType: string | undefined): string[] | null {
  const declared = MYSQL_SET.exec(nativeType ?? '')?.[1];
  if (!declared) return null;
  return [...declared.matchAll(/'((?:[^']|'')*)'/g)].map((match) => match[1].replaceAll("''", "'"));
}

/** The list a cell holds, as an array or as JSON text; null when it holds anything else. */
export function tagsOfCell(raw: unknown): string[] | null {
  let value = raw;
  if (typeof raw === 'string') {
    if (!raw.trimStart().startsWith('[')) return null;
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(value)) return null;
  return value.every((tag) => typeof tag === 'string' && tag !== '' && tag.length <= MAX_TAG_LENGTH)
    ? value as string[]
    : null;
}

function tagOptionsOf(name: string, rows: Record<string, unknown>[]): string[] | null {
  const seen = new Set<string>();
  let sampled = 0;
  for (const row of rows) {
    const raw = row[name];
    if (raw === null || raw === undefined) continue;
    const tags = tagsOfCell(raw);
    if (!tags) return null;
    tags.forEach((tag) => seen.add(tag));
    sampled += 1;
    if (sampled === SAMPLE_ROWS) break;
  }
  return seen.size > 0 && seen.size <= MAX_OPTIONS ? [...seen].sort((a, b) => a.localeCompare(b)) : null;
}

/** The few short values a text column keeps repeating; null when it reads as free text. */
function repeatingValuesOf(name: string, rows: Record<string, unknown>[]): string[] | null {
  const seen = new Set<string>();
  const sample = rows.slice(0, SAMPLE_ROWS).map((row) => row[name]).filter((value) => value !== null && value !== undefined);
  for (const value of sample) {
    if (typeof value !== 'string' || value === '' || value.length > MAX_CHOICE_LENGTH || value.includes('\n')) return null;
    seen.add(value);
    if (seen.size > MAX_REPEATING_VALUES) return null;
  }
  const repeats = sample.length >= MIN_REPEATING_ROWS && sample.length >= seen.size * MIN_REPEATS_PER_VALUE;
  return repeats ? [...seen].sort((a, b) => a.localeCompare(b)) : null;
}

/** Applies what the rows say to the properties the schema left open, in place. */
export function promoteTagColumns(
  properties: Record<string, SchemaProperty>,
  rows: Record<string, unknown>[],
): void {
  for (const [name, property] of Object.entries(properties)) {
    const openMultiSelect = property.type === 'multi_select' && !property.options?.length;
    if (property.type !== 'text' && property.type !== 'id' && !openMultiSelect) continue;
    const tags = tagOptionsOf(name, rows);
    if (tags) {
      properties[name] = { ...property, type: 'multi_select', options: enumOptions(tags) };
      continue;
    }
    const choices = property.type === 'text' ? repeatingValuesOf(name, rows) : null;
    if (choices) properties[name] = { ...property, type: 'select', options: enumOptions(choices) };
  }
}

/** Caveat: past 100 distinct values a "tag" column is free text in practice — a
 *  100-entry dropdown is already hard to scan and the 8-colour palette has cycled
 *  a dozen times — so it demotes to text for the whole table instead of growing
 *  options without bound. 100 sits well above the 30-value promotion cap, so real
 *  tag columns keep their tags while near-unique columns (slugs, ids) read as text.
 *  The count covers the rows at hand: a filtered page can judge differently than
 *  the full preload. */
const MAX_LIVE_OPTIONS = 100;

/** The values one cell contributes, mirroring decodeLiveValue's select /
 *  multi_select branches (minus the MySQL SET split — declared columns never grow). */
function tagValuesOfCell(raw: unknown, multi: boolean): string[] {
  if (raw === null || raw === undefined || raw === '') return [];
  if (!multi) return [toDisplayString(raw)];
  const tags = tagsOfCell(raw);
  if (tags) return tags;
  return Array.isArray(raw) ? raw.map(toDisplayString) : [toDisplayString(raw)];
}

function growOneProperty(
  properties: Record<string, SchemaProperty>,
  name: string,
  property: SchemaProperty,
  rows: Record<string, unknown>[],
): void {
  const options = property.options ?? [];
  const known = new Set(options.map((option) => option.id));
  const fresh: string[] = [];
  const multi = property.type === 'multi_select';
  for (const row of rows) {
    for (const value of tagValuesOfCell(row[name], multi)) {
      if (value === '' || known.has(value)) continue;
      known.add(value);
      fresh.push(value);
    }
  }
  if (fresh.length === 0) return;
  if (known.size > MAX_LIVE_OPTIONS) {
    properties[name] = { ...property, type: 'text', options: undefined };
    return;
  }
  const ids = options.map((option) => option.id);
  properties[name] = {
    ...property,
    options: [...options, ...enumOptions([...ids, ...fresh]).slice(ids.length)],
  };
}

/** Every value the rows hold joins the options (sampled options first, then new
 *  values in first-seen order; existing option ids and colours never change), so
 *  a row past the sample never renders "Empty" while the engine holds text. Runs
 *  on each decode — first load, later pages, poll reloads. Engine-declared enums
 *  and MySQL SETs keep their declared options: the engine enforces those, and the
 *  cell renderer draws any stray value as a plain tag. */
export function growTagOptions(
  properties: Record<string, SchemaProperty>,
  rows: Record<string, unknown>[],
  columns: LiveColumnSchema[] = [],
): void {
  const byName = new Map(columns.map((column) => [column.name, column]));
  for (const [name, property] of Object.entries(properties)) {
    if (property.type !== 'select' && property.type !== 'multi_select') continue;
    const column = byName.get(name);
    if (column?.normalized_type === 'enum' || mysqlSetValues(column?.native_type)) continue;
    // Raw skips promotion, but declared arrays still need Smart's option order and colours.
    if (column?.normalized_type === 'array' && property.type === 'multi_select' && !property.options?.length) {
      const tags = tagOptionsOf(name, rows);
      if (tags) properties[name] = { ...property, options: enumOptions(tags) };
    }
    growOneProperty(properties, name, properties[name], rows);
  }
}
