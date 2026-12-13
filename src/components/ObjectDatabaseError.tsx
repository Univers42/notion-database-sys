/**
 * The failure pane of a database block. A missing table gets its own wording because the
 * owner can act on it (re-point or remove the database); anything else keeps the generic
 * failure with the server's message.
 */

import React from 'react';
import { TriangleAlert } from 'lucide-react';

export interface ObjectDatabaseErrorProps {
  label: string | null;
  message: string;
  /** Name of the table the server does not have, when that is the failure. */
  tableMissing?: string | null;
  /** True when the desktop keychain refused to open the saved databases. */
  locked?: boolean;
  onRetry: () => void | Promise<void>;
}

function Heading({ label, tableMissing }: Readonly<{ label: string | null; tableMissing?: string | null }>) {
  if (tableMissing) return <>Table not found</>;
  return label
    ? <>Failed to load from <span className="font-semibold">{label}</span></>
    : <>Failed to load this database</>;
}

export function ObjectDatabaseError({ label, message, tableMissing, locked, onRetry }: Readonly<ObjectDatabaseErrorProps>) {
  if (locked) {
    return (
      <div className="flex h-full w-full min-h-80 items-center justify-center bg-surface-primary">
        <p className="max-w-md text-center text-xs text-ink-muted" role="status">
          {message}
        </p>
      </div>
    );
  }
  return (
    <div className="flex h-full w-full min-h-80 items-center justify-center bg-surface-primary">
      <div className="flex flex-col items-center gap-3 max-w-md text-center" role="alert">
        <TriangleAlert className="h-8 w-8 text-ink-muted" aria-hidden="true" />
        <p className="text-sm font-medium text-ink-strong">
          <Heading label={label} tableMissing={tableMissing} />
        </p>
        {tableMissing ? (
          <>
            <p className="text-xs text-ink-muted">
              This database points at the table <span className="font-semibold">{tableMissing}</span>, which does not exist.
            </p>
            <p className="text-xs text-ink-muted">
              The owner can point the database at an existing table or remove it.
            </p>
          </>
        ) : (
          <p className="text-xs text-ink-muted">{message}</p>
        )}
        <button
          type="button"
          onClick={() => void onRetry()}
          className="mt-2 px-4 py-1.5 text-xs font-medium rounded-md
                     bg-accent text-white hover:bg-accent-bold transition-colors"
        >
          Retry
        </button>
      </div>
    </div>
  );
}
