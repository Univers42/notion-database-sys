/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveRecordRelations.ts                             :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 01:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 01:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { DatabaseSchema, Page } from '../../component/types';
import type { LivePageRecord } from './liveReadPlanning';
import { buildLiveDatabase, buildLivePage } from './liveStateBuilder';
import { livePkFilter } from './liveWriteClient';
import { LIVE_MAX_LIMIT } from './liveQueryTranslator';
import { formatLiveDatabaseId, parseLivePageId, type LiveListParams, type LiveMountRef, type LiveSchemaResponse } from './liveTypes';

interface RelationReader {
  schema: (dbId: string) => Promise<LiveSchemaResponse>;
  rows: (dbId: string, table: string, params: LiveListParams) => Promise<{ rows: Record<string, unknown>[] }>;
}

export function recordRelationIds(page: Page, database: DatabaseSchema): string[] {
  const targets = new Set<string>();
  for (const prop of Object.values(database.properties)) {
    const ids: unknown = page.properties[prop.id];
    if (prop.type !== 'relation' || !Array.isArray(ids)) continue;
    for (const id of ids) {
      if (typeof id === 'string') targets.add(id);
    }
  }
  return [...targets];
}

function missingTargets(ids: readonly string[], pages: Readonly<Record<string, Page>>) {
  const groups = new Map<string, { mount: LiveMountRef; keys: string[] }>();
  for (const id of ids) {
    if (pages[id]) continue;
    const ref = parseLivePageId(id);
    if (!ref) continue;
    const key = formatLiveDatabaseId(ref);
    const group = groups.get(key) ?? { mount: ref, keys: [] as string[] };
    group.keys.push(ref.pk);
    groups.set(key, group);
  }
  return groups.values();
}

/** The grid preloads only its own neighbours. Follow one more hop on demand,
 * without adding off-window rows to the grid or scanning for missing labels.
 * Caveat: a target table whose schema or row read fails, or whose key spans several
 * columns, is skipped without a message — its chips fall back to the bare key. */
export async function readRecordRelations(
  ids: readonly string[],
  pages: Readonly<Record<string, Page>>,
  reader: RelationReader,
): Promise<Record<string, LivePageRecord>> {
  const groups = missingTargets(ids, pages);
  const related: Record<string, LivePageRecord> = {};
  await Promise.allSettled(Array.from(groups, async ({ mount, keys }) => {
    const { dbId, table } = mount;
    const schema = await reader.schema(dbId);
    const source = schema.tables.find(candidate => candidate.name === table);
    if (!source || source.primary_key.length !== 1) return;
    const key = source.primary_key[0];
    const values = Array.from(keys, pk => livePkFilter(source, pk)[key]);
    for (let start = 0; start < values.length; start += LIVE_MAX_LIMIT) {
      const chunk = values.slice(start, start + LIVE_MAX_LIMIT);
      const { rows } = await reader.rows(dbId, table, { filter: { [key]: { $in: chunk } }, limit: chunk.length });
      const database = buildLiveDatabase(source, { dbId, table }, rows);
      for (const row of rows) {
        const page = buildLivePage(row, source, database, { dbId, table });
        related[page.id] = { page, database };
      }
    }
  }));
  return related;
}
