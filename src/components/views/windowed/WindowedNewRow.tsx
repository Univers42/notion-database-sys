// "+ New" for a windowed table. A table whose key the engine does not generate
// (a text code, a composite key) cannot take an empty row, so the values the
// engine requires are asked for here, in place, before anything is written.

import { useState, type FormEvent } from 'react';
import type { LiveColumnSchema } from '../../../store/live/liveTypes';
import type { WindowEdits } from '../../../store/window/windowEdits';

interface Props {
  edits: WindowEdits;
  insert: (values?: Readonly<Record<string, string>>) => Promise<boolean>;
}

export function NewRow({ edits, insert }: Readonly<Props>) {
  const required = edits.requiredOnInsert;
  const [asking, setAsking] = useState(false);

  if (!asking) {
    const start = () => {
      if (required.length) { edits.clearStatus(); setAsking(true); } else void insert();
    };
    return (
      <>
        <button type="button" disabled={edits.busy} onClick={start}>+ New</button>
        {edits.rowAdded && <span role="status">Row added</span>}
      </>
    );
  }

  return <NewRowForm required={required} busy={edits.busy} insert={insert} close={() => setAsking(false)} />;
}

interface FormProps {
  required: readonly LiveColumnSchema[];
  busy: boolean;
  insert: Props['insert'];
  close: () => void;
}

export function NewRowForm({ required, busy, insert, close }: FormProps) {
  const [values, setValues] = useState<Record<string, string>>({});
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await insert(values)) close();
  }

  return (
    <form aria-label="New row" className="flex flex-wrap items-center gap-2" onSubmit={event => void submit(event)}
      onKeyDown={event => { if (event.key === 'Escape') close(); }}>
      {required.map((column, index) => (
        <input key={column.name} name={column.name} aria-label={column.name} placeholder={column.name} required
          autoFocus={index === 0} value={Object.hasOwn(values, column.name) ? values[column.name] : ''}
          className="w-32 rounded border border-line bg-transparent px-1.5 py-0.5"
          onChange={event => setValues({ ...values, [column.name]: event.target.value })} />
      ))}
      <button type="submit" className="underline" disabled={busy}>Add</button>
      <button type="button" className="underline" onClick={() => close()}>Cancel</button>
    </form>
  );
}
