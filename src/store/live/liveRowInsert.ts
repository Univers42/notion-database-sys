// What an insert into an attached table needs: which columns the owner must fill, and how the
// text they typed becomes the value the router expects for the column's type.
import { HIDDEN_LIVE_COLUMNS } from "./liveSchemaMapper";
import { bigintWireValue, type LiveColumnSchema, type LiveTableSchema } from "./liveTypes";

export function liveInsertColumns(table: LiveTableSchema): LiveColumnSchema[] {
  return table.columns.filter(column => column.name !== "_id" && !HIDDEN_LIVE_COLUMNS.has(column.name));
}

export function liveInsertRequiresValue(column: LiveColumnSchema): boolean {
  return !column.inferred && !column.nullable && column.default == null;
}

/** False when the engine would refuse a row with no values: "+ New" then asks for them first. */
export function liveTableTakesEmptyRow(table: LiveTableSchema): boolean {
  return !liveInsertColumns(table).some(liveInsertRequiresValue);
}

export function liveInsertValue(column: LiveColumnSchema, text: string): unknown {
  const value = Number(text);
  switch (column.normalized_type) {
    case "boolean": return text === "true";
    case "integer":
      if (Number.isSafeInteger(value)) return value;
      break;
    case "bigint":
      if (/^-?\d+$/.test(text)) return bigintWireValue(text);
      break;
    case "float":
    case "decimal":
      if (Number.isFinite(value)) return value;
      break;
    case "array":
    case "json":
      try {
        const parsed: unknown = JSON.parse(text);
        if (column.normalized_type === "json" || Array.isArray(parsed)) return parsed;
      } catch {
        break;
      }
      break;
    default: return text;
  }
  throw new Error(`Enter a valid ${column.normalized_type} value for ${column.name}.`);
}

export function liveInsertRejection(table: string, body: unknown): string {
  const detail = (body as { message?: unknown } | null)?.message;
  return `Could not add a row to “${table}”. Check the required values and try again.`
    + (typeof detail === "string" ? ` ${detail}` : "");
}
