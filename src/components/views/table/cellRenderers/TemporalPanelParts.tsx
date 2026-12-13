/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   TemporalPanelParts.tsx                             :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/13 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/13 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useEffect, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { MAX_YEAR, MIN_YEAR, type CivilFields } from '../../../../store/live/civilCalendar';
import {
  monthGrid, monthLabels, pushTimeDigit, stepDayByKey, stepTimeUnit, weekdayInitials,
} from '../../../../store/live/temporalCellEdit';
import { cn } from '../../../../utils/cn';
import { TemporalFractionRow } from './TemporalFractionInput';

const MONTH_LONG = monthLabels('long');
const MONTH_SHORT = monthLabels('short');
const WEEKDAYS = weekdayInitials();

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatAriaDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

export function PanelHeader(props: Readonly<{
  year: number; month: number; pickingMonth: boolean; onToggleMonth: () => void;
  onPrevMonth: () => void; onToday: () => void; onNextMonth: () => void;
  prevDisabled: boolean; nextDisabled: boolean;
}>) {
  const { year, month, pickingMonth, onToggleMonth, onPrevMonth, onToday, onNextMonth, prevDisabled, nextDisabled } = props;
  const navBtn = 'w-6 h-6 rounded-[6px] flex items-center justify-center text-ink-muted hover:bg-hover-surface-soft hover:text-ink-body disabled:opacity-35 disabled:pointer-events-none';
  return (
    <div className={cn('flex items-center justify-between mb-1.5')}>
      <button type="button" onClick={onToggleMonth} aria-expanded={pickingMonth}
        className={cn('h-6 px-1.5 rounded-[6px] text-[13px] font-medium text-ink-body hover:bg-hover-surface-soft')}>
        {MONTH_LONG[month - 1]} {year}
      </button>
      <div className={cn('flex items-center gap-0.5')}>
        <button type="button" onClick={onPrevMonth} disabled={prevDisabled} aria-label="Previous month" className={cn(navBtn)}>
          <ChevronLeft className={cn('w-3.5 h-3.5')} />
        </button>
        <button type="button" onClick={onToday} aria-label="Today" className={cn(navBtn)}>
          <Calendar className={cn('w-3.5 h-3.5')} />
        </button>
        <button type="button" onClick={onNextMonth} disabled={nextDisabled} aria-label="Next month" className={cn(navBtn)}>
          <ChevronRight className={cn('w-3.5 h-3.5')} />
        </button>
      </div>
    </div>
  );
}

export function YearRow({
  year, onChangeYear, inputRef,
}: Readonly<{
  year: number;
  onChangeYear: (year: number) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}>) {
  const [text, setText] = useState(String(year).padStart(4, '0'));
  useEffect(() => { setText(String(year).padStart(4, '0')); }, [year]);

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value;
    if (!/^\d{0,4}$/.test(raw)) return;
    setText(raw);
    if (raw.length === 4) {
      const next = Number(raw);
      if (next >= MIN_YEAR && next <= MAX_YEAR) onChangeYear(next);
    }
  }

  function handleBlur() {
    const next = Number(text);
    if (/^\d{1,4}$/.test(text) && next >= MIN_YEAR && next <= MAX_YEAR) {
      // Only notify parent when the user actually changed the year; blurring an untouched input must not dirty the draft.
      if (next !== year) onChangeYear(next);
      setText(String(next).padStart(4, '0'));
    } else {
      setText(String(year).padStart(4, '0'));
    }
  }

  const stepBtn = 'w-6 h-6 rounded-[6px] flex items-center justify-center text-ink-muted hover:bg-hover-surface-soft hover:text-ink-body disabled:opacity-35 disabled:pointer-events-none';
  return (
    <div className={cn('flex items-center justify-between mb-1.5')}>
      <button type="button" onClick={() => onChangeYear(year - 1)} disabled={year <= MIN_YEAR} aria-label="Previous year" className={cn(stepBtn)}>
        <ChevronLeft className={cn('w-3.5 h-3.5')} />
      </button>
      <input
        ref={inputRef}
        name="temporal-year"
        type="text"
        inputMode="numeric"
        maxLength={4}
        aria-label="Year"
        value={text}
        onFocus={e => e.currentTarget.select()}
        onChange={handleChange}
        onBlur={handleBlur}
        className={cn('w-16 h-6 text-center text-[13px] font-medium tabular-nums text-ink-body bg-transparent rounded-[6px] outline-none focus:bg-hover-surface-soft focus:ring-1 ring-ring-accent')}
      />
      <button type="button" onClick={() => onChangeYear(year + 1)} disabled={year >= MAX_YEAR} aria-label="Next year" className={cn(stepBtn)}>
        <ChevronRight className={cn('w-3.5 h-3.5')} />
      </button>
    </div>
  );
}

export function MonthGrid({
  selectedMonth, focusedMonth, onSelectMonth, gridRef,
}: Readonly<{
  selectedMonth: number | null;
  focusedMonth: number;
  onSelectMonth: (month: number) => void;
  gridRef?: React.RefObject<HTMLDivElement | null>;
}>) {
  return (
    <div ref={gridRef} className={cn('grid grid-cols-3 gap-1 py-0.5')}>
      {MONTH_SHORT.map((label, idx) => {
        const month = idx + 1;
        const active = month === selectedMonth;
        const isFocused = !active && month === focusedMonth;
        return (
          <button
            key={label}
            type="button"
            data-month={month}
            tabIndex={month === focusedMonth ? 0 : -1}
            aria-pressed={active}
            onClick={() => onSelectMonth(month)}
            className={cn(
              'h-7 rounded-[6px] text-[13px] transition-colors outline-none focus-visible:ring-1 ring-ring-accent',
              active ? 'bg-accent text-white font-medium'
                : isFocused ? 'text-accent-text font-semibold ring-1 ring-ring-accent ring-inset hover:bg-hover-surface-soft'
                : 'text-ink-body hover:bg-hover-surface-soft',
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function DayGrid({
  viewYear, viewMonth, selected, hasSelection, focusedDay, today, onSelectDay, onCommitDay, onFocusDay, gridRef,
}: Readonly<{
  viewYear: number;
  viewMonth: number;
  selected: CivilFields;
  hasSelection: boolean;
  focusedDay: number;
  today: CivilFields;
  onSelectDay: (day: number) => void;
  onCommitDay: (day: number) => void;
  onFocusDay: (fields: CivilFields) => void;
  gridRef: React.RefObject<HTMLDivElement | null>;
}>) {
  const { leadingBlanks, days } = monthGrid(viewYear, viewMonth);
  const focusDay = Math.max(1, Math.min(days, focusedDay));
  const cells = Array.from({ length: 42 }, (_, idx) => {
    const d = idx - leadingBlanks + 1;
    return d >= 1 && d <= days ? d : null;
  });
  const weeks = Array.from({ length: 6 }, (_, w) => cells.slice(w * 7, w * 7 + 7));

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter') {
      const targetDay = Number((e.target as HTMLElement)?.dataset?.day);
      e.preventDefault();
      e.stopPropagation();
      onCommitDay(Number.isFinite(targetDay) && targetDay >= 1 ? targetDay : focusDay);
      return;
    }
    const next = stepDayByKey(e.key, e.shiftKey, { ...selected, year: viewYear, month: viewMonth, day: focusDay });
    if (!next) return;
    e.preventDefault();
    onFocusDay(next);
    requestAnimationFrame(() => {
      gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${next.day}"]`)?.focus();
    });
  }

  return (
    <div ref={gridRef} role="grid" onKeyDown={handleKeyDown} className={cn('select-none')}>
      <div role="row" className={cn('grid grid-cols-7 mb-0.5')}>
        {WEEKDAYS.map((d, i) => (
          <div key={i} role="columnheader" className={cn('w-8 h-5 flex items-center justify-center text-[11px] text-ink-muted')}>
            {d}
          </div>
        ))}
      </div>
      {weeks.map((week, w) => (
        <div key={w} role="row" className={cn('grid grid-cols-7')}>
          {week.map((day, dIdx) => {
            if (day === null) return <div key={`b-${w}-${dIdx}`} role="gridcell" aria-disabled="true" className={cn('w-8 h-7')} />;
            const isSelected = hasSelection && selected.year === viewYear && selected.month === viewMonth && selected.day === day;
            const isToday = today.year === viewYear && today.month === viewMonth && today.day === day;
            return (
              <div key={day} role="gridcell" aria-selected={isSelected}>
                <button
                  type="button"
                  data-day={day}
                  tabIndex={day === focusDay ? 0 : -1}
                  aria-label={formatAriaDate(viewYear, viewMonth, day)}
                  onClick={() => onSelectDay(day)}
                  className={cn(
                    'w-8 h-7 rounded-[6px] text-[13px] tabular-nums flex items-center justify-center transition-colors outline-none focus-visible:ring-1 ring-ring-accent',
                    isSelected ? 'bg-accent text-white font-medium'
                      : isToday ? 'text-accent-text font-semibold ring-1 ring-ring-accent ring-inset hover:bg-hover-surface-soft'
                      : 'text-ink-body hover:bg-hover-surface-soft',
                  )}
                >
                  {day}
                </button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function TimeUnitInput(props: Readonly<{
  value: number; max: number; label: string; name: string; onChange: (next: number) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>; nextRef?: React.RefObject<HTMLInputElement | null>;
}>) {
  const { value, max, label, name, onChange, inputRef, nextRef } = props;
  const buf = useRef('');

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      buf.current = '';
      onChange(stepTimeUnit(value, max, e.key === 'ArrowUp' ? 1 : -1));
      return;
    }
    const res = pushTimeDigit(buf.current, e.key, max);
    if (res.value === null && res.nextBuffer === buf.current && !res.advance) return;
    e.preventDefault();
    buf.current = res.nextBuffer;
    if (res.value !== null) onChange(res.value);
    if (res.advance) nextRef?.current?.focus();
  }

  return (
    <input
      ref={inputRef} name={name} type="text" inputMode="numeric" readOnly aria-label={label} value={pad2(value)}
      onFocus={() => { buf.current = ''; }} onBlur={() => { buf.current = ''; }} onKeyDown={handleKeyDown}
      className={cn('w-7 h-6 text-center text-[13px] tabular-nums text-ink-body bg-hover-surface-soft rounded-[6px] outline-none focus:ring-1 ring-ring-accent cursor-default')}
    />
  );
}

export function TimeRow(props: Readonly<{
  fields: CivilFields; showSeconds: boolean; fraction: string; zone: string;
  onChangeFields: (next: CivilFields) => void; onChangeFraction: (next: string) => void;
  hourRef?: React.RefObject<HTMLInputElement | null>;
}>) {
  const { fields, showSeconds, fraction, zone, onChangeFields, onChangeFraction, hourRef } = props;
  const minRef = useRef<HTMLInputElement>(null);
  const secRef = useRef<HTMLInputElement>(null);
  const fracRef = useRef<HTMLInputElement>(null);
  const hasFraction = showSeconds && fraction.length >= 1;
  return (
    <div className={cn('flex flex-col gap-1.5 pt-1.5 mt-1.5 border-t border-line')}>
      <div className={cn('flex items-center justify-between gap-2')}>
        <span className={cn('text-[11px] text-ink-muted')}>Time</span>
        <div className={cn('flex items-center gap-1')}>
          <TimeUnitInput name="temporal-hour" value={fields.hour} max={23} label="Hour" inputRef={hourRef} nextRef={minRef} onChange={hour => onChangeFields({ ...fields, hour })} />
          <span className={cn('text-[13px] text-ink-muted')}>:</span>
          <TimeUnitInput name="temporal-minute" value={fields.minute} max={59} label="Minute" inputRef={minRef} nextRef={showSeconds ? secRef : undefined} onChange={minute => onChangeFields({ ...fields, minute })} />
          {showSeconds && (
            <>
              <span className={cn('text-[13px] text-ink-muted')}>:</span>
              <TimeUnitInput name="temporal-second" value={fields.second} max={59} label="Second" inputRef={secRef} nextRef={hasFraction ? fracRef : undefined} onChange={second => onChangeFields({ ...fields, second })} />
            </>
          )}
          {zone && <span className={cn('text-[11px] text-ink-muted ml-0.5')}>{zone}</span>}
        </div>
      </div>
      {hasFraction && <TemporalFractionRow fraction={fraction} onChange={onChangeFraction} inputRef={fracRef} />}
    </div>
  );
}
