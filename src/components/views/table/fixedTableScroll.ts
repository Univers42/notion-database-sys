/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   fixedTableScroll.ts                                :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/13 19:40:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/13 19:40:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * Wheel and scroll wiring of a fixed-row-height table: the wheel is taken over
 * and committed once per frame together with the row window, so the browser
 * never paints a scrollTop whose rows are not mounted yet.
 */

export interface FixedScrollState {
  targetTop: number;
  frame: number;
  rowHeight: number;
}

export function attachFixedScroll(
  el: HTMLElement,
  s: FixedScrollState,
  applyWindow: (top: number, sync: boolean) => void,
): () => void {
  // scrollHeight, not margin + rows: the New row and the calculation footer sit
  // below the last row and a wheel must still reach them.
  const clamp = (top: number) => Math.max(0, Math.min(el.scrollHeight - el.clientHeight, top));
  const commit = () => {
    s.frame = 0;
    const top = clamp(s.targetTop);
    // Write scrollTop while layout is still clean so it does not force a
    // synchronous reflow after flushSync mutates the table rows.
    if (el.scrollTop !== top) el.scrollTop = top;
    applyWindow(top, true);
  };
  const schedule = () => {
    if (s.frame) return;
    s.targetTop = el.scrollTop;
    s.frame = requestAnimationFrame(commit);
  };
  const onWheel = (e: WheelEvent) => {
    if (!e.deltaY || e.ctrlKey || e.shiftKey || e.defaultPrevented) return;
    // A multi-line cell editor scrolls its own text.
    if (e.target instanceof Element && e.target.closest('textarea')) return;
    e.preventDefault();
    if (e.deltaX) el.scrollLeft += e.deltaX;
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= s.rowHeight;
    else if (e.deltaMode === 2) dy *= el.clientHeight;
    // A burst starts from where the table is, wherever a scrollbar drag, a key
    // or a script left it; later events of the same frame add to the target.
    schedule();
    s.targetTop = clamp(s.targetTop + dy);
  };
  // Every scroll event windows the rows, the echo of our own write included:
  // skipping "the position we wrote last" left the table blank when a scrollbar
  // drag came back to exactly that position (the bottom, most often).
  const onScroll = () => applyWindow(el.scrollTop, true);
  applyWindow(el.scrollTop, false);
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
  ro?.observe(el);
  el.addEventListener('wheel', onWheel, { passive: false });
  el.addEventListener('scroll', onScroll, { passive: true });
  return () => {
    ro?.disconnect();
    el.removeEventListener('wheel', onWheel);
    el.removeEventListener('scroll', onScroll);
    if (s.frame) { cancelAnimationFrame(s.frame); s.frame = 0; }
  };
}
