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
  return requestLive<TRes>(path, { method: 'POST', body: JSON.stringify(request), signal });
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
