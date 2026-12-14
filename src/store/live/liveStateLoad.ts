/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveStateLoad.ts                                   :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/10/30 05:40:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * The loadState pipeline for one live mount: resolve the table schema, page in
 * the rows, preload same-mount and cross-mount relation targets, then restore
 * the user's saved views and UI-only properties over the rebuilt defaults.
 * Extracted from LiveMountAdapter so the adapter keeps only the host-facing
 * shape; the adapter applies the instance side effects (reload-echo guards,
 * realtime baseline) to the result.
 */

import type { ChangeEvent, DatabaseSchema, NotionState, Page } from '../../component/types';
import { getLiveSchema, listLiveRows } from './liveMountClient';
import { TableNotFoundError, toTableNotFound } from './liveTableMissing';
import { LIVE_MAX_LIMIT } from './liveQueryTranslator';
import { getCrossMountCatalog } from './liveCrossMount';
import { inferLiveReferences, needsCrossMountCatalog } from './liveReferenceInfer';
import { pullLiveViews } from './liveViewSync';
import { loadLiveViews, saveLiveViews } from './liveViewStore';
import { revealNewColumns } from './liveViewColumns';
import { loadLiveProperties, mergeLiveProperties } from './livePropertyStore';
import {
  missingReferenceKeys,
  readRowsByKeys,
  rememberRead,
  scanRowsAfterFirstPage,
  settledWithin,
  type RememberedReads,
} from './liveReadPlanning';
import { announceCutPreload } from './livePreloadNotice';
import { buildLiveDatabase, buildLivePage, buildLiveState } from './liveStateBuilder';
import type { LiveMountRef, LiveSchemaResponse, LiveTableSchema } from './liveTypes';

/** Preload cap: enough for virtualization to show "thousands" without an
 *  unbounded scan. Each call is clamped to LIVE_MAX_LIMIT by the router, so we
 *  page up to this ceiling. Going past it is the incremental-fetch follow-up. */
const MAX_PRELOAD_ROWS = 2000;
/** The first page of each referenced (dimension) table, then the keys it missed in
 *  chunks of this size. Bounded by the rows on screen, so a big lookup table can't
 *  blow up the open. */
const RELATION_PRELOAD_ROWS = LIVE_MAX_LIMIT;
/** Every widget on a table wants the same labels; 60 s old is fine for a label. */
const TABLE_SCAN_TTL_MS = 60_000;
const LABEL_SCAN_BUDGET_MS = 500;
const tableScans: RememberedReads<Record<string, unknown>[]> = new Map();

/** What loadLiveMountState hands back; the adapter stores the guards/baseline. */
export interface LiveStateLoad {
  state: NotionState;
  baselineRows: Record<string, unknown>[];
  pkColumns: string[];
}

export async function loadLiveMountState(
  mountRef: LiveMountRef,
  databaseId: string,
  cutNotice: { announced: boolean },
  emit: (event: ChangeEvent) => void,
): Promise<LiveStateLoad> {
  const rawSchema = await getLiveSchema(mountRef.dbId);
  const rawTable = rawSchema.tables.find((candidate) => candidate.name === mountRef.table);
  const catalog = rawTable && needsCrossMountCatalog(rawSchema, rawTable) ? await getCrossMountCatalog() : [];
  const schema = inferLiveReferences(rawSchema, mountRef.dbId, catalog);
  const table = schema.tables.find((candidate) => candidate.name === mountRef.table);
  if (!table) {
    throw new TableNotFoundError(mountRef.table, mountRef.dbId);
  }
  const rows = await loadAllRows(mountRef, cutNotice).catch((error: unknown) => {
    throw toTableNotFound(error, mountRef.dbId, mountRef.table) ?? error;
  });
  const rowsByTable = await loadReferencedRows(mountRef, schema, table, { [mountRef.table]: rows }, emit);
  const state = buildLiveState(schema, mountRef, rowsByTable);
  // Cross-mount relation targets (referenced tables in OTHER mounts) load as
  // their own databases + pages so those relation cells resolve a title too.
  const crossMount = await loadCrossMountTargets(mountRef, table);
  Object.assign(state.databases, crossMount.databases);
  Object.assign(state.pages, crossMount.pages);
  await restoreLiveViewsAndProperties(state, databaseId);
  const pkColumns = table.primary_key;
  // Baseline only the FIRST page: the poll fallback refetches one page (not
  // the full preload — 4 HTTP calls + an MB-scale hash every 15s), so the
  // divergence comparison must cover the same scope on both sides.
  const baselineRows = rows.length > LIVE_MAX_LIMIT ? rows.slice(0, LIVE_MAX_LIMIT) : rows;
  return { state, baselineRows, pkColumns };
}

/** Restore the user's saved views + UI-only properties over the rebuilt defaults
 *  so added/edited views and user-added formulas survive a hard refresh. */
async function restoreLiveViewsAndProperties(state: NotionState, databaseId: string): Promise<void> {
  // Restore the user's saved views over the rebuilt defaults (added/edited
  // views persist across a hard refresh; engine data is untouched).
  const accountViews = await pullLiveViews(databaseId);
  if (accountViews) saveLiveViews(databaseId, accountViews);
  state.views = { ...state.views, ...(accountViews ?? loadLiveViews(databaseId)) };
  state.views = revealNewColumns(
    state.views, databaseId, Object.keys(state.databases[databaseId].properties),
  );
  // Restore the UI-only properties (formula, …) the DDL path refused, so a
  // user-added formula survives a relaunch; engine columns win any collision.
  const database = state.databases[databaseId];
  database.properties = mergeLiveProperties(loadLiveProperties(databaseId), database.properties);
}

/** Load up to RELATION_PRELOAD_ROWS rows of each SAME-mount table the primary
 *  table references, so relation cells resolve to a title instead of a bare
 *  key. Best-effort + bounded: a missing/large ref table just leaves some
 *  relations showing the key (no throw — display is never load-critical). */
async function loadReferencedRows(
  mountRef: LiveMountRef,
  schema: LiveSchemaResponse,
  primary: LiveTableSchema,
  base: Record<string, Record<string, unknown>[]>,
  emit: (event: ChangeEvent) => void,
): Promise<Record<string, Record<string, unknown>[]>> {
  const targets = new Set<string>();
  for (const column of primary.columns) {
    const ref = column.references?.table;
    if (ref && ref !== primary.name && !base[ref] && schema.tables.some((t) => t.name === ref)) {
      targets.add(ref);
    }
  }
  const out = { ...base };
  for (const name of targets) {
    try {
      const page = await listLiveRows(mountRef.dbId, name, { limit: RELATION_PRELOAD_ROWS });
      out[name] = [
        ...page.rows,
        ...await loadRowsMissingFromPage(mountRef, schema, primary, name, page.rows, base[primary.name] ?? [], emit),
      ];
    } catch {
      /* ref table unreadable → its relations show the key, not fatal */
    }
  }
  return out;
}

/** The referenced rows past the preloaded page, fetched by the keys on screen. A
 *  6,000-row `customers` table showed `1650` for most deals because only its first
 *  500 rows were known (#260). */
async function loadRowsMissingFromPage(
  mountRef: LiveMountRef,
  schema: LiveSchemaResponse,
  primary: LiveTableSchema,
  tableName: string,
  loaded: Record<string, unknown>[],
  primaryRows: Record<string, unknown>[],
  emit: (event: ChangeEvent) => void,
): Promise<Record<string, unknown>[]> {
  const key = schema.tables.find((table) => table.name === tableName)?.primary_key?.[0];
  if (!key) return [];
  const ids = missingReferenceKeys(primary, tableName, key, loaded, primaryRows);
  const { dbId } = mountRef;
  return readRowsByKeys(
    ids,
    key,
    RELATION_PRELOAD_ROWS,
    async (chunk) => (await listLiveRows(dbId, tableName, {
      filter: { [key]: { $in: chunk } }, limit: RELATION_PRELOAD_ROWS,
    })).rows,
    () => scanForLabels(mountRef, tableName, emit),
  );
}

/** The referenced table's rows, shared by every widget for TABLE_SCAN_TTL_MS. Labels
 *  never hold a table back: a scan past the budget carries on, and one reload then
 *  finds it held, so that reload makes no reads of its own. */
async function scanForLabels(
  mountRef: LiveMountRef,
  tableName: string,
  emit: (event: ChangeEvent) => void,
): Promise<Record<string, unknown>[]> {
  const { dbId } = mountRef;
  const scan = rememberRead(tableScans, `${dbId}:${tableName}`, TABLE_SCAN_TTL_MS, () =>
    scanRowsAfterFirstPage(RELATION_PRELOAD_ROWS, async (offset) =>
      (await listLiveRows(dbId, tableName, { limit: RELATION_PRELOAD_ROWS, offset })).rows));
  const rows = await settledWithin(scan, LABEL_SCAN_BUDGET_MS);
  if (rows) return rows;
  void scan.then(() => emit({ type: 'state-replaced' }), () => undefined);
  return [];
}

/** Load each CROSS-MOUNT relation target (a referenced table in another
 *  mount) as its own database + pages, so cross-mount relation cells resolve
 *  a title. Bounded + best-effort: an unauthorized/absent target mount is
 *  skipped (the relation then shows the key — the bridge access-scopes this). */
async function loadCrossMountTargets(
  mountRef: LiveMountRef,
  primary: LiveTableSchema,
): Promise<{ databases: Record<string, DatabaseSchema>; pages: Record<string, Page> }> {
  const out: { databases: Record<string, DatabaseSchema>; pages: Record<string, Page> } = {
    databases: {},
    pages: {},
  };
  const seen = new Set<string>();
  for (const column of primary.columns) {
    const ref = column.references;
    if (!ref?.dbId || ref.dbId === mountRef.dbId || seen.has(`${ref.dbId}:${ref.table}`)) continue;
    seen.add(`${ref.dbId}:${ref.table}`);
    try {
      const targetRef: LiveMountRef = { dbId: ref.dbId, table: ref.table };
      const schema = await getLiveSchema(ref.dbId);
      const table = schema.tables.find((candidate) => candidate.name === ref.table);
      if (!table) continue;
      const page = await listLiveRows(ref.dbId, ref.table, { limit: RELATION_PRELOAD_ROWS });
      const database = buildLiveDatabase(table, targetRef, page.rows);
      out.databases[database.id] = database;
      page.rows.forEach((row, index) => {
        const built = buildLivePage(row, table, database, targetRef, String(index));
        out.pages[built.id] = built;
      });
    } catch {
      /* target mount unreadable / unauthorized → relation shows the key */
    }
  }
  return out;
}

/** Page through the table up to MAX_PRELOAD_ROWS (each call clamped to
 *  LIVE_MAX_LIMIT). Bounds the in-memory set; the table view virtualizes, so
 *  a few thousand rows render at viewport cost. Used for both the initial
 *  load and the realtime baseline so the poll diff compares the same scope. */
async function loadAllRows(mountRef: LiveMountRef, cutNotice: { announced: boolean }): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  while (rows.length < MAX_PRELOAD_ROWS) {
    const page = await listLiveRows(mountRef.dbId, mountRef.table, { limit: LIVE_MAX_LIMIT, offset: rows.length });
    rows.push(...page.rows);
    if (page.rows.length < LIVE_MAX_LIMIT) break; // last page reached
  }
  // Once per adapter: a reload of the same cut table must not repeat the toast.
  if (!cutNotice.announced && await preloadWasCut(mountRef, rows.length)) {
    cutNotice.announced = true;
    void announceCutPreload(mountRef, rows.length);
  }
  return rows.length > MAX_PRELOAD_ROWS ? rows.slice(0, MAX_PRELOAD_ROWS) : rows;
}

/** A full last page at the cap is ambiguous (exactly 2,000 vs more), so one
 *  row past the cap decides it — never loaded into the state. A failed probe
 *  keeps the load successful: the notice is display, not load-critical. */
async function preloadWasCut(mountRef: LiveMountRef, loaded: number): Promise<boolean> {
  if (loaded < MAX_PRELOAD_ROWS) return false;
  const probe = await listLiveRows(mountRef.dbId, mountRef.table, { limit: 1, offset: loaded }).catch(() => null);
  return (probe?.rows.length ?? 0) > 0;
}
