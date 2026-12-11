// The form "+ New" opens on an attached table that has required columns (useLiveNewRow.ts). It
// sends the insert itself and shows the row only once the engine confirmed it, so a refusal stays
// in the form with the engine's own message instead of a row that appears and vanishes.
import React, { useContext, useEffect, useRef, useState } from "react";
import { AdapterContext } from "../../../component/adapterContext";
import type { NotionState } from "../../../component/types";
import { useStoreApi } from "../../../store/dbms/hardcoded/useDatabaseStore";
import { getLiveSchema } from "../../../store/live/liveMountClient";
import {
  liveInsertColumns, liveInsertRejection, liveInsertRequiresValue, liveInsertValue,
} from "../../../store/live/liveRowInsert";
import { buildLivePage } from "../../../store/live/liveStateBuilder";
import { type LiveColumnSchema, type LiveMountRef, type LiveRowsResponse, type LiveTableSchema } from "../../../store/live/liveTypes";
import { writeLiveTableOp } from "../../../store/live/liveWriteClient";
import type { DatabaseSchema, PropertyValue } from "../../../types/database";

interface Props {
  database: DatabaseSchema;
  mount: LiveMountRef;
  preset: Record<string, PropertyValue>;
  onClose: () => void;
}

function RowField({ column, initial }: { column: LiveColumnSchema; initial: PropertyValue }) {
  const required = liveInsertRequiresValue(column);
  const options = column.normalized_type === "boolean" ? ["true", "false"] : column.enum_values;
  const attributes = {
    name: column.name, required,
    defaultValue: initial == null ? "" : typeof initial === "object" ? JSON.stringify(initial) : String(initial),
    className: "w-full rounded border border-line bg-surface-primary px-2 py-1.5",
  };
  return (
    <label className="block space-y-1">
      <span>{column.name}{required && " (required)"}</span>
      {options?.length ? (
        <select {...attributes}>
          <option value="">Choose a value</option>
          {options.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      ) : <input {...attributes} type={column.normalized_type === "date" ? "date" : "text"} />}
      {column.references && <span className="block text-xs text-ink-muted">
        Enter an existing {column.references.table}.{column.references.column} value.
      </span>}
    </label>
  );
}

export function LiveNewRowDialog({ database, mount, preset, onClose }: Props) {
  const storeApi = useStoreApi();
  const adapter = useContext(AdapterContext) as {
    loadState(): Promise<NotionState>;
    loadFreshState?(): Promise<NotionState>;
  } | null;
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [schema, setSchema] = useState<{ table: LiveTableSchema; engine: string }>();
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    getLiveSchema(mount.dbId).then(result => {
      if (!active) return;
      const table = result.tables.find(candidate => candidate.name === mount.table);
      if (table && !table.read_only) setSchema({ table, engine: result.engine });
      else setError("This table is unavailable for new rows. Reopen the table and try again.");
    }).catch(() => {
      if (active) setError("Could not read the table columns. Reopen the table and try again.");
    });
    return () => { active = false; };
  }, [mount.dbId, mount.table]);

  const columns = schema ? liveInsertColumns(schema.table) : [];
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!schema || submitting.current || uncertain) return;
    const fields = new FormData(event.currentTarget);
    const { table, engine } = schema;
    let data: Record<string, unknown>;
    try {
      data = Object.fromEntries(columns.flatMap(column => {
        const text = String(fields.get(column.name) ?? "");
        if (!text.trim()) {
          if (liveInsertRequiresValue(column)) throw new Error(`Enter a value for ${column.name}.`);
          return [];
        }
        return [[column.name, liveInsertValue(column, text)]];
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Check the row values.");
      return;
    }
    if (Object.keys(data).length === 0 && engine !== "mongodb") {
      const nullable = columns.find(column => column.nullable && column.default == null);
      if (nullable) data[nullable.name] = null;
    }
    const pagesBeforeInsert = storeApi.getState().pages;
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      const result = await writeLiveTableOp(mount.dbId, table.name, {
        op: "insert", data, idempotencyKey: crypto.randomUUID(),
      });
      if (result.status < 200 || result.status >= 300) {
        setUncertain(result.status === 0 || result.status >= 500);
        setError(result.status === 0 || result.status >= 500
          ? "The database did not confirm the save. Close this form and refresh the table before trying again."
          : liveInsertRejection(table.name, result.body));
        return;
      }
      const row = (result.body as LiveRowsResponse | null)?.rows?.[0];
      if (row && table.primary_key.length && table.primary_key.every(key => (row[key] ?? (key === "_id" ? row.id : null)) != null)) {
        const page = buildLivePage(row, table, database, mount);
        storeApi.setState(current => ({ pages: { ...current.pages, [page.id]: page } }));
      } else if (adapter) {
        try {
          const fresh = await (adapter.loadFreshState?.() ?? adapter.loadState());
          // A reload can race with local cell edits or deletes, so merge only newly discovered rows.
          storeApi.setState(current => {
            const added = Object.fromEntries(Object.entries(fresh.pages).filter(([id]) =>
              !pagesBeforeInsert[id] && !current.pages[id]));
            return { pages: { ...current.pages, ...added } };
          });
        } catch {
          setUncertain(true);
          setError("The row was saved. Close this form and refresh the table to see it.");
          return;
        }
      }
      onClose();
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} onCancel={event => { event.preventDefault(); if (!submitting.current) onClose(); }}
      aria-labelledby="live-new-row-heading"
      className="m-auto w-96 max-w-[90vw] rounded-lg border border-line bg-surface-primary p-4 text-ink-strong shadow-xl backdrop:bg-black/50">
      <form onSubmit={submit} className="space-y-3">
        <h2 id="live-new-row-heading" className="font-semibold">New row in {mount.table}</h2>
        {!schema && !error && <p>Loading table columns…</p>}
        {columns.some(liveInsertRequiresValue) && <p>Fill in the required fields to add this row.</p>}
        <div className="max-h-[55vh] space-y-2 overflow-auto text-sm">
          {columns.map(column => <RowField key={column.name} column={column} initial={preset[column.name]} />)}
        </div>
        {error && <p role="alert" className="text-sm">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="rounded px-3 py-1.5">Cancel</button>
          <button type="submit" disabled={!schema || saving || uncertain}
            className="rounded bg-accent px-3 py-1.5 text-ink-inverse disabled:opacity-50">
            {saving ? "Saving…" : "Add row"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
