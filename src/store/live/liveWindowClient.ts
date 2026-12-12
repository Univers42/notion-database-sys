/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveWindowClient.ts                                :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { isOrderPoll, orderIndex } from '../window/windowQuery.ts';
import type {
  SeekIndexRequest,
  SeekIndexResponse,
  WindowRequest,
  WindowResponse,
} from '../window/windowQuery';
import { requestLive } from './liveMountClient';
import type { LiveSchemaResponse } from './liveTypes';

export function liveWindowSupported(schema: Pick<LiveSchemaResponse, 'capabilities'>): boolean {
  return schema.capabilities?.window === true;
}

export function liveSeekIndexSupported(schema: Pick<LiveSchemaResponse, 'capabilities'>): boolean {
  return schema.capabilities?.seek_index === true;
}

function postTableWindow<TReq, TRes>(
  dbId: string,
  table: string,
  request: TReq,
  signal: AbortSignal,
): Promise<TRes> {
  const path = `/api/databases/${encodeURIComponent(dbId)}/tables/${encodeURIComponent(table)}`;
  return retryWhileBusy(() => requestLive<TRes>(path, { method: 'POST', body: JSON.stringify(request), signal }), signal);
}

const BUSY_WAITS_MS = [150, 400, 1000];

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

/**
 * The router answers 429 when its few heavy-read slots are taken (ruling huge-tables); the
 * slot frees when the read in it ends, so the same request is sent again after a short wait.
 * Caveat: three waits, 1.55 s in all. A table held busy for longer (several unindexed sorts
 * at once) still fails, and the grid shows its retry message.
 */
export async function retryWhileBusy<T>(
  send: () => Promise<T>,
  signal: AbortSignal,
  wait: (ms: number, signal: AbortSignal) => Promise<void> = pause,
): Promise<T> {
  for (const ms of BUSY_WAITS_MS) {
    try {
      return await send();
    } catch (error) {
      if (isOrderPoll(signal) || orderIndex(error) === 'building' || orderIndex(error) === 'refused') throw error;
      if ((error as { status?: number }).status !== 429 || signal.aborted) throw error;
      await wait(ms, signal);
      if (signal.aborted) throw error;
    }
  }
  return send();
}

export function fetchLiveWindow(
  dbId: string,
  table: string,
  request: WindowRequest,
  signal: AbortSignal,
): Promise<WindowResponse> {
  return postTableWindow(dbId, table, request, signal);
}

export function fetchLiveSeekIndex(
  dbId: string,
  table: string,
  request: SeekIndexRequest,
  signal: AbortSignal,
): Promise<SeekIndexResponse> {
  return postTableWindow(dbId, table, request, signal);
}
