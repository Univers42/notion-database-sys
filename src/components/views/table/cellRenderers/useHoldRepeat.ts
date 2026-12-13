/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   useHoldRepeat.ts                                   :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/05/18 21:19:17 by dlesieur          #+#    #+#             */
/*   Updated: 2026/05/18 21:19:17 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { useCallback, useLayoutEffect, useRef, type PointerEvent } from 'react';

// Caveat: These timings are a feel choice and may differ from native repeat settings.
const HOLD_DELAY_MS = 400;
const REPEAT_MS = 60;

export function startHoldRepeat(step: () => boolean): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function tick() {
    if (step()) timer = setTimeout(tick, REPEAT_MS);
  }
  if (step()) timer = setTimeout(tick, HOLD_DELAY_MS);
  return () => clearTimeout(timer);
}

export function useHoldRepeat(step: () => boolean) {
  const latest = useRef(step);
  const cancel = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => { latest.current = step; });

  const stop = useCallback(function stopHold() {
    cancel.current?.();
    cancel.current = undefined;
    window.removeEventListener('blur', stopHold, true);
  }, []);
  useLayoutEffect(() => stop, [stop]);

  function onPointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    stop();
    // Implicit touch capture would suppress pointerleave.
    const button = event.currentTarget;
    if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId);
    window.addEventListener('blur', stop, true);
    cancel.current = startHoldRepeat(() => latest.current());
  }

  return { onPointerDown, onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop, onBlur: stop };
}
