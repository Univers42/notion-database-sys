/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   useWindowedScroll.ts                               :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { keyPosition, ROW, rowLayout, scrollBounds, wheelRows } from './windowedLayout';
import type { GridData } from './useWindowSource';

type Bounds = ReturnType<typeof scrollBounds>;

function listen(node: HTMLDivElement, initial: Bounds, update: (view: Viewport) => void) {
  const state = { bounds: initial, position: 0, forward: true, pixel: 0 };
  let frame = 0;
  let left = node.scrollLeft;
  const height = () => Math.max(0, node.clientHeight - ROW);
  function paint() {
    frame = 0;
    node.scrollTop = state.bounds.toPixel(state.position);
    state.pixel = node.scrollTop;
    left = node.scrollLeft;
    update({ position: state.position, forward: state.forward, height: height(),
      left, width: node.clientWidth });
  }
  function move(row: number) {
    const next = state.bounds.clamp(row);
    if (next !== state.position) state.forward = next > state.position;
    state.position = next;
    if (!frame) frame = requestAnimationFrame(paint);
  }
  // Native scroll events also echo rounded assignments. Preserve the fractional row on echoes.
  function scroll() {
    if (node.scrollTop !== state.pixel) move(state.bounds.toRow(node.scrollTop));
    else if (node.scrollLeft !== left) move(state.position);
  }
  const disconnect = bindInputs(node, state, height, move, scroll);
  paint();
  return {
    sync(bounds: Bounds) {
      state.bounds = bounds;
      state.position = bounds.clamp(state.position);
      node.scrollTop = bounds.toPixel(state.position);
      state.pixel = node.scrollTop;
    },
    dispose() {
      disconnect();
      cancelAnimationFrame(frame);
    },
  };
}

function bindInputs(node: HTMLDivElement, state: { position: number }, height: () => number,
  move: (row: number) => void, scroll: () => void) {
  function wheel(event: WheelEvent) {
    if (!event.deltaY || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    node.scrollLeft += event.deltaX;
    move(state.position + wheelRows(event.deltaY, event.deltaMode, height()));
  }
  function key(event: KeyboardEvent) {
    if (event.target !== node) return;
    const row = keyPosition(event.key, state.position, height());
    if (row === undefined) return;
    event.preventDefault();
    move(row);
  }
  const observer = new ResizeObserver(() => move(state.position));
  observer.observe(node);
  node.addEventListener('wheel', wheel, { passive: false });
  node.addEventListener('keydown', key);
  node.addEventListener('scroll', scroll);
  return () => {
    observer.disconnect();
    node.removeEventListener('wheel', wheel);
    node.removeEventListener('keydown', key);
    node.removeEventListener('scroll', scroll);
  };
}

const empty = { position: 0, forward: true, height: 0, left: 0, width: 0 };
type Viewport = typeof empty;

export function useWindowedScroll(data: GridData) {
  const ref = useRef<HTMLDivElement>(null);
  const control = useRef<ReturnType<typeof listen> | null>(null);
  const [view, update] = useState(empty);
  const { source, count } = data;
  const reachable = source.reachableRows();
  const rows = count?.n ?? 0;
  const exact = count?.exact ?? false;
  const bounds = useMemo(() => scrollBounds({ n: rows, exact }, reachable, view.height),
    [rows, exact, reachable, view.height]);
  const position = bounds.clamp(view.position);
  const layout = rowLayout(position, view.height);
  const start = Math.floor(position);
  const ready = source.orderState === 'ready';
  const forward = ready ? view.forward : undefined;
  const first = Math.max(0, start - (ready || view.forward ? 0 : layout.visible));
  const last = Math.min(reachable - 1, start + layout.visible * (!ready && view.forward ? 2 : 1));

  useLayoutEffect(() => {
    if (!ref.current) return;
    const controller = listen(ref.current, scrollBounds(null, 0, 0), update);
    control.current = controller;
    return controller.dispose;
  }, []);
  useLayoutEffect(() => { control.current?.sync(bounds); }, [bounds]);
  useLayoutEffect(() => {
    if (last >= first && view.height) source.ensureRange(first, last, forward);
  }, [source, first, last, forward, view.height]);

  const retry = useCallback(() => {
    source.ensureRange(first, last, forward);
    source.start();
  }, [source, first, last, forward]);
  return { ref, view, layout, spacer: bounds.height, reachable, retry };
}
