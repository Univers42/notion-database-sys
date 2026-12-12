/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   outsideChanges.ts                                  :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { requestLive } from '../live/liveMountClient';

export const CHANGE_POLL_MS = 2000;

/** `GET /api/databases/:dbId/changes`: an opaque token that differs once the
 *  database was written since the last ask (SQLite on the desktop router). */
export async function fetchChangeToken(dbId: string): Promise<string | undefined> {
  const body = await requestLive<{ token?: unknown; rows?: { token?: unknown }[] }>(
    `/api/databases/${encodeURIComponent(dbId)}/changes`, { method: 'GET' });
  const token = body?.token ?? body?.rows?.[0]?.token;
  return typeof token === 'string' ? token : undefined;
}

interface WatchOptions {
  ask: () => Promise<string | undefined>;
  /** Time of this window's own last write, in the clock `now` reads. */
  wroteAt: () => number;
  onOutsideChange: () => void;
  now?: () => number;
}

// Caveat: the router's token also moves on this app's own writes, so a token
// that moved since an own write is adopted without a reload; a write by another
// program in that same interval is missed until its next write. Several outside
// writes between two asks give one reload. A failed ask ends the watch (an
// engine or router without the op), so nothing reloads after that.
export function watchOutsideChanges({ ask, wroteAt, onOutsideChange, now = Date.now }: WatchOptions) {
  let token: string | undefined;
  let asked = now();
  let stopped = false;
  let busy = false;
  return {
    get stopped() { return stopped; },
    stop() { stopped = true; },
    async poll() {
      if (stopped || busy) return;
      busy = true;
      const since = asked;
      asked = now();
      try {
        const next = await ask();
        if (next === undefined) stopped = true;
        else if (token !== undefined && next !== token && wroteAt() < since && !stopped) onOutsideChange();
        token = next;
      } catch {
        stopped = true;
      } finally {
        busy = false;
      }
    },
  };
}
