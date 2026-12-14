import type { DatabaseStoreApi } from './useDatabaseStore';
import { emitLiveWriteNotice } from './live/liveNotice';

export interface CellEditWrite {
  pageId: string;
  propId: string;
  value: unknown;
}

interface RefusalDetail {
  table: string;
  propName: string;
  reason: string;
}

function stripTrailingPeriod(text: string): string {
  return text.trim().replace(/\.+$/, '');
}

function describeRefusal(storeApi: DatabaseStoreApi, pageId: string, propId: string, reason: string): RefusalDetail {
  const state = storeApi.getState();
  const page = state.pages[pageId];
  const db = page ? state.databases[page.databaseId] : undefined;
  return {
    table: db?.name || db?.id || page?.databaseId || '',
    propName: db?.properties[propId]?.name ?? propId,
    reason: stripTrailingPeriod(reason),
  };
}

function formatSingleRefusal(detail: RefusalDetail): string {
  return `"${detail.propName}" was not changed: ${detail.reason}.`;
}

// Page-panel fields call the action per keystroke and stay silent.
export function commitCellEdit(
  storeApi: DatabaseStoreApi,
  pageId: string,
  propId: string,
  value: unknown,
): boolean {
  const reason = storeApi.getState().updatePageProperty(pageId, propId, value);
  if (reason === null) return true;
  const detail = describeRefusal(storeApi, pageId, propId, reason);
  emitLiveWriteNotice({
    table: detail.table,
    message: formatSingleRefusal(detail),
    resolution: 'unknown',
  });
  return false;
}

export function commitCellEdits(
  storeApi: DatabaseStoreApi,
  writes: readonly CellEditWrite[],
): void {
  const refused: RefusalDetail[] = [];
  for (const write of writes) {
    const reason = storeApi.getState().updatePageProperty(write.pageId, write.propId, write.value);
    if (reason !== null) {
      refused.push(describeRefusal(storeApi, write.pageId, write.propId, reason));
    }
  }
  if (refused.length === 0) return;
  const first = refused[0];
  const message = refused.length === 1
    ? formatSingleRefusal(first)
    : `${refused.length} cells were not changed. First: "${first.propName}": ${first.reason}.`;
  emitLiveWriteNotice({
    table: first.table,
    message,
    resolution: 'unknown',
  });
}
