/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   useOutsideChanges.ts                               :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { useEffect, useRef } from 'react';
import { getLiveSchema } from '../../../store/live/liveMountClient';
import { CHANGE_POLL_MS, fetchChangeToken, watchOutsideChanges } from '../../../store/window/outsideChanges';
import type { GridData } from './useWindowSource';

/** Reloads the window, keeping its scroll position, when another program wrote
 *  to the database. Asks only where the schema advertises the op, and only
 *  while the page is visible. */
export function useOutsideChanges(data: GridData, viewportEnd: number) {
  const latest = useRef({ data, viewportEnd });
  useEffect(() => { latest.current = { data, viewportEnd }; });
  const { dbId } = data.mount;
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const watch = watchOutsideChanges({
      ask: () => fetchChangeToken(dbId),
      wroteAt: () => latest.current.data.edits?.wroteAt ?? 0,
      onOutsideChange: () => latest.current.data.refresh(latest.current.viewportEnd),
    });
    getLiveSchema(dbId).then(schema => {
      if (watch.stopped || schema.capabilities?.changes !== true) return;
      void watch.poll();
      timer = setInterval(() => {
        if (watch.stopped) clearInterval(timer);
        else if (!document.hidden) void watch.poll();
      }, CHANGE_POLL_MS);
    }, () => undefined);
    return () => {
      watch.stop();
      clearInterval(timer);
    };
  }, [dbId]);
}
