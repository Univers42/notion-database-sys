// "+ New" for a windowed table. A table whose key the engine does not generate
// (a text code, a composite key) cannot take an empty row, so the values the
// engine requires are asked for here, in place, before anything is written.

import { useState, type FormEvent } from 'react';
import type { WindowEdits } from '../../../store/window/windowEdits';

interface Props {
  edits: WindowEdits;
  insert: (values?: Readonly<Record<string, string>>) => Promise<boolean>;
}

export function NewRow({ edits, insert }: Readonly<Props>) {
  const required = edits.requiredOnInsert;
  const [values, setValues] = useState<Record<string, string>>();

  if (!values) {
    const start = () => {
      if (required.length) { edits.clearStatus(); setValues({}); } else void insert();
    };
    return (
      <>
        <button type="button" disabled={edits.busy} onClick={start}>+ New</button>
        {edits.rowAdded && <span role="status">Row added</span>}
      </>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await insert(values)) setValues(undefined);
  }

  return (
    <form aria-label="New row" className="flex flex-wrap items-center gap-2" onSubmit={event => void submit(event)}
      onKeyDown={event => { if (event.key === 'Escape') setValues(undefined); }}>
      {required.map((column, index) => (
        <input key={column.name} name={column.name} aria-label={column.name} placeholder={column.name} required
          autoFocus={index === 0} value={values[column.name] ?? ''}
          className="w-32 rounded border border-line bg-transparent px-1.5 py-0.5"
          onChange={event => setValues({ ...values, [column.name]: event.target.value })} />
      ))}
      <button type="submit" className="underline" disabled={edits.busy}>Add</button>
      <button type="button" className="underline" onClick={() => setValues(undefined)}>Cancel</button>
    </form>
  );
}
