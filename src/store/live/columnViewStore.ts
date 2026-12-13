/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   columnViewStore.ts                                 :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { ColumnMode, ColumnView } from './columnTool';
import { parseLiveDatabaseId } from './liveTypes';

export const RAW_COLUMN_VIEW: ColumnView = Object.freeze({ mode: 'raw', asText: new Set<string>() });

export interface ColumnViewStore {
  subscribe(listener: () => void): () => void;
  /** The same object until something that concerns this database changes. */
  get(databaseId: string): ColumnView;
  setMode(databaseId: string, mode: ColumnMode): void;
  setAsText(databaseId: string, propertyId: string, asText: boolean): void;
}

type ViewStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type State = { smart: Set<string>; asText: Map<string, ReadonlySet<string>> };
const key = 'osionos.liveColumnView.v1';

function storage(): Storage | null {
  try {
    return globalThis.window === undefined ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(id => typeof id === 'string' && id.length > 0);
}

function readAll(storage: ViewStorage | null): State {
  const empty: State = { smart: new Set(), asText: new Map() };
  try {
    const raw = storage?.getItem(key);
    const data: unknown = raw ? JSON.parse(raw) : null;
    if (!isRecord(data) || Object.keys(data).length !== 3 || data.v !== 1 ||
        !isIds(data.smart) || data.smart.some(id => id.includes(':')) || !isRecord(data.asText)) return empty;
    const asText = new Map<string, ReadonlySet<string>>();
    for (const [table, ids] of Object.entries(data.asText)) {
      if (!parseLiveDatabaseId(table) || !isIds(ids) || !ids.length) return empty;
      asText.set(table, new Set(ids));
    }
    return { smart: new Set(data.smart), asText };
  } catch {
    return empty;
  }
}

function persist(storage: ViewStorage | null, { smart, asText }: State): void {
  if (!storage) return;
  try {
    if (!smart.size && !asText.size) return storage.removeItem(key);
    const tables = Object.fromEntries([...asText].map(([table, ids]) => [table, [...ids]]));
    storage.setItem(key, JSON.stringify({ v: 1, smart: [...smart], asText: tables }));
  } catch {
    // Preferences still apply in memory when the browser blocks storage.
  }
}

function snapshotReader(read: () => State, snapshots: Map<string, ColumnView>) {
  return function get(id: string): ColumnView {
    const mount = parseLiveDatabaseId(id);
    if (!mount) return RAW_COLUMN_VIEW;
    const existing = snapshots.get(id);
    if (existing) return existing;
    const { smart, asText } = read();
    const view: ColumnView = Object.freeze({
      mode: smart.has(mount.dbId) ? 'smart' : 'raw',
      asText: asText.get(id) ?? RAW_COLUMN_VIEW.asText,
    });
    snapshots.set(id, view);
    return view;
  };
}

function updateTextColumns(state: State, id: string, propertyId: string, enabled: boolean) {
  const ids = new Set(state.asText.get(id));
  if (enabled) ids.add(propertyId);
  else ids.delete(propertyId);
  if (ids.size) state.asText.set(id, ids);
  else state.asText.delete(id);
}

export function createColumnViewStore(storage: ViewStorage | null): ColumnViewStore {
  let state: State | undefined;
  function read(): State {
    state ??= readAll(storage);
    return state;
  }
  const listeners = new Set<() => void>();
  // Caveat: cached snapshots assume immutable sets. Replace a table's set on every edit.
  const snapshots = new Map<string, ColumnView>();

  const get = snapshotReader(read, snapshots);
  function publish() {
    persist(storage, read());
    listeners.forEach(listener => listener());
  }

  function setMode(id: string, mode: ColumnMode) {
    const mount = parseLiveDatabaseId(id);
    if (!mount || get(id).mode === mode) return;
    const { smart } = read();
    if (mode === 'smart') smart.add(mount.dbId);
    else smart.delete(mount.dbId);
    for (const table of snapshots.keys()) {
      if (parseLiveDatabaseId(table)?.dbId === mount.dbId) snapshots.delete(table);
    }
    publish();
  }

  function setAsText(id: string, propertyId: string, enabled: boolean) {
    const view = get(id);
    if (view === RAW_COLUMN_VIEW || view.asText.has(propertyId) === enabled) return;
    updateTextColumns(read(), id, propertyId, enabled);
    snapshots.delete(id);
    publish();
  }

  return {
    get, setMode, setAsText,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export const columnViewStore: ColumnViewStore = createColumnViewStore(storage());
