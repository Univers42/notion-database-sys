/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   columnTool.ts                                      :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { SchemaProperty } from '../../component/types';
import { acceptsTextInput } from './liveTypes';

export const FAMILIES = [
  'unknown', 'text', 'integer', 'float', 'decimal', 'money', 'boolean', 'date',
  'time', 'datetime', 'datetime_tz', 'year', 'interval', 'json', 'xml', 'uuid',
  'objectid', 'enum', 'set', 'array', 'binary', 'bits', 'geometry', 'network',
  'range', 'text_search', 'vector', 'composite', 'collection',
] as const;
export type FamilyName = (typeof FAMILIES)[number];

export const TOOL = {
  text: 0, integer: 1, decimal: 2, float: 3, toggle: 4, date: 5,
  time: 6, datetime: 7, year: 8, choice: 9, json: 10, opaque: 11,
} as const;
export type ToolKind = (typeof TOOL)[keyof typeof TOOL];
export type ColumnMode = 'raw' | 'smart';

/** How one table's columns are presented. Never a type or a stored value. */
export interface ColumnView {
  readonly mode: ColumnMode;
  /** Ids of the properties shown with the plain text tool. */
  readonly asText: ReadonlySet<string>;
}

export interface ColumnTool {
  readonly shownAsText: boolean;
  readonly loose: boolean;
  readonly kind: ToolKind;
  readonly family: FamilyName;
  readonly declared: string;
  readonly readOnly: boolean;
  readonly min: string | null;
  readonly max: string | null;
  readonly scale: number | null;
  readonly maxChars: number | null;
  readonly hardCap: boolean;
  readonly coerced: boolean;
  readonly auto: boolean;
  readonly engineOnly: boolean;
  readonly hinted: boolean;
  /** The declared type name is not enforced by the engine, so the cell may hold any shape. */
  readonly advisory: boolean;
}

export function offersTextToggle(
  property: Pick<SchemaProperty, 'type'>, tool: ColumnTool | null, shown: boolean,
): boolean {
  return property.type !== 'relation' && tool !== null && !tool.readOnly && (shown || tool.kind !== TOOL.text);
}

export interface ToolView {
  mode: ColumnMode;
  hint?: FamilyName;
  asText?: boolean;
}

const views = {
  raw: [Object.freeze({ mode: 'raw', asText: false }), Object.freeze({ mode: 'raw', asText: true })],
  smart: [Object.freeze({ mode: 'smart', asText: false }), Object.freeze({ mode: 'smart', asText: true })],
} as const satisfies Record<ColumnMode, readonly [ToolView, ToolView]>;

const emptyHints: ReadonlyMap<string, FamilyName> = new Map();

// Caveat: remembers the last Smart-mode hints per schema object so EditPropertiesScreen
// can reuse what the grid already sampled without re-sampling or fetching. Returns
// emptyHints if no view has rendered Smart mode for this schema yet.
const cachedHints = new WeakMap<Readonly<Record<string, SchemaProperty>>, ReadonlyMap<string, FamilyName>>();

/** Hints last computed by a grid/view for this schema object, or an empty map. */
export function cachedColumnHints(
  properties: Readonly<Record<string, SchemaProperty>>,
): ReadonlyMap<string, FamilyName> {
  return cachedHints.get(properties) ?? emptyHints;
}

/** One column's tool for a given view and optional column hints. */
export function columnToolFor(
  property: SchemaProperty,
  view: ColumnView,
  hints: ReadonlyMap<string, FamilyName> = emptyHints,
): ColumnTool | null {
  const [normal, text] = views[view.mode];
  const asText = view.asText.has(property.id);
  const hint = view.mode === 'smart' ? hints.get(property.id) : undefined;
  const base = asText ? text : normal;
  return resolveColumnTool(property, hint === undefined ? base : { mode: 'smart', hint, asText });
}

export function recordDateTool(property: SchemaProperty, view: ColumnView): ColumnTool | undefined {
  // Older mounts expose the timestamp flag without a type contract.
  const typed = property.typeContract ? property : {
    ...property, typeContract: { family: property.dateIncludeTime ? 'datetime' : 'date' },
  };
  return columnToolFor(typed, view) ?? undefined;
}

/** Every column's tool for one table. Properties without a type contract are absent. */
export function columnTools(
  properties: Readonly<Record<string, SchemaProperty>>,
  view: ColumnView,
  hints: ReadonlyMap<string, FamilyName> = emptyHints,
): ReadonlyMap<string, ColumnTool> {
  if (view.mode === 'smart') cachedHints.set(properties, hints);
  const tools = new Map<string, ColumnTool>();
  for (const property of Object.values(properties)) {
    const tool = columnToolFor(property, view, hints);
    if (tool) tools.set(property.id, tool);
  }
  return tools;
}

const familyIds = new Map<string, number>(FAMILIES.map((name, id) => [name, id]));
const kinds = [
  TOOL.text, TOOL.text, TOOL.integer, TOOL.float, TOOL.decimal, TOOL.decimal, TOOL.toggle, TOOL.date,
  TOOL.time, TOOL.datetime, TOOL.datetime, TOOL.year, TOOL.text, TOOL.json, TOOL.text, TOOL.text,
  TOOL.text, TOOL.choice, TOOL.choice, TOOL.json, TOOL.opaque, TOOL.text, TOOL.opaque, TOOL.text,
  TOOL.text, TOOL.opaque, TOOL.opaque, TOOL.text, TOOL.opaque,
] as const satisfies readonly ToolKind[] & { length: typeof FAMILIES.length };

const labels = [
  'Text', 'Whole number', 'Decimal number', 'Number', 'Yes or no', 'Date',
  'Time', 'Date and time', 'Year', 'Choice', 'JSON', 'Read only',
] as const;

type Property = Pick<SchemaProperty, 'nativeType' | 'typeContract'>;
type Entry = { hint: FamilyName | undefined; tool: ColumnTool };

// Caveat: in-place schema edits would leave stale tools. Remapping creates new properties.
const cache = new WeakMap<Property, Entry[]>();

export function resolveColumnTool(property: Property, view: ToolView): ColumnTool | null {
  if (!property.typeContract) return null;
  const slot = (view.mode === 'smart' ? 2 : 0) + (view.asText ? 1 : 0);
  let entries = cache.get(property);
  if (!entries) {
    entries = [];
    cache.set(property, entries);
  }
  const entry = entries[slot];
  if (entry && entry.hint === view.hint) return entry.tool;
  const tool = buildTool(property.typeContract, property.nativeType, view);
  entries[slot] = { hint: view.hint, tool };
  return tool;
}

function decimalLimit({ precision, scale }: NonNullable<Property['typeContract']>): string | null {
  if (precision === undefined || scale === undefined) return null;
  if (!Number.isInteger(precision) || !Number.isInteger(scale) || scale < 0 || scale > precision) return null;
  const whole = '9'.repeat(precision - scale) || '0';
  return scale === 0 ? whole : whole + '.' + '9'.repeat(scale);
}

function buildTool(
  contract: NonNullable<Property['typeContract']>,
  nativeType: string | undefined,
  view: ToolView,
): ColumnTool {
  const id = familyIds.get(contract.family) ?? 0;
  const textInput = acceptsTextInput(contract);
  // SQLite YEAR carries an affinity and may hold non-year text: raw mode edits
  // it as plain text verbatim, while smart mode engages the year stepper.
  const advisoryYear = contract.family === 'year' && Boolean(contract.affinity);
  const declaredKind = textInput || advisoryYear ? TOOL.text : (kinds[id] ?? TOOL.text);
  let kind: ToolKind = advisoryYear && view.mode === 'smart' ? TOOL.year : declaredKind;
  let hinted = false;
  // A hint only upgrades text and plain numbers (kinds 0-3): a column the engine
  // already declares as a date, a choice or a blob keeps its declared tool.
  if (!textInput && view.mode === 'smart' && view.hint && declaredKind <= TOOL.float) {
    kind = kinds[familyIds.get(view.hint) ?? 0] ?? TOOL.text;
    hinted = true;
  }
  const shownAsText = view.asText === true && kind !== TOOL.text && kind !== TOOL.opaque;
  if (shownAsText) kind = TOOL.text;
  const limit = kind === TOOL.decimal && !hinted ? decimalLimit(contract) : null;
  const { affinity, max_chars: maxChars = null, auto } = contract;
  // identity_always is generated and locked by the engine: it refuses edits the
  // same way an opaque value does (number cells already lock on engineOnly).
  const engineOnly = auto === 'identity_always';
  return Object.freeze({
    kind,
    shownAsText,
    loose: contract.loose === true,
    family: FAMILIES[id] ?? 'unknown',
    declared: nativeType?.trim().toLowerCase() ?? '',
    readOnly: kind === TOOL.opaque || engineOnly,
    min: contract.min ?? (limit === null ? null : `-${limit}`),
    max: contract.max ?? limit,
    scale: kind === TOOL.integer ? 0 : kind === TOOL.decimal ? contract.scale ?? null : null,
    maxChars,
    hardCap: maxChars !== null && contract.enforced === true,
    coerced: kind === TOOL.text && (affinity === 'integer' || affinity === 'real' || affinity === 'numeric'),
    auto: engineOnly || auto === 'rowid' || auto === 'identity',
    engineOnly,
    hinted: hinted && !view.asText,
    advisory: Boolean(affinity),
  });
}

export function columnToolBadge(tool: ColumnTool): string {
  if (!tool.hinted) return tool.declared;
  const label = labels[tool.kind].toLowerCase();
  return tool.declared ? `${tool.declared} · ${label}` : label;
}

const JSON_REWRITE_NOTE = 'Saving rewrites this value: key order, spacing and duplicate keys are not kept.';
const TEXT_SEARCH_NOTE = 'Stored as written lexemes.';
const MONEY_NOTE = 'The server formats and rounds the amount.';

export function columnToolNote(tool: Pick<ColumnTool, 'family' | 'declared'>): string | undefined {
  if (tool.family === 'json' && tool.declared === 'json') return JSON_REWRITE_NOTE;
  if (tool.family === 'text_search') return TEXT_SEARCH_NOTE;
  if (tool.family === 'money') return MONEY_NOTE;
  return undefined;
}

export function describeColumnTool(tool: ColumnTool): string {
  const note = columnToolNote(tool);
  if (tool.shownAsText) {
    const declaredKind = kinds[familyIds.get(tool.family) ?? 0] ?? TOOL.text;
    const base = `${labels[declaredKind]}, shown as text`;
    return note ? `${base}. ${note}` : base;
  }
  const parts: string[] = [labels[tool.kind]];
  if (tool.hinted) parts.push('guessed from the values');
  if (tool.maxChars !== null) {
    const suffix = tool.hardCap ? '' : ' (not enforced by the database)';
    parts.push(`up to ${tool.maxChars} characters${suffix}`);
  }
  if (tool.scale !== null && tool.scale > 0) parts.push(`${tool.scale} decimals`);
  if (tool.auto) {
    parts.push(tool.engineOnly ? 'filled in by the database, cannot be changed' : 'filled in by the database');
  }
  if (tool.coerced) parts.push('stored as a number when it looks like one');
  if (note) parts.push(note);
  return parts.join(', ');
}
