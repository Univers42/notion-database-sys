/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   TemporalFractionInput.tsx                          :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/13 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/13 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useRef } from 'react';
import {
  backspaceFractionDigit,
  pushFractionDigit,
  stepFraction,
} from '../../../../store/live/temporalFraction';
import { cn } from '../../../../utils/cn';

export interface TemporalFractionInputProps {
  readonly fraction: string;
  readonly onChange: (next: string) => void;
  readonly inputRef?: React.RefObject<HTMLInputElement | null>;
}

/** Fixed-width numeric input for fractional seconds, matching TimeUnitInput styling. */
export function TemporalFractionInput({
  fraction,
  onChange,
  inputRef,
}: Readonly<TemporalFractionInputProps>) {
  const cursorRef = useRef(0);

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      cursorRef.current = 0;
      onChange(stepFraction(fraction, e.key === 'ArrowUp' ? 1 : -1));
      return;
    }
    if (e.key === 'Backspace') {
      e.preventDefault();
      const res = backspaceFractionDigit(fraction, cursorRef.current);
      cursorRef.current = res.cursor;
      if (res.handled) onChange(res.fraction);
      return;
    }
    const res = pushFractionDigit(fraction, cursorRef.current, e.key);
    if (!res.handled) return;
    e.preventDefault();
    cursorRef.current = res.cursor;
    onChange(res.fraction);
  }

  return (
    <input
      ref={inputRef}
      name="temporal-fraction"
      type="text"
      inputMode="numeric"
      readOnly
      aria-label="Fraction of a second"
      value={fraction}
      onFocus={() => { cursorRef.current = 0; }}
      onBlur={() => { cursorRef.current = 0; }}
      onKeyDown={handleKeyDown}
      style={{ width: `${Math.max(2, fraction.length + 1)}ch` }}
      className={cn(
        'h-6 text-center text-[13px] tabular-nums text-ink-body bg-hover-surface-soft rounded-[6px] outline-none focus:ring-1 ring-ring-accent cursor-default',
      )}
    />
  );
}

/** Dedicated row under TimeRow so 6-7 fraction digits + zone never overflow the 252px panel. */
export function TemporalFractionRow(props: Readonly<TemporalFractionInputProps>) {
  return (
    <div className={cn('flex items-center justify-between gap-2')}>
      <span className={cn('text-[11px] text-ink-muted')}>Fraction</span>
      <div className={cn('flex items-center gap-1')}>
        <span className={cn('text-[13px] text-ink-muted')}>.</span>
        <TemporalFractionInput {...props} />
      </div>
    </div>
  );
}
