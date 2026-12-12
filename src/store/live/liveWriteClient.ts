/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveWriteClient.ts                                  :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/10 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/10 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * Write-side HTTP for live mounts. Auth/transport mirrors liveMountClient (the
 * osionos BRIDGE — `VITE_API_URL` + `Authorization: Bearer` app-session JWT, NOT
 * Kong which 401s these routes for the browser), but results
 * are STATUS-shaped instead of thrown: the publisher classifies every write
 * as ok | gone | conflict | rejected | failed from `status` (0 = network),
 * mirroring pageOutbox's never-throw discipline. Kept free of the
 * `@notion-db/contract-types` runtime re-export on purpose so node:test can
 * import it with the type-strip loader.
 *
 * The query-router validates bodies with forbidNonWhitelisted — send ONLY
 * whitelisted fields (op/data/filter/…/idempotencyKey; never `returning`:
 * every engine echoes the inserted row by default — PG via RETURNING, MySQL
 * data echo + last_insert_id, Mongo doc echo + _id).
 */

import { emitLiveWriteNotice } from './liveNotice';
import { decodeLiveKey, NO_PRIMARY_KEY } from './liveRowIdentity';
import { bigintWireValue, type LiveRowsResponse, type LiveTableSchema } from './liveTypes';
import { parseLiveJson } from './liveJson';

// `?? {}` keeps the module import-safe outside Vite (e.g. node:test).
const env = (import.meta.env ?? {}) as Record<string, string | undefined>;
const BASE_URL = (env.VITE_API_URL ?? '').trim().replace(/\/$/, '');

/** The app-session JWT off the global publish seam (empty until signed in). */
function appSessionJwt(): string {
  try {
    const store = (globalThis as Record<string, unknown>).__playgroundUserStore as
      { getState?: () => { activePageJwt?: () => string | null } } | undefined;
    return store?.getState?.().activePageJwt?.() ?? '';
  } catch {
    return '';
  }
}

const PK_NUMERIC_TYPES = new Set(['integer', 'float', 'decimal']);

/** status 0 = network failure; body = parsed JSON (null when unparseable). */
export interface LiveWriteResult {
  status: number;
  body: unknown;
}

/** POST one JSON payload; never throws — failures become `{status: 0}`. */
export async function postLiveWrite(path: string, payload: unknown): Promise<LiveWriteResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const jwt = appSessionJwt();
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  try {
    const response = await fetch(`${BASE_URL}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const text = await response.text().catch(() => '');
    let body: unknown = null;
    if (text) {
      try {
        body = parseLiveJson(text);
      } catch {
        body = null;
      }
    }
    return { status: response.status, body };
  } catch (error) {
    return { status: 0, body: { message: error instanceof Error ? error.message : String(error) } };
  }
}

/** Single-table write/read op: `POST /api/databases/:dbId/tables/:table`. */
export function writeLiveTableOp(
  dbId: string,
  table: string,
  body: Record<string, unknown>,
): Promise<LiveWriteResult> {
  const path = `/api/databases/${encodeURIComponent(dbId)}/tables/${encodeURIComponent(table)}`;
  return postLiveWrite(path, body);
}

/** One DDL operation: `POST /api/databases/:dbId/schema/ddl`. */
export function postLiveDdl(
  dbId: string,
  request: Record<string, unknown>,
): Promise<LiveWriteResult> {
  return postLiveWrite(`/api/databases/${encodeURIComponent(dbId)}/schema/ddl`, request);
}

/** `<pk>` (joined `:` for composite keys) → a filter on the pk columns, with
 *  numeric pk segments coerced so SQL engines match typed columns. */
export function livePkFilter(table: LiveTableSchema, pk: string | readonly string[]): Record<string, unknown> {
  const columns = table.primary_key;
  const parts = typeof pk === 'string' ? decodeLiveKey(pk, columns.length) : pk;
  if (!columns.length || parts.length !== columns.length) throw new Error('Incomplete primary key.');
  return Object.fromEntries(columns.map((name, index) => {
    const part = parts[index];
    const column = table.columns.find((candidate) => candidate.name === name);
    if (column?.normalized_type === 'bigint') {
      return [name, bigintWireValue(part)];
    }
    const numeric = column && PK_NUMERIC_TYPES.has(column.normalized_type) && part.trim() !== '';
    const parsed = numeric ? Number(part) : null;
    const value = parsed !== null && Number.isFinite(parsed) && Number.isSafeInteger(parsed)
      ? parsed
      : part;
    return [name, value];
  }));
}

/** Persisted intents can predate the current schema or key encoding. */
export function liveWriteFilter(table: LiveTableSchema, pk: string): Record<string, unknown> | null {
  try {
    return livePkFilter(table, pk);
  } catch {
    const message = table.primary_key.length ? 'Cannot safely identify the row to edit.' : NO_PRIMARY_KEY;
    emitLiveWriteNotice({ table: table.name, resolution: 'unknown', message });
    return null;
  }
}

export function checkLiveRowCount(table: string, body: unknown): number {
  const result = body as LiveRowsResponse | null;
  const count = result?.affected_rows ?? result?.rowCount ?? 1;
  if (count > 1) {
    console.error(table, count);
    emitLiveWriteNotice({
      table, resolution: 'unknown',
      message: `Write error on “${table}”. Expected one row but affected ${count}. Check the affected rows.`,
    });
  }
  return count;
}
