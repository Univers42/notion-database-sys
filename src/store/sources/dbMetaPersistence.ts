/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   dbMetaPersistence.ts                               :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/10 12:00:00 by dlesieur          #+#    #+#             */
/*                                                +#+#+#+#+#+   ++#+          */
/* ************************************************************************** */

/**
 * Database-container metadata (linked data sources, lock flag) with an
 * honest persistence story: known/workspace hosts persist DatabaseSchema
 * changes through their adapters already, but live mounts rebuild their
 * schema from the server on every load — so meta is ALSO written through to
 * localStorage (`nds:dbmeta:<databaseId>`) and re-applied when any host
 * loads state (object_database.loadAdapterState).
 */

import type { DatabaseSchema, NotionState } from '../../component/types';
import type { DataSourceRef } from '@notion-db/contract-types';
import { areLocksManagedByHost, isDatabaseLocked } from '../../lib/lockGuards';

const STORAGE_PREFIX = 'nds:dbmeta:';

export interface DbMeta {
  dataSources?: DataSourceRef[];
  locked?: boolean;
}

const SOURCE_KINDS: ReadonlySet<string> = new Set<DataSourceRef['kind']>(['live', 'known', 'workspace']);

function sourceRef(value: unknown): DataSourceRef | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, name, kind, addedAt } = value as Record<string, unknown>;
  if (typeof id !== 'string' || typeof name !== 'string' || typeof kind !== 'string' || !SOURCE_KINDS.has(kind)) return null;
  const ref: DataSourceRef = { id, name, kind: kind as DataSourceRef['kind'] };
  if (typeof addedAt === 'string') ref.addedAt = addedAt;
  return ref;
}

/**
 * The entry is whatever sits in this browser's storage, not what saveDbMeta wrote. Only the
 * two keys this file owns are read, each by its shape: anything else in it (a readOnly flag,
 * automation rules, a button property) would be laid over the database by applyStoredDbMeta
 * and is dropped here.
 */
function storedMeta(value: unknown): DbMeta | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { dataSources, locked } = value as Record<string, unknown>;
  const meta: DbMeta = {};
  if (Array.isArray(dataSources)) meta.dataSources = dataSources.flatMap((entry) => { const ref = sourceRef(entry); return ref ? [ref] : []; });
  if (typeof locked === 'boolean') meta.locked = locked;
  return meta;
}

export function loadDbMeta(databaseId: string): DbMeta | null {
  if (globalThis.window === undefined) return null;
  try {
    const raw = globalThis.localStorage.getItem(STORAGE_PREFIX + databaseId);
    return raw ? storedMeta(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** Write-through (empty meta removes the key — no tombstones). */
export function saveDbMeta(databaseId: string, meta: DbMeta): void {
  if (globalThis.window === undefined) return;
  try {
    const empty = !meta.locked && !(meta.dataSources && meta.dataSources.length > 0);
    if (empty) globalThis.localStorage.removeItem(STORAGE_PREFIX + databaseId);
    else globalThis.localStorage.setItem(STORAGE_PREFIX + databaseId, JSON.stringify(meta));
  } catch {
    // quota/unavailable — adapter persistence still covers known hosts
  }
}

/** The meta a viewer may set: not the lock of a database whose host manages it,
 *  and not the sources of a locked database (that is a schema edit). */
function viewerMeta(database: DatabaseSchema, meta: DbMeta): DbMeta {
  const allowed = { ...meta };
  if (areLocksManagedByHost(database)) delete allowed.locked;
  if (isDatabaseLocked(database)) delete allowed.dataSources;
  return allowed;
}

/** Stored meta merged over freshly loaded databases (same ref when no-op). */
export function applyStoredDbMeta(state: NotionState): NotionState {
  let databases: Record<string, DatabaseSchema> | null = null;
  for (const [databaseId, database] of Object.entries(state.databases)) {
    const meta = loadDbMeta(databaseId);
    if (!meta) continue;
    databases = databases ?? { ...state.databases };
    databases[databaseId] = { ...database, ...viewerMeta(database, meta) };
  }
  return databases ? { ...state, databases } : state;
}

/** Duck-typed store handle (same shape bindViewSource uses). */
interface DbMetaStore {
  getState(): { databases: Record<string, DatabaseSchema> };
  setState(partial: { databases: Record<string, DatabaseSchema> }): void;
}

/** Single mutation point for container meta: store update + write-through. */
export function updateDatabaseMeta(store: DbMetaStore, databaseId: string, meta: DbMeta): void {
  const { databases } = store.getState();
  const database = databases[databaseId];
  if (!database) return;
  const next = { ...database, ...viewerMeta(database, meta) };
  store.setState({ databases: { ...databases, [databaseId]: next } });
  saveDbMeta(databaseId, { dataSources: next.dataSources, locked: next.locked });
}
