/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   livePropertyStore.ts                               :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * localStorage persistence for the UI-ONLY properties (formula, …) a user
 * adds to a LIVE mount table. The DDL path refuses them (no honest engine
 * column shape), so buildLiveState can never rebuild them and they vanished
 * on relaunch while the saved views came back. Same storage family as
 * liveViewStore: one shared key, a `databaseId → properties` map, rewritten
 * from the current property map on every persist so a delete stays deleted.
 * Local only: views sync to the account (liveViewSync), properties do not yet.
 */

import type { SchemaProperty } from '../../component/types';
import { schemaPropertyToDdlColumn } from './liveDdlMapper';

export const LIVE_PROPERTY_STATE_KEY = 'osionos.livePropertyState.v1';

type StoredProperties = Record<string, Record<string, SchemaProperty>>;

function storage(): Storage | null {
  try {
    return globalThis.window === undefined ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

/** The envelope must be OURS (v: 1 + databases map); corrupt or foreign JSON
 *  under the key reads as empty, never throws. */
function readAll(): StoredProperties {
  try {
    const raw = storage()?.getItem(LIVE_PROPERTY_STATE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return {};
    const { v, databases } = parsed as { v?: unknown; databases?: unknown };
    return v === 1 && databases && typeof databases === 'object'
      ? (databases as StoredProperties)
      : {};
  } catch {
    return {};
  }
}

/** Exactly the properties the DDL path refuses: a UI-added id with no engine
 *  column shape — the same discriminator as ddlAddColumnRequest, not a second
 *  type list.
 *  Caveat: the refusal also covers prop- relations and option-less selects, so
 *  those are stored here too; if the DDL path ever learns to create such a
 *  column, the restored local copy duplicates it until the user deletes it. */
function isUiOnlyProperty(property: SchemaProperty): boolean {
  return property.id.startsWith('prop-')
    && schemaPropertyToDdlColumn(property, property.id).column === undefined;
}

function isSchemaPropertyLike(value: unknown): value is SchemaProperty {
  if (!value || typeof value !== 'object') return false;
  const { id, name, type } = value as Record<string, unknown>;
  return typeof id === 'string' && typeof name === 'string' && typeof type === 'string';
}

/** Persisted UI-only properties for one live database (empty when none). */
export function loadLiveProperties(databaseId: string): Record<string, SchemaProperty> {
  const stored = readAll()[databaseId];
  if (!stored || typeof stored !== 'object') return {};
  return Object.fromEntries(
    Object.entries(stored).filter(([, property]) => isSchemaPropertyLike(property)),
  );
}

/** Replace the stored properties for one live database, filtered to the
 *  UI-only ones. An empty result clears the entry so a deleted formula (or a
 *  fully reset table) never comes back. */
export function saveLiveProperties(databaseId: string, properties: Record<string, SchemaProperty>): void {
  const target = storage();
  if (!target) return;
  const mine = Object.fromEntries(
    Object.entries(properties).filter(([, property]) => isUiOnlyProperty(property)),
  );
  const all = readAll();
  if (Object.keys(mine).length === 0) {
    delete all[databaseId];
  } else {
    all[databaseId] = mine;
  }
  try {
    target.setItem(LIVE_PROPERTY_STATE_KEY, JSON.stringify({ v: 1, databases: all }));
  } catch {
    // quota / private mode — properties just won't persist this session.
  }
}

/** Saved UI-only properties under the rebuilt engine map: engine columns keep
 *  their order and win any id collision; saved-only ids follow them. */
export function mergeLiveProperties(
  saved: Record<string, SchemaProperty>,
  rebuilt: Record<string, SchemaProperty>,
): Record<string, SchemaProperty> {
  const merged = { ...rebuilt };
  for (const [id, property] of Object.entries(saved)) {
    if (!(id in merged)) merged[id] = property;
  }
  return merged;
}
