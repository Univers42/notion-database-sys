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
import { PERMISSION_DENIED_CODE, permissionDeniedMessage } from './liveNotice';
import { isPermanentDenial } from './livePoll';
import { LIVE_MAX_LIMIT, translateLivePageQuery } from './liveQueryTranslator';
import { describeLiveMount } from './liveCrossMount';
import { fetchMountDescriptor, fetchMountProbe, type MountDescriptor, type MountProbe } from './liveMountDescriptor';
import { pushLiveViews } from './liveViewSync';
import { saveLiveViews } from './liveViewStore';
import { stampKnownColumns } from './liveViewColumns';
import { saveLiveProperties } from './livePropertyStore';
import type { LivePageRecord } from './liveReadPlanning';
import { liveWindowRegistry } from './liveWindowRegistry';
import { buildLiveDatabase, buildLivePage } from './liveStateBuilder';
import { decodeLivePosition } from './liveRowIdentity';
import { formatLivePageId, parseLiveDatabaseId, parseLivePageId } from './liveTypes';
import type { LiveMountRef } from './liveTypes';
import { loadLiveMountState } from './liveStateLoad';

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
  /** Whether the cut-preload toast already fired for this adapter (once per mount). */
  private readonly cutNotice = { announced: false };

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
      const denied = permissionDeniedMessage(error);
      if (denied) throw new AdapterError(denied, 403, this.databaseId, PERMISSION_DENIED_CODE);
      throw error;
    }
  }

  private async loadStateInner(): Promise<NotionState> {
    const { state, baselineRows, pkColumns } = await loadLiveMountState(
      this.ref, this.databaseId, this.cutNotice, (event) => this.emit(event),
    );
    this.lastLoadedViews = state.views;
    this.lastLoadedProperties = state.databases[this.databaseId].properties;
    // diffLiveState already scopes writes to this.databaseId, so referenced/
    // cross-mount pages are inert — pass the EXACT pages object so the reload-
    // echo guard (next.pages === lastLoadedPages, reference equality) still fires.
    this.writes.noteLoadedPages(state.pages);
    this.baseline = { rows: baselineRows, pkColumns };
    this.realtime?.noteBaseline(baselineRows, pkColumns); // poll diff vs what the host shows
    return state;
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
