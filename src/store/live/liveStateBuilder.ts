/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveStateBuilder.ts                                :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * (schema, rowsByTable) → NotionState for live mounts, mirroring the structure
 * workspaceDatabaseLoad synthesizes: one Database per table (id =
 * `baas:<dbId>:<table>`, humanized name), pages keyed
 * `baas:<dbId>:<table>:<pk>` (pk from primary_key columns; mongo `_id`; keyless
 * rows use a read-position identity),
 * one default table view per database + a board view when an enum column
 * exists (grouped by the first select property). App-registered table
 * presets (liveViewPresets) can upgrade text columns to select, derive a
 * place property, and contribute curated views. Tables that the primary
 * table references arrive as schema-only databases (no rows) so relation
 * properties can resolve names lazily (`getPage` on demand).
 */

import type { DatabaseSchema, NotionState, Page, ViewConfig } from '../../component/types';
import {
  decodeLivePosition,
  encodeLiveKey,
  encodeLivePosition,
  NO_PRIMARY_KEY,
} from './liveRowIdentity';
import { columnViewStore } from './columnViewStore';
import { humanizeName, liveColumnStyle, mapLiveTable } from './liveSchemaMapper';
import { growTagOptions, promoteTagColumns } from './liveTagColumns';
import { decodeLiveValue, toDisplayString } from './liveValueCodec';
import {
  applyLivePresetProperties,
  buildLivePresetViews,
  decodeLivePlaceValue,
  LIVE_PLACE_PROPERTY_ID,
} from './liveViewPresets';
import {
  formatLiveDatabaseId,
  formatLivePageId,
  parseLiveDatabaseId,
  type LiveMountRef,
  type LiveSchemaResponse,
  type LiveTableSchema,
} from './liveTypes';

/** Deterministic fallback when a row has no parseable timestamp column. */
export const LIVE_EPOCH_ISO = '1970-01-01T00:00:00.000Z';
const LIVE_EDITOR = 'live';
/** Show every preloaded live row at once — the table view virtualizes, so the
 *  legacy 50-row "Load more" cap is unnecessary here (must stay ≥ the adapter's
 *  MAX_PRELOAD_ROWS so nothing is hidden behind a Load-more button). */
const LIVE_TABLE_LOAD_LIMIT = 5000;

function rowTimestamp(row: Record<string, unknown>, names: string[]): string {
  for (const name of names) {
    const raw = row[name];
    if (typeof raw === 'string' && !Number.isNaN(Date.parse(raw))) return raw;
  }
  return LIVE_EPOCH_ISO;
}

/** One mounted table → one notion DatabaseSchema (`rows`, when available,
 *  feed the preset select-option synthesis — see liveViewPresets). */
export function buildLiveDatabase(
  table: LiveTableSchema,
  ref: LiveMountRef,
  rows: Record<string, unknown>[] = [],
): DatabaseSchema {
  const { properties, titlePropertyId } = mapLiveTable(table, ref.dbId);
  applyLivePresetProperties(properties, ref, rows);
  const id = formatLiveDatabaseId(ref);
  // Caveat: option-based boards and filters on sampled columns exist only in Smart.
  if (columnViewStore.get(id).mode === 'smart') promoteTagColumns(properties, rows);
  growTagOptions(properties, rows, table.columns);
  return {
    id,
    name: liveColumnStyle() === 'exact' ? table.name : humanizeName(table.name),
    icon: '🛢️',
    description: `Live ${table.name} table (edits sync through the BaaS outbox).`,
    properties,
    titlePropertyId,
    ...(table.read_only ? { readOnly: true, description: `Live ${table.name} view (read-only).` } : {}),
  };
}

/** Default table view, then either the preset's curated views or the
 *  synthesized board view (grouped by the first select property). */
export function buildLiveViews(database: DatabaseSchema): Record<string, ViewConfig> {
  const propertyIds = Object.keys(database.properties);
  const titleFirstProperties = [database.titlePropertyId, ...propertyIds
    .filter((propertyId) => propertyId !== database.titlePropertyId)];
  // The table follows engine order in exact mode; other views keep title-first
  // behavior and hidden columns remain absent from the property map.
  const tableVisibleProperties = liveColumnStyle() === 'exact'
    ? propertyIds
    : titleFirstProperties;
  const views: ViewConfig[] = [{
    id: `${database.id}#table`,
    databaseId: database.id,
    name: 'Table',
    type: 'table',
    filters: [],
    filterConjunction: 'and',
    sorts: [],
    visibleProperties: tableVisibleProperties,
    knownProperties: propertyIds,
    settings: { showRowNumbers: true, openPagesIn: 'side_peek', loadLimit: LIVE_TABLE_LOAD_LIMIT },
  }];
  const ref = parseLiveDatabaseId(database.id);
  const presetViews = ref ? buildLivePresetViews(database, ref) : [];
  const groupProperty = Object.values(database.properties)
    .find((property) => property.type === 'select');
  if (presetViews.length > 0) {
    views.push(...presetViews); // curated set replaces the synthesized board
  } else if (groupProperty) {
    views.push({
      id: `${database.id}#board`,
      databaseId: database.id,
      name: 'Board',
      type: 'board',
      filters: [],
      filterConjunction: 'and',
      sorts: [],
      grouping: { propertyId: groupProperty.id },
      visibleProperties: titleFirstProperties,
      knownProperties: propertyIds,
      settings: { openPagesIn: 'side_peek' },
    });
  }
  // A derived/detected place property (lat-lng pair or country centroid) makes
  // the table mappable — offer the Map view unless a preset already added one.
  const placeProps = Object.values(database.properties).filter((property) => property.type === 'place');
  if (placeProps.length > 0 && !views.some((view) => view.type === 'map')) {
    // Prefer the precise lat/lng-derived __place; else the first place column.
    const mapBy = (placeProps.find((property) => property.id === LIVE_PLACE_PROPERTY_ID) ?? placeProps[0]).id;
    views.push({
      id: `${database.id}#map`,
      databaseId: database.id,
      name: 'Map',
      type: 'map',
      filters: [],
      filterConjunction: 'and',
      sorts: [],
      visibleProperties: titleFirstProperties,
      knownProperties: propertyIds,
      settings: { openPagesIn: 'side_peek', mapBy },
    });
  }
  return Object.fromEntries(views.map((view) => [view.id, view]));
}

/** One engine row → one notion Page (id = live page id from the pk columns). */
export function buildLivePage(
  row: Record<string, unknown>,
  table: LiveTableSchema,
  database: DatabaseSchema,
  ref: LiveMountRef,
  fallbackKey = '0',
): Page {
  const pkColumns = table.primary_key;
  // Mongo wire alias: the data plane surfaces `_id` as `id` (normalize_doc),
  // while the schema's primary_key still says `_id` — fall back per column.
  let pk: string;
  if (pkColumns.length > 0) {
    pk = encodeLiveKey(pkColumns.map((column) => toDisplayString(
        row[column] ?? (column === '_id' ? row.id : undefined) ?? '',
      )));
  } else {
    const position = decodeLivePosition(fallbackKey) ?? Number(fallbackKey);
    // Caveat: after a sort/filter or an insert before the window, this position
    // names a different row. It is a display-only identity for this read window.
    pk = encodeLivePosition(Number.isSafeInteger(position) && position >= 0 ? position : 0);
  }
  const columnsByName = new Map(table.columns.map((column) => [column.name, column]));
  const properties: Record<string, unknown> = {};
  for (const property of Object.values(database.properties)) {
    properties[property.id] = property.id === LIVE_PLACE_PROPERTY_ID
      ? decodeLivePlaceValue(row, ref) // derived from the preset's lat/lng columns
      : decodeLiveValue(
          row[property.id] ?? (property.id === '_id' ? row.id : undefined),
          property,
          columnsByName.get(property.id),
          ref,
        );
  }
  const createdAt = rowTimestamp(row, ['created_at', 'createdAt', 'inserted_at']);
  const updatedAt = rowTimestamp(row, ['updated_at', 'updatedAt', 'created_at', 'createdAt']);
  return {
    id: formatLivePageId(ref, pk),
    databaseId: database.id,
    properties,
    content: [],
    createdAt,
    updatedAt,
    createdBy: LIVE_EDITOR,
    lastEditedBy: LIVE_EDITOR,
  };
}

/** Whole NotionState: the requested table (with rows) + referenced tables
 *  (schema-only) so relations resolve; views built per included database. */
export function buildLiveState(
  schema: LiveSchemaResponse,
  ref: LiveMountRef,
  rowsByTable: Record<string, Record<string, unknown>[]>,
  offset = 0,
): NotionState {
  const databases: Record<string, DatabaseSchema> = {};
  const pages: Record<string, Page> = {};
  const views: Record<string, ViewConfig> = {};
  const included = new Set<string>([ref.table, ...Object.keys(rowsByTable)]);
  const primary = schema.tables.find((table) => table.name === ref.table);
  for (const column of primary?.columns ?? []) {
    if (column.references) included.add(column.references.table);
  }
  for (const table of schema.tables) {
    if (!included.has(table.name)) continue;
    const tableRef: LiveMountRef = { dbId: ref.dbId, table: table.name };
    const database = buildLiveDatabase(table, tableRef, rowsByTable[table.name] ?? []);
    // The host checks every database for readOnly. Inert relation targets must not lock the mount.
    if (table === primary && !table.primary_key.length && !database.readOnly) {
      database.readOnly = true;
      database.description = NO_PRIMARY_KEY;
    }
    databases[database.id] = database;
    Object.assign(views, buildLiveViews(database));
    (rowsByTable[table.name] ?? []).forEach((row, index) => {
      const tableOffset = table === primary ? offset : 0;
      const page = buildLivePage(row, table, database, tableRef, String(tableOffset + index));
      pages[page.id] = page;
    });
  }
  return { databases, pages, views };
}
