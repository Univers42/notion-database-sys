/**
 * The "this database's table does not exist" state of a live mount.
 *
 * The data plane answers a missing table with 400 and error code `invalid_request`, the same
 * code as any other malformed request, so only the engine's message tells them apart.
 * Caveat: classification is by message text. Matched wordings: sqlite "no such table",
 * postgres `relation "x" does not exist`, mysql/mariadb `Table 'x' doesn't exist`. A backend
 * with other wording (mssql "Invalid object name", oracle ORA-00942) stays a generic failure,
 * which under-reports the state but never mislabels another error as a missing table.
 */

import { AdapterError } from '../../component/types';

// Each pattern captures the table the engine names (possibly schema-qualified).
const MISSING_TABLE = [
  /no such table:?\s*"?([^\s"]+)"?/i,
  /relation "([^"]+)" does not exist/i,
  /table '([^']+)' doesn't exist/i,
];

/** The table an engine message names as missing, or null when the message is another failure. */
function missingTableNamed(message: unknown): string | null {
  if (typeof message !== 'string') return null;
  for (const pattern of MISSING_TABLE) {
    const named = pattern.exec(message)?.[1];
    if (named) return named;
  }
  return null;
}

/** A live table the server has no such table for; `table` is the name the pane shows. */
export class TableNotFoundError extends AdapterError {
  // No parameter property: node's strip-only TypeScript mode (the canvas tests) rejects it.
  readonly table: string;

  constructor(table: string, mountId: string, status = 404) {
    super(`Table "${table}" was not found in mount ${mountId}.`, status, mountId, 'TABLE_NOT_FOUND');
    this.table = table;
    this.name = 'TableNotFoundError';
  }
}

/** True when an engine message says a table is absent (not a column, not a blip). */
export function isTableMissingMessage(message: unknown): boolean {
  return missingTableNamed(message) !== null;
}

/** The named state for a 400 saying OUR table is absent, else null. A message naming another
 *  table (a failing join or relation target) stays a generic failure: the pane would blame
 *  the wrong table. The last dot-segment is compared, so `ops.dish` matches `dish`. */
export function toTableNotFound(error: unknown, mountId: string, table: string): TableNotFoundError | null {
  if (!(error instanceof AdapterError) || error.status !== 400) return null;
  const named = missingTableNamed(error.message)?.split('.').pop();
  return named?.toLowerCase() === table.toLowerCase() ? new TableNotFoundError(table, mountId, 400) : null;
}
