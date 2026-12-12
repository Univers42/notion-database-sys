/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   WindowedCellEditor.tsx                             :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useLayoutEffect, useRef } from 'react';
import type { WindowEdits } from '../../../store/window/windowEdits';

interface Props {
  edits: WindowEdits;
  identity: readonly string[];
  column: string;
  initial: string;
  close: () => void;
}

export function WindowedCellEditor(props: Props) {
  const input = useRef<HTMLInputElement>(null);
  const opened = useRef(props);
  useLayoutEffect(() => {
    const node = input.current;
    if (!node) return;
    const { edits, identity, column, close } = opened.current;
    // A single-line input strips newlines even before the user types.
    const initial = node.value;
    let finished = false;
    function finish(cancel = false) {
      if (finished || !node) return;
      finished = true;
      if (!cancel && node.value !== initial) void edits.commit({ identity, column, text: node.value });
    }
    // The grid listens for native navigation keys before React receives them.
    function key(event: KeyboardEvent) {
      event.stopPropagation();
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      finish(event.key === 'Escape');
      close();
    }
    node.addEventListener('keydown', key);
    node.focus({ preventScroll: true });
    node.select();
    return () => {
      node.removeEventListener('keydown', key);
      // Virtualization can remove the focused input without dispatching blur.
      finish();
    };
  }, []);
  return <input ref={input} name="cell-edit" aria-label={props.column} defaultValue={props.initial}
    onBlur={props.close} className="absolute inset-0 h-[34px] w-full bg-surface-primary px-2 outline outline-1" />;
}
