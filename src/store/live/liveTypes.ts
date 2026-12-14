/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveTypes.ts                                       :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { ColumnTypeContract } from '../../component/types';

/**
 * Identity + wire types for LIVE databases mounted through the mini-baas
 * query-router. A live database id is `baas:<dbId>:<table>` (dbId = registered
 * mount uuid); a live page id appends the row's primary key —
 *  `baas:<dbId>:<table>:<pk>` — where the pk segment MAY itself contain colons
 * (keep the entire suffix). Keyless tables use a reserved display position
 * instead of a data column: `__live_position__:<offset+index>`.
 *
 * Wire shapes mirror the backend contract verbatim:
 * - schema:  data-plane-core `schema.rs` (SchemaDescriptor) wrapped by the
 *   query-router's `SchemaResponse` (`GET /query/v1/:dbId/schema`).
 * - rows:    `POST /query/v1/:dbId/tables/:table` (`DataResult`).
 */

export const LIVE_DATABASE_ID_PREFIX = 'baas:';

/** One mounted table: the unit a live database id points at. */
export interface LiveMountRef {
  dbId: string;
  table: string;
}

/** One row of a mounted table (page-id form). */
export interface LivePageRef extends LiveMountRef {
  pk: string;
}

/** A 64-bit integer value → the wire: a JS number while it is exact, the
 *  decimal string beyond 2^53 so no digit is rounded away (the engine casts it
 *  or refuses the write; it is never silently altered). */
export function bigintWireValue(text: string): number | string {
  const parsed = Number(text);
  return /^-?\d+$/.test(text.trim()) && Number.isSafeInteger(parsed) ? parsed : text;
}

/** Engine-neutral column type (schema.rs `NormalizedType`, snake_case wire). */
export type LiveNormalizedType =
  | 'text' | 'integer' | 'float' | 'decimal' | 'boolean' | 'date' | 'datetime'
  | 'json' | 'uuid' | 'enum' | 'array' | 'objectid' | 'unknown'
  | 'binary' | 'time' | 'interval' | 'bigint' | 'geometry' | 'vector';

/** FK target of a column (schema.rs `ForeignKeyRef`). `dbId` is set only for a
 *  CROSS-MOUNT target (the referenced table lives in another mount); absent =
 *  same mount. */
export interface LiveForeignKeyRef {
  table: string;
  column: string;
  dbId?: string;
}

/** One column / document field (schema.rs `ColumnSchema`). */
export interface LiveColumnSchema {
  name: string;
  native_type: string;
  normalized_type: LiveNormalizedType;
  nullable: boolean;
  default: string | null;
  enum_values: string[] | null;
  references: LiveForeignKeyRef | null;
  /** true only for sample-based inference (Mongo without a validator). */
  inferred: boolean;
  /** Absent from a router older than the type contract, and from engines not described yet. */
  contract?: ColumnTypeContract;
}

/** True when the router binds a JSON string to this column as the engine's text input form. */
export function acceptsTextInput(contract?: Pick<ColumnTypeContract, 'text_input'>): boolean {
  return contract?.text_input === true;
}

/** One table / collection (schema.rs `TableSchema`). */
export interface LiveTableSchema {
  name: string;
  primary_key: string[];
  columns: LiveColumnSchema[];
  /** A SQL view: absent on a gateway older than the field. */
  read_only?: boolean;
}

/** `GET /query/v1/:dbId/schema` response (query-router `SchemaResponse`).
 *  `capabilities` is engine-truth: branch on it (e.g. `aggregate === true` is
 *  currently postgresql-only), never assume. */
export interface LiveSchemaResponse {
  dbId: string;
  engine: string;
  capabilities: Record<string, unknown> | null;
  tables: LiveTableSchema[];
}

/** `POST /query/v1/:dbId/tables/:table` response (`DataResult`). The internal
 *  query-router returns `rowCount` for writes; the public `/query/v1` contract
 *  returns `affected_rows`. A consumer must accept EITHER (see liveCellWrites). */
export interface LiveRowsResponse {
  rows: Record<string, unknown>[];
  affected_rows?: number;
  rowCount?: number;
  next_cursor?: string | null;
}

/** Read-path request params for `op: 'list' | 'get'` (query.dto.ts). */
export interface LiveListParams {
  filter?: Record<string, unknown>;
  sort?: Record<string, 'asc' | 'desc'>;
  limit?: number;
  offset?: number;
}

/** True when an id targets a live BaaS mount (`baas:` namespace). */
export function isLiveDatabaseId(id?: string | null): boolean {
  return typeof id === 'string' && id.startsWith(LIVE_DATABASE_ID_PREFIX);
}

/** Parse `baas:<dbId>:<table>` — exactly three segments, all non-empty. */
export function parseLiveDatabaseId(id: string): LiveMountRef | null {
  const parts = id.split(':');
  if (parts.length !== 3 || parts[0] !== 'baas' || !parts[1] || !parts[2]) return null;
  return { dbId: parts[1], table: parts[2] };
}

/** Format a mount ref as a live database id. */
export function formatLiveDatabaseId(ref: LiveMountRef): string {
  return `baas:${ref.dbId}:${ref.table}`;
}

/** Parse `baas:<dbId>:<table>:<pk>` — the pk keeps any embedded colons. */
export function parseLivePageId(id: string): LivePageRef | null {
  const match = /^baas:([^:]+):([^:]+):([\s\S]+)$/.exec(id);
  return match ? { dbId: match[1], table: match[2], pk: match[3] } : null;
}

/** Format a live page id for one row of a mounted table. */
export function formatLivePageId(ref: LiveMountRef, pk: string | number): string {
  return `baas:${ref.dbId}:${ref.table}:${String(pk)}`;
}
