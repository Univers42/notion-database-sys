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

import { pickTitleColumn } from '../live/liveSchemaMapper';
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

function checkStatus({ status, body }: LiveWriteResult) {
  const result = body as (LiveRowsResponse & { message?: string }) | null;
  if (status < 200 || status >= 300) throw new Error(result?.message || 'Could not save this edit.');
  return result;
}

function verify(table: string, response: LiveWriteResult, deleting = false) {
  const result = checkStatus(response);
  if (typeof (result?.affected_rows ?? result?.rowCount) !== 'number') {
    throw new Error('Missing affected row count.');
  }
  const count = checkLiveRowCount(table, result);
  if (count === 0) throw new Error('This row no longer exists.');
  if (count !== 1) throw new Error(`Expected one row, but ${count} rows ${deleting ? 'deleted' : 'changed'}.`);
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
  private writingRow = false;
  private added = false;
  private lastWrite = 0;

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

  get rowAdded() { return this.added; }
  get busy() { return this.writingRow; }
  /** When this window last finished a write of its own (0: never). */
  get wroteAt() { return this.lastWrite; }

  clearStatus() {
    this.added = false;
    this.message = undefined;
    this.onChange();
  }

  // Caveat: the schema does not say which keys the engine generates. A lone integer
  // key is taken as generated (SQLite rowid, serial, identity); one that is not is
  // refused by the engine on insert and the message shows. A NOT NULL column filled
  // by a trigger is asked for needlessly.
  get requiredOnInsert(): readonly LiveColumnSchema[] {
    const key = this.primaryKey;
    return this.table.columns.filter(column => {
      if (column.default !== null) return false;
      if (!key.includes(column.name)) return !column.nullable;
      return key.length > 1 || !['integer', 'bigint'].includes(column.normalized_type);
    });
  }

  insert(texts: Readonly<Record<string, string>> = {}) {
    const required = this.requiredOnInsert;
    // The classic publisher uses the title column when the new page has no values.
    if (!required.length) return this.writeRow({ op: 'insert', data: { [pickTitleColumn(this.table)]: '' } });
    try {
      const data: Record<string, WindowCellValue> = {};
      for (const column of required) {
        const text = texts[column.name] ?? '';
        if (!text) throw new Error(`Enter a value for ${column.name}.`);
        data[column.name] = convert(column, text);
      }
      return this.writeRow({ op: 'insert', data });
    } catch (error) {
      this.message = error instanceof Error ? error.message : String(error);
      this.onChange();
      return Promise.resolve(false);
    }
  }

  async remove(identity: readonly string[] | undefined) {
    if (!identity?.length || identity.length !== this.primaryKey.length
      || !this.primaryKey.every((_, index) => typeof identity[index] === 'string')) return false;
    return this.writeRow({ op: 'delete', identity });
  }

  private async writeRow(action: { op: 'insert'; data: Record<string, WindowCellValue> }
    | { op: 'delete'; identity: readonly string[] }) {
    if (this.writingRow || this.table.read_only || !this.primaryKey.length) return false;
    this.writingRow = true;
    this.clearStatus();
    try {
      if (action.op === 'delete') {
        const key = JSON.stringify(action.identity);
        const filter = livePkFilter(this.table, action.identity);
        verify(this.table.name, await this.send({ op: 'delete', filter }), true);
        this.rows.delete(key);
      } else {
        checkStatus(await this.send(action));
        this.added = true;
      }
      return true;
    } catch (error) {
      this.message = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      this.writingRow = false;
      this.lastWrite = Date.now();
      this.onChange();
    }
  }

  private update(key: string, column: string, value: WindowCellValue | undefined) {
    const row = new Map(this.rows.get(key));
    if (value === undefined) row.delete(column);
    else row.set(column, value);
    if (row.size) this.rows.set(key, row);
    else this.rows.delete(key);
  }

  // Caveat: sorting and filtering refresh on row changes or reopen, so nonmatching rows stay visible.
  // Last write wins for this column, overwriting intervening edits by other programs.
  async commit({ identity, column, text, tag }: Edit) {
    this.added = false;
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
      this.lastWrite = Date.now();
      this.onChange();
    }
  }
}
