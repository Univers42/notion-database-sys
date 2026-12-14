/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   InlineInput.tsx                                    :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/05/18 21:19:17 by dlesieur          #+#    #+#             */
/*   Updated: 2026/05/18 21:19:17 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   InlineInput.tsx                                     :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:37:45 by dlesieur          #+#    #+#             */
/*   Updated: 2026/04/05 10:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { acceptCapped, countChars, type TextCap } from '../../../../store/live/textCap';
import type { PropertyValue } from '../../../../types/database';
import { cn } from '../../../../utils/cn';
import { safeString } from '../../../../utils/safeString';

// autoFocus leaves a textarea's caret at 0 in Chrome, so typing after Enter
// prepended to the value. setSelectionRange throws on email/number/date inputs.
const SELECTABLE_TYPES = new Set(['textarea', 'text', 'search', 'url', 'tel', 'password']);
function focusAtEnd(el: HTMLInputElement | HTMLTextAreaElement | null) {
  if (!el) return;
  el.focus();
  if (SELECTABLE_TYPES.has(el.type)) el.setSelectionRange(el.value.length, el.value.length);
}

/** The value a blur/Enter commit sends, or undefined when the editor closed
 *  unchanged. Opening and closing without typing must never write: a NULL cell
 *  seeds the input as '' and committing it would erase the engine's NULL. */
export function inlineCommitValue(local: string, type: string, value: PropertyValue): PropertyValue | undefined {
  if (local === safeString(value)) return undefined;
  return type === 'number' ? (local ? Number(local) : null) : local;
}

type Editor = HTMLInputElement | HTMLTextAreaElement;

function useTextDraft(value: PropertyValue, cap?: TextCap | null) {
  const [local, setLocal] = useState(safeString(value));
  // Keep the accepted value intact so an IME preview cannot raise the limit.
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => { setLocal(safeString(value)); }, [value]);

  function accept(next: string) {
    if (!cap || acceptCapped(next, local, cap)) setLocal(next);
  }

  function change(e: React.ChangeEvent<Editor>) {
    const event = e.nativeEvent;
    if (cap?.hard && (preview !== null || ('isComposing' in event && event.isComposing))) {
      setPreview(e.currentTarget.value);
    } else {
      accept(e.currentTarget.value);
    }
  }

  function end(e: React.CompositionEvent<Editor>) {
    setPreview(null);
    accept(e.currentTarget.value);
  }

  return { local, text: preview ?? local, change, end };
}

function withCounter(editor: React.ReactElement, text: string, cap: TextCap, id: string) {
  const count = countChars(text);
  const over = count > cap.max;
  const color = over ? 'text-danger-text' : count >= cap.max * 0.9 ? 'text-warning-text' : 'text-ink-muted';
  return (
    <div className="relative w-full min-w-0">
      {editor}
      <span id={id} aria-live="polite"
        className={cn('pointer-events-none absolute bottom-0 right-0 text-[10px] leading-none tabular-nums', color)}>
        {count}/{cap.max}{over && !cap.hard ? ' · not enforced' : ''}
      </span>
    </div>
  );
}

// `block`: an inline-block editor sits on the text baseline and adds a
// descender gap, growing the row 35→39 px; every row below then shifts and the
// whole grid repaints on each edit open/commit (1294 paints, ~20 ms measured).
/** Inline input that buffers locally while the user types; commits on blur or
 *  Enter. `multiline` (title and text properties) renders a textarea instead: Shift+Enter
 *  inserts a newline and typing continues in the cell; plain Enter commits. */
export function InlineInput({ type = 'text', value, onChange, onStop, tableRef, className = '', placeholder = 'Empty', step, multiline = false, cap, validate, title }: Readonly<{
  type?: string; value: PropertyValue; onChange: (v: PropertyValue) => void; onStop: () => void;
  tableRef: React.RefObject<HTMLDivElement | null>; className?: string; placeholder?: string; step?: string; multiline?: boolean; cap?: TextCap | null;
  validate?: (text: string) => string | null; title?: string;
}>) {
  const { local, text, change, end } = useTextDraft(value, cap);
  const [error, setError] = useState<string | null>(null);
  const counterId = React.useId();
  const committed = useRef(false);

  const commit = useCallback(() => {
    if (committed.current) return;
    if (validate) {
      const err = validate(local);
      if (err) {
        setError(err);
        return;
      }
    }
    committed.current = true;
    const out = inlineCommitValue(local, type, value);
    if (out !== undefined) onChange(out);
    onStop();
  }, [local, type, value, onChange, onStop, validate]);

  function keyDown(e: React.KeyboardEvent<Editor>) {
    if (cap && e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !(multiline && e.shiftKey)) {
      // Claim Enter so the surrounding page editor cannot move the caret.
      e.preventDefault();
      commit();
      if (committed.current) tableRef.current?.focus();
    }
    if (e.key === 'Escape') { committed.current = true; onStop(); tableRef.current?.focus(); }
  }

  const shared = {
    name: 'cell-value', ref: focusAtEnd, value: text, placeholder, title,
    onChange: (e: React.ChangeEvent<Editor>) => { committed.current = false; setError(null); change(e); },
    onCompositionEnd: cap?.hard ? end : undefined, onBlur: commit, onKeyDown: keyDown,
    'aria-describedby': cap ? counterId : undefined,
    'aria-invalid': error ? true : undefined,
    className: cn('block w-full bg-transparent outline-none text-sm', multiline && 'resize-none', cap ? 'pr-12' : undefined, className),
  };
  // data-writing-surface: the cell's own frame already shows focus; the host's
  // keyboard ring drew a second box inside it.
  const editor = multiline
    ? <textarea {...shared} data-writing-surface rows={Math.min(text.split('\n').length, 8)} />
    : <input {...shared} data-writing-surface type={type} step={step} />;
  const field = cap ? withCounter(editor, text, cap, counterId) : editor;
  if (!error) return field;
  return (
    <div className={cn('w-full min-w-0')}>
      {field}
      <div role="alert" className={cn('text-[11px] text-danger-text mt-0.5 leading-tight')}>{error}</div>
    </div>
  );
}
