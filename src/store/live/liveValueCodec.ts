/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveValueCodec.ts                                  :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * Engine row values → notion cell values for the live-mapped properties
 * (see liveSchemaMapper for the type mapping). Decode rules:
 * - number stays number (string numerics coerced, non-empty non-numeric strings kept)
 * - checkbox → boolean; date → the ISO string shape the views format
 * - relation: the FK scalar becomes `[<live page id>]` in the target table
 *   (`baas:<dbId>:<refTable>:<fk>`) so the views resolve names lazily
 * - array → multi_select string values; json/objectid/unknown → display string
 * The encode direction (UI → wire) returns `undefined` for properties that must
 * never be written ('id'-typed read-only renders, formula/rollup/…): callers
 * SKIP undefined. Encoding is idempotent (encode(encode(x)) === encode(x)) so
 * the state diff can compare property-level encodings while the publisher
 * re-encodes column-aware (date vs datetime, numeric FKs) before sending.
 */

import { DATE_ONLY_TEXT, isCalendarTimestamp, isTimestampColumn } from './calendarDate';
import { mysqlSetValues, tagsOfCell } from './liveTagColumns';
import {
  encodeContractDateValue,
  isTemporalContractFamily,
  systemViewerOffset,
  type ViewerOffsetMinutes,
} from './temporalZone';
import type { SchemaProperty } from '../../component/types';
// Type-only (erased at runtime): node:test never needs to resolve the alias.
import type { PropertyValue } from '@notion-db/contract-types';
import { geocodePlaceColumn } from './placeColumns';
import {
  bigintWireValue,
  formatLivePageId,
  parseLivePageId,
  type LiveColumnSchema,
  type LiveMountRef,
} from './liveTypes';
import { coerceNumberTextToDouble } from './numberText';
import { parseJsonCellInput } from './jsonCellEdit';

/** Property types the write path encodes; everything else is skipped. A `place`
 *  column is text-backed (its value is a place NAME) so it round-trips to the
 *  engine; the DERIVED `__place` (id `__*`) is excluded by the diff, not here. */
const ENCODABLE_TYPES = new Set([
  'title', 'text', 'url', 'email', 'phone', 'checkbox', 'number',
  'date', 'select', 'multi_select', 'relation', 'place',
]);
const NUMERIC_COLUMN_TYPES = new Set(['integer', 'float', 'decimal']);

/** Scalar → display string (objects become compact JSON, never `[object …]`). */
export function toDisplayString(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' || typeof raw === 'boolean' || typeof raw === 'bigint') {
    return String(raw);
  }
  try {
    return JSON.stringify(raw) ?? '';
  } catch {
    return String(raw);
  }
}

/**
 * Extract the clean place NAME from a raw cell value, unwrapping a place object
 * (`{address}`) or an accidentally JSON-stringified one (`'{"address":"Reims"}'`).
 * The latter is legacy data written before place encoding was hardened; tolerating
 * it here lets old rows display + geocode correctly. Unwraps a few levels in case
 * of repeated wrapping.
 */
export function placeAddressFromRaw(raw: unknown): string {
  let value: unknown = raw;
  for (let depth = 0; depth < 3; depth += 1) {
    if (value && typeof value === 'object' && 'address' in value) {
      value = (value as { address?: unknown }).address;
      continue;
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.startsWith('{') && trimmed.includes('address')) {
        try {
          const parsed: unknown = JSON.parse(trimmed);
          if (parsed && typeof parsed === 'object' && 'address' in parsed) {
            value = (parsed as { address?: unknown }).address;
            continue;
          }
        } catch {
          /* not JSON — fall through to display the string as-is */
        }
      }
    }
    break;
  }
  return toDisplayString(value);
}

/** Lenient numeric coercion: numeric strings stay text when a JS number loses value. */
export function toNumberValue(raw: unknown): number | string | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const text = raw.trim();
    return coerceNumberTextToDouble(text);
  }
  return null;
}

/** Non-empty engine text that a number property cannot coerce stays raw data. */
function decodeNumberValue(raw: unknown): number | string | null {
  const numeric = toNumberValue(raw);
  if (numeric !== null) return numeric;
  return typeof raw === 'string' && raw.trim() !== '' ? raw : null;
}

/** One engine cell → the notion value shape its mapped property expects. */
export function decodeLiveValue(
  raw: unknown,
  property: SchemaProperty,
  column: LiveColumnSchema | undefined,
  mount: LiveMountRef,
): PropertyValue {
  if (raw === null || raw === undefined) {
    if (property.type === 'title') return '';
    if (property.type === 'relation' || property.type === 'multi_select') return [];
    return null;
  }
  // '' is engine data, not absence: number/checkbox used to erase it (→ null /
  // false), so an empty cell was indistinguishable from NULL / an unchecked box.
  if (raw === '' && (property.type === 'number' || property.type === 'checkbox')) return '';
  switch (property.type) {
    case 'title':
      return toDisplayString(raw);
    case 'checkbox':
      return Boolean(raw);
    case 'number':
      return decodeNumberValue(raw);
    case 'date':
      return toDisplayString(raw);
    case 'select':
      return toDisplayString(raw); // option ids = raw values (liveSchemaMapper)
    case 'multi_select':
      if (typeof raw === 'string' && mysqlSetValues(column?.native_type)) return raw === '' ? [] : raw.split(',');
      return tagsOfCell(raw) ?? (Array.isArray(raw) ? raw.map(toDisplayString) : [toDisplayString(raw)]);
    case 'relation': {
      const ref = column?.references;
      if (!ref?.table) return [];
      // cross-mount target carries its own dbId; same-mount falls back to this mount.
      return [formatLivePageId({ dbId: ref.dbId ?? mount.dbId, table: ref.table }, toDisplayString(raw))];
    }
    case 'place': {
      // text-backed location attribute: the cell value is a place NAME, geocoded
      // (offline) to coordinates so the Map view can plot it. Legacy rows may hold
      // a JSON-stringified `{address}` — placeAddressFromRaw recovers the name.
      const address = placeAddressFromRaw(raw);
      const coords = column ? geocodePlaceColumn(column.name, address) : null;
      return coords ? { address, lat: coords[0], lng: coords[1] } : { address };
    }
    default:
      if (property.type === 'text' && column?.normalized_type === 'json') {
        try {
          return JSON.stringify(raw) ?? '';
        } catch {
          return toDisplayString(raw);
        }
      }
      return toDisplayString(raw); // text + read-only `id` presentation
  }
}

/** Date cell → wire: `date` columns get YYYY-MM-DD, `datetime` columns get the
 *  full ISO string; without column metadata the stored string passes through. */
export function encodeDateValue(
  value: PropertyValue,
  column?: LiveColumnSchema,
  viewerOffset: ViewerOffsetMinutes = systemViewerOffset,
): unknown {
  const text = toDisplayString(value);
  if (column?.contract?.affinity) return text === '' ? null : text;
  if (text.trim() === '') return null;
  const family = column?.contract?.family;
  if (isTemporalContractFamily(family)) {
    return encodeContractDateValue(text, family, viewerOffset);
  }
  if (column && isTimestampColumn(column) && isCalendarTimestamp(text)) return text;
  // A column declared DATE (SQLite reports it as datetime) keeps a date-only edit as a
  // date: widening it to UTC midnight would store a time the user never typed.
  if (column && /^date$/i.test(column.native_type.trim()) && DATE_ONLY_TEXT.test(text)) return text;
  const parsed = Date.parse(text);
  if (Number.isNaN(parsed)) return text; // not parseable — pass through verbatim
  if (column?.normalized_type === 'date') {
    return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : new Date(parsed).toISOString().slice(0, 10);
  }
  if (column?.normalized_type === 'datetime') return new Date(parsed).toISOString();
  return text;
}

/**
 * Notion cell value → engine value (UI → wire). Returns `undefined` for
 * properties that must never be written (read-only 'id' renders, unsupported
 * types) — callers skip undefined. Idempotent per type (see module doc).
 */
export function encodeLiveValue(
  value: PropertyValue,
  property: SchemaProperty,
  column?: LiveColumnSchema,
): unknown {
  if (!ENCODABLE_TYPES.has(property.type)) return undefined;
  if (value === null || value === undefined) {
    return property.type === 'title' ? '' : null;
  }
  switch (property.type) {
    case 'title':
      return toDisplayString(value);
    case 'checkbox':
      return Boolean(value);
    case 'number':
      return toNumberValue(value);
    case 'date':
      return encodeDateValue(value, column);
    case 'select': {
      const id = toDisplayString(value); // option id === raw value (liveSchemaMapper)
      return id === '' ? null : id;
    }
    case 'multi_select': {
      const tags = (Array.isArray(value) ? value : [value]).map(toDisplayString);
      if (mysqlSetValues(column?.native_type)) return tags.join(',');
      // Promoted from a list held in json or text: the cell keeps its JSON text (#272).
      return column && column.normalized_type !== 'array' ? JSON.stringify(tags) : tags;
    }
    case 'relation': {
      const first = Array.isArray(value) ? value[0] : value;
      if (first === null || first === undefined || first === '') return null; // empty → NULL FK
      const ref = typeof first === 'string' ? parseLivePageId(first) : null;
      const pk = ref ? ref.pk : toDisplayString(first); // non-live id = already a pk (idempotent)
      if (column?.normalized_type === 'bigint') return bigintWireValue(pk);
      if (column && NUMERIC_COLUMN_TYPES.has(column.normalized_type)) {
        const numeric = toNumberValue(pk);
        if (numeric !== null) return numeric;
      }
      return pk;
    }
    case 'place': {
      // The place NAME goes back to the text column — coords are derived, never
      // written. Value is `{address,…}` from decode or a plain string from the
      // inline editor; either way only the name is sent.
      const addr = placeAddressFromRaw(value);
      return addr === '' ? null : addr;
    }
    default: { // text | url | email | phone
      // Defence: a place-cell object reaching a text column (place retyping not
      // applied for this write) must store the NAME, never the `{address}` JSON.
      if (value && typeof value === 'object' && 'address' in value) {
        const addr = placeAddressFromRaw(value);
        return addr === '' ? null : addr;
      }
      if (column?.normalized_type === 'json' && typeof value === 'string') {
        const parsed = parseJsonCellInput(value);
        return parsed.ok ? parsed.value : undefined;
      }
      return toDisplayString(value);
    }
  }
}
