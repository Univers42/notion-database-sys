// What an insert into an attached table needs: which columns the owner must fill, and how the
// text they typed becomes the value the router expects for the column's type.
import { resolveColumnTool, type ColumnTool } from "./columnTool";
import { HIDDEN_LIVE_COLUMNS, mapLiveColumn, pickTitleColumn } from "./liveSchemaMapper";
import { emitLiveWriteNotice, permissionDeniedMessage } from "./liveNotice";
import type { LiveWriteResult } from "./liveWriteClient";
import { bigintWireValue, type LiveColumnSchema, type LiveTableSchema } from "./liveTypes";
import { commitNumberText, isNumberTool, numberRefusalText, numberRuleOf } from "./numberCellEdit";
import { countChars, textCapOf } from "./textCap";

function columnToolOf(column: LiveColumnSchema): ColumnTool | undefined {
  return resolveColumnTool(mapLiveColumn(column, ""), { mode: "raw", asText: false }) ?? undefined;
}

export function liveInsertColumns(table: LiveTableSchema): LiveColumnSchema[] {
  return table.columns.filter(column =>
    column.name !== "_id" && !HIDDEN_LIVE_COLUMNS.has(column.name) && !columnToolOf(column)?.engineOnly);
}

function hasAutoContract(column: LiveColumnSchema): boolean {
  const auto = column.contract?.auto;
  return auto === "rowid" || auto === "identity" || auto === "identity_always";
}

// Caveat: the lone-integer-key guess is only used when the contract is absent
// (or carries no known `auto` value). Without a contract, a key that is not
// generated is refused by the engine on insert, and a NOT NULL column filled by
// a trigger is asked for needlessly.
export function requiredOnInsert(table: LiveTableSchema): LiveColumnSchema[] {
  const key = table.primary_key;
  return liveInsertColumns(table).filter(column => {
    if (hasAutoContract(column)) return false;
    if (column.default !== null) return false;
    if (!key.includes(column.name)) return !column.inferred && !column.nullable;
    return key.length > 1 || !["integer", "bigint"].includes(column.normalized_type);
  });
}

export function liveTableTakesEmptyRow(table: LiveTableSchema): boolean {
  return requiredOnInsert(table).length === 0;
}

export function emptyInsertData(table: LiveTableSchema): Record<string, null> {
  // Caveat: an empty payload may be refused. Name a nullable column only when
  // NULL preserves its default and cannot overwrite a generated key.
  const title = pickTitleColumn(table);
  const candidates = liveInsertColumns(table).filter(column =>
    column.nullable && column.default === null && !table.primary_key.includes(column.name));
  const field = candidates.find(column => column.name === title) ?? candidates[0];
  return field ? { [field.name]: null } : {};
}

export function liveInsertData(table: LiveTableSchema, texts: Readonly<Record<string, string>>) {
  const required = requiredOnInsert(table);
  if (!required.length) return emptyInsertData(table);
  return Object.fromEntries(required.map(column => {
    const text = Object.hasOwn(texts, column.name) ? texts[column.name] : "";
    if (!text) throw new Error(`Enter a value for ${column.name}.`);
    return [column.name, convert(column, text)] as const;
  }));
}

export function convert(column: LiveColumnSchema, text: string): string | number | boolean | null {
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

function fallbackNumberValue(column: LiveColumnSchema, text: string): number | string | undefined {
  const value = Number(text);
  switch (column.normalized_type) {
    case "integer": return Number.isSafeInteger(value) ? value : undefined;
    case "bigint": return /^-?\d+$/.test(text) ? bigintWireValue(text) : undefined;
    case "float":
    case "decimal": return Number.isFinite(value) ? value : undefined;
    default: return undefined;
  }
}

function insertNumberValue(column: LiveColumnSchema, text: string): number | string | null {
  const tool = columnToolOf(column);
  if (!isNumberTool(tool)) {
    const fallback = fallbackNumberValue(column, text);
    if (fallback !== undefined) return fallback;
    throw new Error(`Enter a valid ${column.normalized_type} value for ${column.name}.`);
  }
  // Decimal and bigint keep exact text encoding so digits beyond 2^53 are never rounded.
  const previous = column.normalized_type === "decimal" || column.normalized_type === "bigint" ? "" : undefined;
  const result = commitNumberText(text, previous, tool, column.nullable);
  if (result.kind === "write") return result.value;
  if (result.kind === "refused") {
    throw new Error(numberRefusalText(result.reason, numberRuleOf(tool, column.nullable)));
  }
  throw new Error(`Enter a valid ${column.normalized_type} value for ${column.name}.`);
}

export function liveInsertValue(column: LiveColumnSchema, text: string): unknown {
  switch (column.normalized_type) {
    case "boolean": return text === "true";
    case "integer":
    case "bigint":
    case "float":
    case "decimal":
      return insertNumberValue(column, text);
    case "array":
    case "json":
      try {
        const parsed: unknown = JSON.parse(text);
        if (column.normalized_type === "json" || Array.isArray(parsed)) return parsed;
      } catch {
        break;
      }
      break;
    default: {
      const cap = textCapOf(columnToolOf(column));
      if (cap?.hard && countChars(text) > cap.max) {
        throw new Error(`${column.name} holds at most ${cap.max} characters.`);
      }
      return text;
    }
  }
  throw new Error(`Enter a valid ${column.normalized_type} value for ${column.name}.`);
}

export function liveInsertRejection(table: string, body: unknown, status?: number): string {
  const denied = status !== undefined ? permissionDeniedMessage({ status, body }) : null;
  if (denied) return denied;
  const detail = (body as { message?: unknown } | null)?.message;
  return `Could not add a row to “${table}”. Check the required values and try again.`
    + (typeof detail === "string" ? ` ${detail}` : "");
}

export async function publishConfirmedInsert(
  table: string, result: LiveWriteResult, publish: (body: unknown) => Promise<void>,
): Promise<string | undefined> {
  if (result.status >= 200 && result.status < 300) {
    await publish(result.body);
    return undefined;
  }
  const message = liveInsertRejection(table, result.body, result.status);
  emitLiveWriteNotice({ table, resolution: "unknown", message });
  return message;
}
