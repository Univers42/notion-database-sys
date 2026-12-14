/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveCellWrites.ts                                   :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/10 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/10 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * Cell-update half of the live write publisher. EVERY engine writes each edited
 * cell as ONE single-op `POST /:dbId/tables/:table` update — the same one-round-
 * trip path inserts/deletes already use. (Postgres/MySQL previously batched
 * through the multi-round-trip `/txn`, whose data-plane pinned-connection step
 * intermittently returned 502 and rolled the batch back, so the client retried
 * then reverted the edit. A single cell edit is one UPDATE — it never needed
 * multi-op atomicity, and per-cell independent saves are the expected Notion-style
 * UX: one bad cell no longer rolls back the others.) Outcome discipline:
 * 2xx + affected=1 → ok (entry removed); affected 0 → gone; 409 → conflict;
 * other 4xx → rejected — gone/conflict/rejected all reconcile through the
 * authoritative refetch (liveConflict) so the UI snaps to server truth; 5xx /
 * network → transient: kept, then row-scoped reconcile after the attempt cap.
 */

import { mapLiveTable } from './liveSchemaMapper';
import { buildLiveDatabase, buildLivePage } from './liveStateBuilder';
import { encodeLiveValue } from './liveValueCodec';
import { resolveLiveConflict } from './liveConflict';
import { permissionDeniedMessage } from './liveNotice';
import { noteLiveOwnWrite } from './liveEchoRegistry';
import { checkLiveRowCount, liveWriteFilter, writeLiveTableOp } from './liveWriteClient';
import type { ChangeEvent } from '../../component/types';
import { LIVE_MAX_ATTEMPTS, type LiveWriteEntry, type LiveWriteQueue } from './liveWriteQueue';
import { acceptsTextInput, formatLiveDatabaseId, type LiveRowsResponse, type LiveTableSchema } from './liveTypes';

export type LiveCellEntry = Extract<LiveWriteEntry, { kind: 'cell' }>;

export interface LiveCellWriteContext {
  dbId: string;
  queue: LiveWriteQueue;
  emit: (event: ChangeEvent) => void;
}

interface ReadyCell { entry: LiveCellEntry; table: LiveTableSchema; op: Record<string, unknown> }

/** Raw cell values → column-aware encoded write data (read-only skipped;
 *  owner_id/tenant_id can never appear — the mapper excludes them). */
export function encodeLiveCellData(
  dbId: string,
  table: LiveTableSchema,
  data: Record<string, unknown>,
): Record<string, unknown> {
  const { properties } = mapLiveTable(table, dbId);
  const out: Record<string, unknown> = {};
  for (const [column, raw] of Object.entries(data)) {
    const property = properties[column];
    if (!property) continue;
    const col = table.columns.find((candidate) => candidate.name === column);
    const encoded = encodeLiveValue(raw, property, col);
    if (encoded === undefined) continue;
    if (encoded === null && col?.nullable === false) continue;
    out[column] = encoded;
  }
  return out;
}

/** Refetch server truth for one row and snap the UI back (gone/conflict). */
export async function reconcileLiveCell(
  context: LiveCellWriteContext,
  entry: LiveCellEntry,
  table: LiveTableSchema,
  reason: string,
): Promise<void> {
  await resolveLiveConflict({ dbId: context.dbId, table: entry.table }, table, entry.pk, reason, context.emit);
}

/** Transient outcome: keep (true → backoff) unless the entry burned its
 *  attempts — then drop it and reset ONLY its row to server truth (not a
 *  whole-mount `state-replaced`, which would also wipe every other unsaved
 *  edit the user made while one write was stuck retrying). reconcileLiveCell
 *  refetches the single row; it degrades to a full reload only if even that
 *  refetch fails (backend genuinely unreachable). */
async function keepOrGiveUp(context: LiveCellWriteContext, item: ReadyCell): Promise<boolean> {
  if (!context.queue.noteFailure(item.entry.id, LIVE_MAX_ATTEMPTS)) return true;
  console.warn(`[live-db] cell write dropped after ${LIVE_MAX_ATTEMPTS} failed attempts — resetting that row to server truth`);
  await reconcileLiveCell(context, item.entry, item.table, `backend unavailable (${LIVE_MAX_ATTEMPTS} attempts)`);
  return false;
}

const MAX_REASON_LENGTH = 200;

/** Plain-text, single-line rejection reason from a 409/4xx response body. */
export function serverRejectionReason(status: number, body: unknown): string {
  const denied = permissionDeniedMessage({ status, body });
  if (denied) return denied;
  const raw = body !== null && typeof body === 'object' && 'message' in body ? body.message : undefined;
  if (typeof raw === 'string') {
    const oneLine = raw.replace(/[\r\n\t]+/g, ' ').trim();
    if (oneLine) {
      return oneLine.length > MAX_REASON_LENGTH
        ? `${oneLine.slice(0, MAX_REASON_LENGTH - 1)}…`
        : oneLine;
    }
  }
  return status === 409 ? 'server constraint' : `rejected (HTTP ${status})`;
}

function textInputTypedDetail(table: LiveTableSchema, data: Record<string, unknown>): string | null {
  for (const [columnName, value] of Object.entries(data)) {
    if (typeof value !== 'string') continue;
    const column = table.columns.find((candidate) => candidate.name === columnName);
    if (!column || column.inferred || !acceptsTextInput(column.contract)) continue;
    const oneLine = value.replace(/[\r\n\t]+/g, ' ');
    const clipped = oneLine.length > MAX_REASON_LENGTH
      ? `${oneLine.slice(0, MAX_REASON_LENGTH - 1)}…`
      : oneLine;
    return `You typed: ${clipped}`;
  }
  return null;
}

/** Columns from the returned row that this write edited and no newer queued
 *  cell edit for the same table+pk has superseded (prevents an in-flight
 *  response from flipping a newer local edit back to an older server value). */
export function selectReturnedColumnsToApply(
  row: Record<string, unknown>,
  editedColumns: Iterable<string>,
  pending: readonly LiveWriteEntry[],
  table: string,
  pk: string,
): string[] {
  const pendingColumns = new Set<string>();
  for (const entry of pending) {
    if (entry.kind !== 'cell' || entry.table !== table || entry.pk !== pk) continue;
    for (const column of Object.keys(entry.data)) pendingColumns.add(column);
  }
  const columns: string[] = [];
  for (const column of editedColumns) {
    if (!Object.prototype.hasOwnProperty.call(row, column)) continue;
    if (!pendingColumns.has(column)) columns.push(column);
  }
  return columns;
}

function emitConfirmedCellChanges(
  context: LiveCellWriteContext,
  item: ReadyCell,
  row: Record<string, unknown>,
): void {
  const columns = selectReturnedColumnsToApply(
    row,
    Object.keys(item.entry.data),
    context.queue.pending(),
    item.entry.table,
    item.entry.pk,
  );
  if (columns.length === 0) return;
  const mount = { dbId: context.dbId, table: item.entry.table };
  const page = buildLivePage(row, item.table, buildLiveDatabase(item.table, mount), mount, item.entry.pk);
  const changes: Record<string, unknown> = {};
  for (const column of columns) {
    if (Object.prototype.hasOwnProperty.call(page.properties, column)) {
      changes[column] = page.properties[column];
    }
  }
  if (Object.keys(changes).length === 0) return;
  context.emit({
    type: 'page-changed',
    pageId: page.id,
    changes,
    databaseId: formatLiveDatabaseId(mount),
  });
}

async function sendCellSingle(context: LiveCellWriteContext, item: ReadyCell): Promise<boolean> {
  // `resource` is a /txn-only field (the table rides in the URL here) and the
  // single-op DTO is forbidNonWhitelisted: sending it is a guaranteed 400.
  const { resource: _txnOnly, ...body } = item.op;
  const result = await writeLiveTableOp(context.dbId, item.entry.table, body);
  if (result.status === 0 || result.status >= 500) return keepOrGiveUp(context, item);
  context.queue.remove([item.entry.id]);
  if (result.status >= 200 && result.status < 300) {
    const affected = checkLiveRowCount(item.entry.table, result.body);
    if (affected === 0) {
      await reconcileLiveCell(context, item.entry, item.table, 'row vanished or not owned');
      return false;
    }
    const row = (result.body as LiveRowsResponse | null)?.rows?.[0];
    if (row) emitConfirmedCellChanges(context, item, row);
    return false;
  }
  const baseReason = serverRejectionReason(result.status, result.body);
  const denied = permissionDeniedMessage(result);
  const typedDetail = denied ? null : textInputTypedDetail(item.table, item.entry.data);
  const reason = typedDetail ? `${baseReason}; ${typedDetail}` : baseReason;
  await reconcileLiveCell(context, item.entry, item.table, reason);
  return false;
}

/** Drain all pending cell entries; returns true on transient failure. */
export async function drainLiveCells(
  context: LiveCellWriteContext,
  cells: LiveCellEntry[],
  tables: Map<string, LiveTableSchema>,
): Promise<boolean> {
  const ready: ReadyCell[] = [];
  for (const entry of cells) {
    const table = tables.get(entry.table);
    const data = table ? encodeLiveCellData(context.dbId, table, entry.data) : {};
    if (!table || Object.keys(data).length === 0) { context.queue.remove([entry.id]); continue; }
    const filter = liveWriteFilter(table, entry.pk);
    if (!filter) { context.queue.remove([entry.id]); continue; }
    noteLiveOwnWrite(context.dbId, entry.table, entry.pk); // realtime echo guard
    ready.push({ entry, table, op: {
      op: 'update', resource: entry.table, filter, data, idempotencyKey: entry.id,
    } });
  }
  // Every engine: one single-op UPDATE per cell (sendCellSingle strips the
  // `resource` field and rides the table in the URL). No `/txn` batch — its
  // data-plane pinned-transaction step intermittently 502'd and rolled the
  // whole batch back, which is what reverted the user's edits.
  for (const item of ready) {
    if (await sendCellSingle(context, item)) return true;
  }
  return false;
}
