/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   windowEdits.ts                                     :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { liveInsertValue } from '../live/liveRowInsert';
import type { LiveColumnSchema, LiveRowsResponse, LiveTableSchema } from '../live/liveTypes';
import { checkLiveRowCount, livePkFilter, type LiveWriteResult } from '../live/liveWriteClient';
import type { WindowCellTagKind, WindowCellValue, WindowColumn } from './windowQuery';

export function rowIdentity(
  cols: readonly WindowColumn[], primaryKey: readonly string[], values: readonly WindowCellValue[],
  tags: (index: number) => WindowCellTagKind | undefined,
): string[] | undefined {
  if (!primaryKey.length) return undefined;
  const parts: string[] = [];
  for (const name of primaryKey) {
    const index = cols.findIndex(column => column.name === name);
    const value = values[index];
    if (value === undefined || value === null || tags(index)) return undefined;
    parts.push(String(value));
  }
  return parts;
}

// Keys would invalidate identity. JSON, arrays, binary and spatial/vector data
// need lossless editors. Unknown and other temporal formats lack a safe parser.
// Foreign keys can use the underlying scalar without resolving a relation.
const scalar = new Set(['text', 'uuid', 'enum', 'objectid', 'integer', 'bigint',
  'float', 'decimal', 'boolean', 'date', 'datetime']);

export function editableColumn(column: LiveColumnSchema, primaryKey: readonly string[]) {
  return !primaryKey.includes(column.name) && scalar.has(column.normalized_type);
}

interface Edit {
  identity: readonly string[];
  column: string;
  text: string;
  tag?: WindowCellTagKind;
}

function convert(column: LiveColumnSchema, text: string): WindowCellValue {
  if (text === '' && column.nullable) return null;
  const type = column.normalized_type;
  if ((type === 'boolean' && !['true', 'false'].includes(text))
    || (type !== 'text' && !text.trim())
    || ((type === 'date' || type === 'datetime') && !Number.isFinite(Date.parse(text)))) {
    throw new Error(`Enter a valid ${type} value for ${column.name}.`);
  }
  const value = liveInsertValue(column, text);
  if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') return value;
  throw new Error('Unsupported cell value.');
}

function verify(table: string, { status, body }: LiveWriteResult) {
  const result = body as (LiveRowsResponse & { message?: string }) | null;
  if (status < 200 || status >= 300) throw new Error(result?.message || 'Could not save this edit.');
  if (typeof (result?.affected_rows ?? result?.rowCount) !== 'number') {
    throw new Error('Missing affected row count.');
  }
  const count = checkLiveRowCount(table, body);
  if (count === 0) throw new Error('Cannot save because this row no longer exists.');
  if (count !== 1) throw new Error(`Expected one row, but ${count} rows changed.`);
}

type Send = (op: Record<string, unknown>) => Promise<LiveWriteResult>;

export class WindowEdits {
  private readonly table: LiveTableSchema;
  private readonly send: Send;
  private readonly onChange: () => void;
  private readonly fields = new Map<string, LiveColumnSchema>();
  private readonly rows = new Map<string, Map<string, WindowCellValue>>();
  private readonly pending = new Set<string>();
  private message?: string;

  constructor(table: LiveTableSchema, send: Send, onChange: () => void) {
    this.table = table;
    for (const column of table.columns) {
      if (editableColumn(column, table.primary_key)) this.fields.set(column.name, column);
    }
    this.send = send;
    this.onChange = onChange;
  }

  get primaryKey() { return this.table.primary_key; }

  readOnlyReason(cols: readonly WindowColumn[]) {
    if (!this.primaryKey.length || !this.primaryKey.every(key => cols.some(col => col.name === key))) {
      return 'no primary key';
    }
    return this.table.read_only ? 'database view' : undefined;
  }

  editable(name: string) {
    return this.fields.get(name);
  }

  snapshot(key: string): ReadonlyMap<string, WindowCellValue> | undefined {
    return this.rows.get(key);
  }

  overlay(key: string, column: string) { return this.snapshot(key)?.get(column); }

  error() { return this.message; }

  private update(key: string, column: string, value: WindowCellValue | undefined) {
    const row = new Map(this.rows.get(key));
    if (value === undefined) row.delete(column);
    else row.set(column, value);
    if (row.size) this.rows.set(key, row);
    else this.rows.delete(key);
  }

  // Caveat: sorting and filtering refresh only on reopen, so nonmatching rows stay visible.
  // Last write wins for this column, overwriting intervening edits by other programs.
  async commit({ identity, column, text, tag }: Edit) {
    const key = JSON.stringify(identity);
    const cell = JSON.stringify([key, column]);
    if (this.pending.has(cell)) {
      this.message = 'Wait for the previous edit to finish.';
      this.onChange();
      return;
    }
    try {
      const field = this.editable(column);
      if (!field || tag || this.table.read_only || !identity.length || identity.length !== this.primaryKey.length
        || identity.some(part => typeof part !== 'string')) throw new Error('This cell is read-only.');
      const value = convert(field, text);
      const filter = livePkFilter(this.table, identity);
      const idempotencyKey = globalThis.crypto?.randomUUID?.()
        ?? `lw-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      this.pending.add(cell);
      this.update(key, column, value);
      this.onChange();
      const result = await this.send({ op: 'update', filter, data: { [column]: value }, idempotencyKey });
      verify(this.table.name, result);
      this.message = undefined;
    } catch (error) {
      if (this.pending.has(cell)) this.update(key, column, undefined);
      this.message = error instanceof Error ? error.message : String(error);
    } finally {
      this.pending.delete(cell);
      this.onChange();
    }
  }
}
