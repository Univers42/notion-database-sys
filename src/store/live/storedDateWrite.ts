import type { Page, SchemaProperty } from '../../types/database';
import { isAdvisoryDateTool } from './calendarDate';
import type { CivilFields } from './civilCalendar';
import { HINT_SAMPLE } from './columnHints';
import { resolveColumnTool } from './columnTool';
import { isBlankCell, readTemporalCellForTool, temporalKindOf } from './temporalCellEdit';
import { detectColumnEncoding, newTemporalValue, writeTemporalCell } from './temporalEncoding';

const rawView = { mode: 'raw' } as const;

export interface DateWriteContext {
  readonly pages: Readonly<Record<string, Page>>;
  readonly properties: Readonly<Record<string, SchemaProperty>>;
  readonly databaseId: string;
}

function localCivilFields(date: Date, withTime: boolean): CivilFields {
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    hour: withTime ? date.getHours() : 0,
    minute: withTime ? date.getMinutes() : 0,
    second: withTime ? date.getSeconds() : 0,
  };
}

/** Sample up to HINT_SAMPLE cell values for a property within a database. */
export function sampleColumnValues(
  pages: Readonly<Record<string, Page>>,
  databaseId: string,
  propId: string,
): unknown[] {
  const values: unknown[] = [];
  for (const id in pages) {
    const page = pages[id];
    if (page.databaseId !== databaseId) continue;
    values.push(page.properties[propId]);
    if (values.length >= HINT_SAMPLE) break;
  }
  return values;
}

/** Return the cell's or column's SQLite numeric encoding for `date` when the target
 *  is an advisory, non-hinted SQLite date column; otherwise return null so callers
 *  preserve their exact pre-existing text fallback. */
export function storedNumericDate(
  date: Date,
  original: unknown,
  prop?: SchemaProperty,
  columnValues?: Iterable<unknown>,
): number | null {
  if (prop?.type !== 'date' || !prop.typeContract?.affinity) return null;
  const tool = resolveColumnTool(prop, rawView);
  if (!isAdvisoryDateTool(tool)) return null;
  const kind = temporalKindOf(tool);
  if (kind !== 'date' && kind !== 'datetime') return null;
  const fields = localCivilFields(date, kind === 'datetime');
  if (!isBlankCell(original)) {
    const cell = readTemporalCellForTool(original, tool);
    if (!cell || (cell.encoding !== 'unix_seconds' && cell.encoding !== 'unix_millis' && cell.encoding !== 'julian_day')) {
      return null;
    }
    const written = writeTemporalCell({ ...cell, sourceText: undefined }, fields);
    return typeof written === 'number' ? written : null;
  }
  const column = detectColumnEncoding(columnValues ?? [], kind);
  if (column.kind !== 'unix_seconds' && column.kind !== 'unix_millis' && column.kind !== 'julian_day') {
    return null;
  }
  const written = newTemporalValue(column, kind, fields);
  return typeof written === 'number' ? written : null;
}

/** Look up a target cell's property, original value, and sampled column values from
 *  `ctx` and return its SQLite numeric encoding when applicable, or null. */
export function storedNumericDateFor(
  date: Date,
  propId: string,
  ctx?: DateWriteContext,
  pageId?: string,
  propOverride?: SchemaProperty,
): number | null {
  if (!ctx) return null;
  const prop = propOverride ?? ctx.properties[propId];
  const original = pageId ? ctx.pages[pageId]?.properties[propId] : undefined;
  return storedNumericDate(
    date,
    original,
    prop,
    sampleColumnValues(ctx.pages, ctx.databaseId, propId),
  );
}
