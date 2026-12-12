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

import type { WindowRequest, WindowResponse } from '../window/windowQuery';
import { requestLive } from './liveMountClient';
import type { LiveSchemaResponse } from './liveTypes';

export function liveWindowSupported(schema: Pick<LiveSchemaResponse, 'capabilities'>): boolean {
  return schema.capabilities?.window === true;
}

export function fetchLiveWindow(
  dbId: string,
  table: string,
  request: WindowRequest,
  signal: AbortSignal,
): Promise<WindowResponse> {
  const path = `/api/databases/${encodeURIComponent(dbId)}/tables/${encodeURIComponent(table)}`;
  return requestLive<WindowResponse>(path, { method: 'POST', body: JSON.stringify(request), signal });
}
