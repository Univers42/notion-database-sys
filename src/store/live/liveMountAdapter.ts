/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveMountAdapter.ts                                :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/10/30 05:40:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * ObjectDatabaseAdapter for ONE live mount table (`baas:<dbId>:<table>`).
 * Reads: `loadState()` = one schema call + the first page of rows (limit
 * 200); referenced tables arrive schema-only so relation cells resolve
 * lazily via `getPage` (op=get). Writes: the host persists EXCLUSIVELY
 * through the duck-typed `persistState(next, prev)` hook (state diff →
 * outbox → publisher; see liveAdapterWrites) — an ARROW property because
 * the host extracts it detached (`this` must stay lexically bound).
 * `subscribe()` fans out the write pipeline's corrective events AND —
 * refcounted on the first/last subscriber — realtime deliveries (WS with
 * poll fallback; see liveRealtime). Direct CRUD methods are NOT on the
 * host's path and stay 501 so misuse fails visibly.
 */

import { AdapterError } from '../../component/types';
import type {
  ChangeEvent,
  DatabaseSchema,
  NotionState,
  ObjectDatabaseAdapter,
  Page,
  PageQuery,
  PropertyType,
  SchemaProperty,
} from '../../component/types';
import { bustLiveSchemaCache, getLiveSchema, listLiveRows } from './liveMountClient';
import { livePkFilter } from './liveWriteClient';
import { LiveAdapterWrites } from './liveAdapterWrites';
import type { LiveQueueStorage } from './liveWriteQueue';
import { subscribeLiveMode } from './subscribeLiveMode';
import { LiveRealtime } from './liveRealtime';
import { isPermanentDenial } from './livePoll';
import { TableNotFoundError, toTableNotFound } from './liveTableMissing';
import { LIVE_MAX_LIMIT, translateLivePageQuery } from './liveQueryTranslator';
import { describeLiveMount, getCrossMountCatalog } from './liveCrossMount';
import { fetchMountDescriptor, fetchMountProbe, type MountDescriptor, type MountProbe } from './liveMountDescriptor';
import { inferLiveReferences, needsCrossMountCatalog } from './liveReferenceInfer';
import { pullLiveViews, pushLiveViews } from './liveViewSync';
import { loadLiveViews, saveLiveViews } from './liveViewStore';
import { revealNewColumns, stampKnownColumns } from './liveViewColumns';
import { loadLiveProperties, mergeLiveProperties, saveLiveProperties } from './livePropertyStore';
import {
  missingReferenceKeys,
  readRowsByKeys,
  rememberRead,
  scanRowsAfterFirstPage,
  settledWithin,
  type LivePageRecord,
  type RememberedReads,
} from './liveReadPlanning';
import { announceCutPreload } from './livePreloadNotice';
import { liveWindowRegistry } from './liveWindowRegistry';
import { buildLiveDatabase, buildLivePage, buildLiveState } from './liveStateBuilder';
import { decodeLivePosition } from './liveRowIdentity';
import { formatLivePageId, parseLiveDatabaseId, parseLivePageId } from './liveTypes';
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
const NOT_ON_HOST_PATH =
  'Live databases persist through persistState (the host state diff) — direct CRUD calls are not wired.';

export class LiveMountAdapter implements ObjectDatabaseAdapter {
  readonly databaseId: string;

  private readonly ref: LiveMountRef;

  private unsubscribeMode: (() => void) | undefined;
  private readonly subscribers = new Set<(event: ChangeEvent) => void>();

  private readonly writes: LiveAdapterWrites;

  private realtime: LiveRealtime | null = null;
  private baseline: { rows: Record<string, unknown>[]; pkColumns: string[] } | null = null;
  /** The views object returned by the last loadState (reload-echo guard so the
   *  freshly-loaded view set isn't re-saved as if the user changed it). */
  private lastLoadedViews: NotionState['views'] | null = null;
  /** The property map returned by the last loadState (same reload-echo guard
   *  as lastLoadedViews, for the locally saved UI-only properties). */
  private lastLoadedProperties: DatabaseSchema['properties'] | null = null;
  /** Set once a 403/401 proves this user can't access the database — every
   *  later load fails fast and realtime never starts (no retry storm). */
  private forbidden: AdapterError | null = null;

  /** `storage` is where the outbox lives; absent, the queue uses globalThis.localStorage. */
  constructor(databaseId: string, storage?: LiveQueueStorage) {
    const ref = parseLiveDatabaseId(databaseId);
    if (!ref) {
      throw new AdapterError(`Not a live database id: ${databaseId}`, 400, databaseId, 'BAD_LIVE_ID');
    }
    this.databaseId = databaseId;
    this.ref = ref;
    this.writes = new LiveAdapterWrites(databaseId, {
      getSchema: () => getLiveSchema(ref.dbId),
      onSchemaChanged: () => bustLiveSchemaCache(ref.dbId),
      emit: (event) => this.emit(event),
      storage,
    });
  }

  /** Schema (cached) + first page of rows for this table; relation targets
   *  included schema-only. A 403/401 (no workspace access) is remembered so the
   *  tab fails fast and never starts realtime, instead of hammering the bridge. */
  async loadState(): Promise<NotionState> {
    if (this.forbidden) throw this.forbidden;
    try {
      return await this.loadStateInner();
    } catch (error) {
      if (isPermanentDenial(error)) {
        this.forbidden = error instanceof AdapterError
          ? error
          : new AdapterError('You do not have access to this database.', 403, this.databaseId, 'FORBIDDEN');
        this.realtime?.stop();
      }
      throw error;
    }
  }

  private async loadStateInner(): Promise<NotionState> {
    const rawSchema = await getLiveSchema(this.ref.dbId);
    const rawTable = rawSchema.tables.find((candidate) => candidate.name === this.ref.table);
    const catalog = rawTable && needsCrossMountCatalog(rawSchema, rawTable) ? await getCrossMountCatalog() : [];
    const schema = inferLiveReferences(rawSchema, this.ref.dbId, catalog);
    const table = schema.tables.find((candidate) => candidate.name === this.ref.table);
    if (!table) {
      throw new TableNotFoundError(this.ref.table, this.ref.dbId);
    }
    const rows = await this.loadAllRows().catch((error: unknown) => {
      throw toTableNotFound(error, this.ref.dbId, this.ref.table) ?? error;
    });
    const rowsByTable = await this.loadReferencedRows(schema, table, { [this.ref.table]: rows });
    const state = buildLiveState(schema, this.ref, rowsByTable);
    // Cross-mount relation targets (referenced tables in OTHER mounts) load as
    // their own databases + pages so those relation cells resolve a title too.
    const crossMount = await this.loadCrossMountTargets(table);
    Object.assign(state.databases, crossMount.databases);
    Object.assign(state.pages, crossMount.pages);
    // Restore the user's saved views over the rebuilt defaults (added/edited
    // views persist across a hard refresh; engine data is untouched).
    const accountViews = await pullLiveViews(this.databaseId);
    if (accountViews) saveLiveViews(this.databaseId, accountViews);
    state.views = { ...state.views, ...(accountViews ?? loadLiveViews(this.databaseId)) };
    state.views = revealNewColumns(
      state.views, this.databaseId, Object.keys(state.databases[this.databaseId].properties),
    );
    this.lastLoadedViews = state.views;
    // Restore the UI-only properties (formula, …) the DDL path refused, so a
    // user-added formula survives a relaunch; engine columns win any collision.
    const database = state.databases[this.databaseId];
    database.properties = mergeLiveProperties(loadLiveProperties(this.databaseId), database.properties);
    this.lastLoadedProperties = database.properties;
    // diffLiveState already scopes writes to this.databaseId, so referenced/
    // cross-mount pages are inert — pass the EXACT pages object so the reload-
    // echo guard (next.pages === lastLoadedPages, reference equality) still fires.
    this.writes.noteLoadedPages(state.pages);
    const pkColumns = table.primary_key;
    // Baseline only the FIRST page: the poll fallback refetches one page (not
    // the full preload — 4 HTTP calls + an MB-scale hash every 15s), so the
    // divergence comparison must cover the same scope on both sides.
    const baselineRows = rows.length > LIVE_MAX_LIMIT ? rows.slice(0, LIVE_MAX_LIMIT) : rows;
    this.baseline = { rows: baselineRows, pkColumns };
    this.realtime?.noteBaseline(baselineRows, pkColumns); // poll diff vs what the host shows
    return state;
  }

  /** Load up to RELATION_PRELOAD_ROWS rows of each SAME-mount table the primary
   *  table references, so relation cells resolve to a title instead of a bare
   *  key. Best-effort + bounded: a missing/large ref table just leaves some
   *  relations showing the key (no throw — display is never load-critical). */
  private async loadReferencedRows(
    schema: LiveSchemaResponse,
    primary: LiveTableSchema,
    base: Record<string, Record<string, unknown>[]>,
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
        const page = await listLiveRows(this.ref.dbId, name, { limit: RELATION_PRELOAD_ROWS });
        out[name] = [
          ...page.rows,
          ...await this.loadRowsMissingFromPage(schema, primary, name, page.rows, base[primary.name] ?? []),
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
  private async loadRowsMissingFromPage(
    schema: LiveSchemaResponse,
    primary: LiveTableSchema,
    tableName: string,
    loaded: Record<string, unknown>[],
    primaryRows: Record<string, unknown>[],
  ): Promise<Record<string, unknown>[]> {
    const key = schema.tables.find((table) => table.name === tableName)?.primary_key?.[0];
    if (!key) return [];
    const ids = missingReferenceKeys(primary, tableName, key, loaded, primaryRows);
    const { dbId } = this.ref;
    return readRowsByKeys(
      ids,
      key,
      RELATION_PRELOAD_ROWS,
      async (chunk) => (await listLiveRows(dbId, tableName, {
        filter: { [key]: { $in: chunk } }, limit: RELATION_PRELOAD_ROWS,
      })).rows,
      () => this.scanForLabels(tableName),
    );
  }

  /** The referenced table's rows, shared by every widget for TABLE_SCAN_TTL_MS. Labels
   *  never hold a table back: a scan past the budget carries on, and one reload then
   *  finds it held, so that reload makes no reads of its own. */
  private async scanForLabels(tableName: string): Promise<Record<string, unknown>[]> {
    const { dbId } = this.ref;
    const scan = rememberRead(tableScans, `${dbId}:${tableName}`, TABLE_SCAN_TTL_MS, () =>
      scanRowsAfterFirstPage(RELATION_PRELOAD_ROWS, async (offset) =>
        (await listLiveRows(dbId, tableName, { limit: RELATION_PRELOAD_ROWS, offset })).rows));
    const rows = await settledWithin(scan, LABEL_SCAN_BUDGET_MS);
    if (rows) return rows;
    void scan.then(() => this.emit({ type: 'state-replaced' }), () => undefined);
    return [];
  }

  /** Load each CROSS-MOUNT relation target (a referenced table in another
   *  mount) as its own database + pages, so cross-mount relation cells resolve
   *  a title. Bounded + best-effort: an unauthorized/absent target mount is
   *  skipped (the relation then shows the key — the bridge access-scopes this). */
  private async loadCrossMountTargets(
    primary: LiveTableSchema,
  ): Promise<{ databases: Record<string, DatabaseSchema>; pages: Record<string, Page> }> {
    const out: { databases: Record<string, DatabaseSchema>; pages: Record<string, Page> } = {
      databases: {},
      pages: {},
    };
    const seen = new Set<string>();
    for (const column of primary.columns) {
      const ref = column.references;
      if (!ref?.dbId || ref.dbId === this.ref.dbId || seen.has(`${ref.dbId}:${ref.table}`)) continue;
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
  private async loadAllRows(): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = [];
    while (rows.length < MAX_PRELOAD_ROWS) {
      const page = await listLiveRows(this.ref.dbId, this.ref.table, { limit: LIVE_MAX_LIMIT, offset: rows.length });
      rows.push(...page.rows);
      if (page.rows.length < LIVE_MAX_LIMIT) break; // last page reached
    }
    // Once per adapter: a reload of the same cut table must not repeat the toast.
    if (!this.cutAnnounced && await this.preloadWasCut(rows.length)) {
      this.cutAnnounced = true;
      void announceCutPreload(this.ref, rows.length);
    }
    return rows.length > MAX_PRELOAD_ROWS ? rows.slice(0, MAX_PRELOAD_ROWS) : rows;
  }

  private cutAnnounced = false;

  /** A full last page at the cap is ambiguous (exactly 2,000 vs more), so one
   *  row past the cap decides it — never loaded into the state. A failed probe
   *  keeps the load successful: the notice is display, not load-critical. */
  private async preloadWasCut(loaded: number): Promise<boolean> {
    if (loaded < MAX_PRELOAD_ROWS) return false;
    const probe = await listLiveRows(this.ref.dbId, this.ref.table, { limit: 1, offset: loaded }).catch(() => null);
    return (probe?.rows.length ?? 0) > 0;
  }

  /** op=list with the translated server-side filter/sort/limit. */
  async findPages(query: PageQuery): Promise<Page[]> {
    const target = (query.databaseId ? parseLiveDatabaseId(query.databaseId) : null) ?? this.ref;
    const schema = await getLiveSchema(target.dbId);
    const table = schema.tables.find((candidate) => candidate.name === target.table);
    if (!table) return [];
    const { params } = translateLivePageQuery(query, schema.engine, table.primary_key);
    const result = await listLiveRows(target.dbId, target.table, params);
    const database = buildLiveDatabase(table, target, result.rows);
    const offset = params.offset ?? 0;
    return result.rows.map((row, index) =>
      buildLivePage(row, table, database, target, String(offset + index)));
  }

  /** op=get by primary key (lazy relation-name resolution). */
  async getPage(id: string): Promise<Page | null> {
    return (await readLivePageRecord(id))?.page ?? null;
  }

  // The host persists in-view edits via persistState; these direct CRUD
  // methods are off that path and fail visibly instead of double-writing.
  async insertPage(databaseId: string, _page: Omit<Page, 'id'>): Promise<Page> {
    throw this.notWired(`${databaseId}/insertPage`);
  }

  async patchPage(id: string, _changes: Partial<Page['properties']>): Promise<Page> {
    throw this.notWired(`${id}/patchPage`);
  }

  async deletePage(id: string): Promise<void> {
    throw this.notWired(`${id}/deletePage`);
  }

  async addProperty(databaseId: string, _prop: SchemaProperty): Promise<void> {
    throw this.notWired(`${databaseId}/addProperty`);
  }

  async removeProperty(databaseId: string, propertyId: string): Promise<void> {
    throw this.notWired(`${databaseId}/removeProperty/${propertyId}`);
  }

  async changePropertyType(databaseId: string, propertyId: string, _newType: PropertyType): Promise<void> {
    throw this.notWired(`${databaseId}/changePropertyType/${propertyId}`);
  }

  // Arrow property, not a method: the ObjectDatabase host EXTRACTS this
  // function and calls it detached (useAdapterStatePersistence), so `this`
  // must be lexically bound — a method would crash with undefined `this`.
  persistState = (next: NotionState, previous?: NotionState): void => {
    this.writes.persist(next, previous);
    this.persistViews(next);
    this.persistProperties(next);
  };

  /** Engine and mount name for the loading/error panes (duck-typed, like persistState). */
  describeSource = (): Promise<string | null> => describeLiveMount(this.ref.dbId);

  /** Where the mount's data lives, for the toolbar's source pill (duck-typed). */
  describeLocation = (): Promise<MountDescriptor | null> => fetchMountDescriptor(this.ref.dbId);

  /** Server version and the TLS the pool connected with, when the platform enables the probe. */
  probeConnection = (): Promise<MountProbe | null> => fetchMountProbe(this.ref.dbId);

  /** Save THIS database's views (added/edited/deleted) to localStorage when
   *  they changed — skipping the reload echo (same object ref the load set).
   *  Views are UI config; this never touches the engine. */
  private persistViews(next: NotionState): void {
    if (next.views === this.lastLoadedViews) return;
    const mine = Object.fromEntries(
      Object.entries(next.views).filter(([, view]) => view.databaseId === this.databaseId),
    );
    const stamped = stampKnownColumns(mine, this.databaseId, Object.keys(next.databases[this.databaseId]?.properties ?? {}));
    saveLiveViews(this.databaseId, stamped);
    pushLiveViews(this.databaseId, stamped);
  }

  /** Rewrite THIS database's saved UI-only properties from the current map so
   *  a deleted formula stays deleted — skipping the reload echo (same object
   *  ref the load set). Local only: views sync, properties do not yet. */
  private persistProperties(next: NotionState): void {
    const properties = next.databases[this.databaseId]?.properties;
    if (!properties || properties === this.lastLoadedProperties) return;
    saveLiveProperties(this.databaseId, properties);
  }

  /** Corrective events (write pipeline) + realtime deliveries. The realtime
   *  orchestrator runs while ≥1 subscriber exists: first subscriber starts
   *  it, the host's unmount-time unsubscribe stops it (socket closed). */
  subscribe(callback: (event: ChangeEvent) => void): () => void {
    this.subscribers.add(callback);
    this.unsubscribeMode ??= subscribeLiveMode(this.databaseId, () => this.emit({ type: 'state-replaced' }));
    if (this.subscribers.size === 1) this.startRealtime();
    return liveWindowRegistry.track(this.databaseId, this.ref, () => {
      if (this.subscribers.delete(callback) && this.subscribers.size === 0) {
        this.unsubscribeMode?.();
        this.unsubscribeMode = undefined;
        this.realtime?.stop();
        this.realtime = null;
      }
    });
  }

  private startRealtime(): void {
    if (this.forbidden) return; // no access — never poll/subscribe a denied database
    this.realtime = new LiveRealtime({
      databaseId: this.databaseId,
      getPage: (pk) => this.getPage(formatLivePageId(this.ref, pk)),
      // ONE page, not loadAllRows: the 15s poll only compares against the
      // first-page baseline, so refetching the whole preload (4 calls, up to
      // 2000 rows) bought nothing — see the baseline note in loadStateInner.
      fetchFirstPage: async () =>
        (await listLiveRows(this.ref.dbId, this.ref.table, { limit: LIVE_MAX_LIMIT })).rows,
      pendingWrites: () => this.writes.pendingWrites(),
      emit: (event) => this.writes.emitFromServer(event), // arms the persist echo guards
      onSchemaChanged: () => bustLiveSchemaCache(this.ref.dbId),
    });
    if (this.baseline) this.realtime.noteBaseline(this.baseline.rows, this.baseline.pkColumns);
    this.realtime.start();
  }

  private emit(event: ChangeEvent): void {
    queueMicrotask(() => {
      for (const callback of this.subscribers) callback(event);
    });
  }

  private notWired(path: string): AdapterError {
    return new AdapterError(NOT_ON_HOST_PATH, 501, path, 'NOT_ON_HOST_PATH');
  }
}

/** Fetch one live row and its table schema by `baas:<dbId>:<table>:<pk>` (one keyed read, no scan). */
export async function readLivePageRecord(id: string): Promise<LivePageRecord | null> {
  const pageRef = parseLivePageId(id);
  if (!pageRef) return null;
  const schema = await getLiveSchema(pageRef.dbId);
  const table = schema.tables.find((candidate) => candidate.name === pageRef.table);
  if (!table) return null;
  if (!table.primary_key.length) {
    const position = decodeLivePosition(pageRef.pk);
    if (position === null) return null;
    const result = await listLiveRows(
      pageRef.dbId,
      pageRef.table,
      { limit: 1, offset: position },
      'get',
    );
    const row = result.rows[0];
    if (!row) return null;
    const database = buildLiveDatabase(table, pageRef, [row]);
    return { page: buildLivePage(row, table, database, pageRef, String(position)), database };
  }
  const result = await listLiveRows(
    pageRef.dbId,
    pageRef.table,
    { filter: livePkFilter(table, pageRef.pk), limit: 1 },
    'get',
  );
  const row = result.rows[0];
  if (!row) return null;
  const database = buildLiveDatabase(table, pageRef, [row]);
  return { page: buildLivePage(row, table, database, pageRef), database };
}
