/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveQueryTranslator.ts                             :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * PageQuery (the adapter contract's DocFilter) → the engine's filter wire
 * grammar. The wire FORKS by engine (verified against the live data plane):
 * - postgresql/mysql parse the shared Filter grammar (filter.rs): `{col:
 *   {"$op": v}}` with $eq $ne $lt $lte $gt $gte $like $ilike $in $between
 *   $null; `{"$and"|"$or": [..]}` / top-level `{"$not": f}`.
 * - mongodb passes NATIVE filters through a default-deny operator allowlist:
 *   $ilike/$null are 400s and a top-level $not is invalid — contains must be
 *   `$regex` (+`$options:"i"`, regex-escaped), exists `$exists`, nin the
 *   native `$nin`. The shared ops ($eq $ne $gt $gte $lt $lte $in $and $or)
 *   mean the same thing on both sides.
 * Mapping: eq→$eq, neq→$ne, in→$in, gt/gte/lt/lte→same; nin→$not($in) (sql) /
 * $nin (mongo); contains→$ilike '%v%' (sql) / $regex i (mongo); exists→
 * $null(!exists) (sql) / $exists (mongo). Anything unmappable is OMITTED
 * server-side and reported in `clientSide` — the views already filter
 * client-side over loaded pages.
 * Sort: only the FIRST entry is sent (the wire sort is a BTreeMap, so multi-
 * key order would not survive); the rest stays client-side.
 */

import type { PageQuery } from '../../component/types';
import type { LiveListParams } from './liveTypes';

/** The router caps `limit` at 1..500 (query.dto.ts). */
export const LIVE_MAX_LIMIT = 500;
const LIVE_MAX_IN = 1000;

/** Server-side params + the propertyId:op pairs left for client-side filtering. */
export interface LiveQueryTranslation {
  params: LiveListParams;
  clientSide: string[];
}

// kv_scope.rs:47 rejects non-empty sorts on these engines.
const ENGINES_WITHOUT_SORT = new Set(['dynamodb', 'redis']);

/** Add the table's primary-key fallback only when a request has no user sort.
 *  Composite wire maps insert every key in alphabetical order, so the object
 *  remains a stable total order even though only one sort record is requested. */
export function applyLivePrimaryKeySort(
  params: LiveListParams,
  primaryKey: readonly string[],
  engine?: string,
): LiveListParams {
  if (params.sort || primaryKey.length === 0) return params;
  if (engine && ENGINES_WITHOUT_SORT.has(engine.toLowerCase())) return params;
  const sort: Record<string, 'asc' | 'desc'> = {};
  for (const column of [...primaryKey].sort()) sort[column] = 'asc';
  return { ...params, sort };
}

/** Escape LIKE wildcards so `contains` matches literally (`\` default escape). */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

/** Escape regex metacharacters so a mongo `$regex` matches literally. */
export function escapeRegexPattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, (match) => `\\${match}`);
}

function translateColumn(
  column: string,
  ops: Record<string, unknown>,
  clientSide: string[],
  mongo: boolean,
): Record<string, unknown>[] {
  if (column.startsWith('$')) {
    clientSide.push(`${column}:*`);
    return [];
  }
  const nodes: Record<string, unknown>[] = [];
  const direct: Record<string, unknown> = {};
  const simple: Record<string, string> = {
    eq: '$eq', neq: '$ne', gt: '$gt', gte: '$gte', lt: '$lt', lte: '$lte',
  };
  for (const [op, value] of Object.entries(ops)) {
    if (value === undefined) continue;
    if (op in simple) direct[simple[op]] = value;
    else if (op === 'in' && Array.isArray(value) && value.length <= LIVE_MAX_IN) direct.$in = value;
    else if (op === 'nin' && Array.isArray(value) && value.length <= LIVE_MAX_IN) {
      if (mongo) direct.$nin = value; // native; mongo has no top-level $not
      else nodes.push({ $not: { [column]: { $in: value } } });
    } else if (op === 'contains' && typeof value === 'string') {
      if (mongo) {
        direct.$regex = escapeRegexPattern(value);
        direct.$options = 'i';
      } else {
        direct.$ilike = `%${escapeLikePattern(value)}%`;
      }
    } else if (op === 'exists' && typeof value === 'boolean') {
      if (mongo) direct.$exists = value; // $null is a sql-grammar-only op
      else direct.$null = !value;
    } else clientSide.push(`${column}:${op}`);
  }
  if (Object.keys(direct).length > 0) nodes.push({ [column]: direct });
  return nodes;
}

/** Translate a PageQuery into `{ filter, sort, limit }` for the mount's
 *  engine (default sql grammar; pass `engine: "mongodb"` for native mongo). */
export function translateLivePageQuery(
  query: PageQuery,
  engine?: string,
  primaryKey: readonly string[] = [],
): LiveQueryTranslation {
  const clientSide: string[] = [];
  const params: LiveListParams = {};
  const nodes: Record<string, unknown>[] = [];
  const mongo = engine === 'mongodb';

  for (const [column, ops] of Object.entries(query.filter ?? {})) {
    if (!ops || typeof ops !== 'object') continue;
    nodes.push(...translateColumn(column, ops as Record<string, unknown>, clientSide, mongo));
  }
  if (nodes.length === 1) params.filter = nodes[0];
  else if (nodes.length > 1) params.filter = { $and: nodes };

  const sorts = query.sort ?? [];
  const first = sorts[0];
  if (first && !first.propertyId.startsWith('$')) {
    params.sort = { [first.propertyId]: first.direction };
  }
  for (const skipped of sorts.slice(1)) clientSide.push(`${skipped.propertyId}:sort`);
  const translated = applyLivePrimaryKeySort(params, primaryKey, engine);
  if (translated.sort) params.sort = translated.sort;

  if (typeof query.limit === 'number' && Number.isFinite(query.limit)) {
    params.limit = Math.min(Math.max(Math.trunc(query.limit), 1), LIVE_MAX_LIMIT);
  }
  return { params, clientSide };
}
