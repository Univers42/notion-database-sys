/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   TemporalPanel.tsx                                  :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/13 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/13 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { shiftCivil, type CivilFields } from '../../../../store/live/civilCalendar';
import {
  clampDay,
  placeTemporalPanel,
  todayCivil,
} from '../../../../store/live/temporalCellEdit';
import type { TextShape } from '../../../../store/live/temporalText';
import { cn } from '../../../../utils/cn';
import { DayGrid, MonthGrid, PanelHeader, TimeRow, YearRow } from './TemporalPanelParts';

const PANEL_WIDTH = 252;
const VIEWPORT_PAD = 8;
const CELL_GAP = 4;

function trapTab(e: React.KeyboardEvent, container: HTMLElement | null) {
  if (e.key !== 'Tab' || !container) return;
  const focusable = Array.from(
    container.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]'),
  );
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

export interface TemporalPanelProps {
  readonly anchorRect: DOMRect;
  readonly columnName: string;
  readonly shape: TextShape;
  readonly fields: CivilFields;
  readonly fraction: string;
  readonly hasSelection: boolean;
  readonly onChange: (next: CivilFields) => void;
  readonly onChangeFraction: (next: string) => void;
  readonly onCommit: (finalFields?: CivilFields) => void;
  readonly onCancel: () => void;
  readonly onEditAsText: () => void;
}

export function TemporalPanel({
  anchorRect, columnName, shape, fields, fraction, hasSelection, onChange, onChangeFraction, onCommit, onCancel, onEditAsText,
}: Readonly<TemporalPanelProps>) {
  const panelRef = useRef<HTMLDialogElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const monthGridRef = useRef<HTMLDivElement>(null);
  const yearRef = useRef<HTMLInputElement>(null);
  const hourRef = useRef<HTMLInputElement>(null);

  const [today] = useState(todayCivil);
  const [viewYear, setViewYear] = useState(fields.year);
  const [viewMonth, setViewMonth] = useState(fields.month);
  const [focusedDay, setFocusedDay] = useState(() => (hasSelection ? fields.day : today.day));
  const [pickingMonth, setPickingMonth] = useState(false);
  const [entered, setEntered] = useState(false);
  const [panelHeight, setPanelHeight] = useState(280);

  const parts = shape.parts;
  const hasDayGrid = parts === 'date' || parts === 'date_time';
  const hasTime = parts === 'date_time' || parts === 'time';

  useLayoutEffect(() => {
    setPanelHeight(panelRef.current?.offsetHeight ?? 280);
  }, [anchorRect, pickingMonth, parts]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const focusStateRef = useRef({
    parts,
    hasSelection,
    fields,
    todayMonth: today.month,
    viewYear,
    viewMonth,
    focusedDay,
  });
  focusStateRef.current = {
    parts,
    hasSelection,
    fields,
    todayMonth: today.month,
    viewYear,
    viewMonth,
    focusedDay,
  };

  // Focus only on mount and when switching between the day and month grids;
  // reading the rest from a ref avoids stealing focus on every keystroke.
  useEffect(() => {
    const s = focusStateRef.current;
    const targetMonth = pickingMonth ? s.viewMonth : (s.hasSelection ? s.fields.month : s.todayMonth);
    const targetDay = s.hasSelection && s.fields.year === s.viewYear && s.fields.month === s.viewMonth
      ? s.fields.day
      : s.focusedDay;
    let target: HTMLElement | null = null;
    if (s.parts === 'time') target = hourRef.current;
    else if (s.parts === 'year') target = yearRef.current;
    else if (s.parts === 'year_month' || pickingMonth) {
      target = monthGridRef.current?.querySelector<HTMLButtonElement>(`[data-month="${targetMonth}"]`) ?? null;
    } else {
      target = gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${targetDay}"]`) ?? null;
    }
    (target ?? panelRef.current)?.focus();
  }, [pickingMonth]);

  const { top, left, above } = placeTemporalPanel(
    anchorRect,
    { width: PANEL_WIDTH, height: panelHeight },
    { width: window.innerWidth, height: window.innerHeight },
    VIEWPORT_PAD,
    CELL_GAP,
  );

  function defaultFocusDay(year: number, month: number): number {
    if (hasSelection && fields.year === year && fields.month === month) return fields.day;
    if (today.year === year && today.month === month) return today.day;
    return 1;
  }

  function stepMonth(delta: number) {
    const next = shiftCivil({ ...fields, year: viewYear, month: viewMonth, day: 1 }, 'month', delta);
    if (!next) return;
    setViewYear(next.year);
    setViewMonth(next.month);
    setFocusedDay(defaultFocusDay(next.year, next.month));
  }

  function handleToday() {
    const wasPicking = pickingMonth;
    setViewYear(today.year);
    setViewMonth(today.month);
    setFocusedDay(today.day);
    setPickingMonth(false);
    onChange({ ...fields, year: today.year, month: today.month, day: today.day });
    if (!wasPicking) {
      requestAnimationFrame(() => {
        (gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${today.day}"]`) ?? panelRef.current)?.focus();
      });
    }
  }

  function handleSelectDay(day: number) {
    const next = { ...fields, year: viewYear, month: viewMonth, day };
    setFocusedDay(day);
    onChange(next);
    if (parts === 'date') onCommit(next);
  }

  function handleCommitDay(day: number) {
    const next = { ...fields, year: viewYear, month: viewMonth, day };
    setFocusedDay(day);
    onChange(next);
    onCommit(next);
  }

  function handleFocusDay(next: CivilFields) {
    setViewYear(next.year);
    setViewMonth(next.month);
    setFocusedDay(next.day);
  }

  function handleSelectMonth(month: number) {
    if (parts === 'year_month') {
      const next = clampDay({ ...fields, month });
      onChange(next);
      onCommit(next);
      return;
    }
    setViewMonth(month);
    setFocusedDay(defaultFocusDay(viewYear, month));
    setPickingMonth(false);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    e.stopPropagation();
    trapTab(e, panelRef.current);
    if (e.key === 'Escape') { e.preventDefault(); onCancel(); return; }
    if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName !== 'BUTTON') {
      e.preventDefault();
      onCommit();
    }
  }

  const prevDisabled = shiftCivil({ ...fields, year: viewYear, month: viewMonth, day: 1 }, 'month', -1) === null;
  const nextDisabled = shiftCivil({ ...fields, year: viewYear, month: viewMonth, day: 1 }, 'month', 1) === null;

  return createPortal(
    <>
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close"
        onPointerDown={e => { e.stopPropagation(); onCommit(); }}
        className={cn('fixed inset-0 z-[9998] appearance-none border-0 bg-transparent p-0 cursor-default')}
      />
      <dialog // NOSONAR
        open
        tabIndex={-1}
        ref={panelRef}
        aria-label={`Edit ${columnName}`}
        onClick={e => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        style={{
          top,
          left,
          width: PANEL_WIDTH,
          transformOrigin: above ? 'bottom left' : 'top left',
          transitionDuration: 'var(--osio-dur-fast, 160ms)',
          transitionTimingFunction: 'var(--osio-spring-snappy, cubic-bezier(0.2, 0, 0, 1))',
        }}
        className={cn(
          'fixed z-[9999] m-0 bg-surface-primary border border-line shadow-xl rounded-[10px] p-2 text-[13px] transition-[opacity,transform] outline-none',
          entered ? 'opacity-100 scale-100' : 'opacity-0 scale-[0.96] motion-reduce:scale-100',
        )}
      >
        {parts === 'year' && (
          <YearRow year={fields.year} onChangeYear={y => onChange(clampDay({ ...fields, year: y }))} inputRef={yearRef} />
        )}
        {parts === 'year_month' && (
          <>
            <YearRow year={fields.year} onChangeYear={y => onChange(clampDay({ ...fields, year: y }))} />
            <MonthGrid
              selectedMonth={hasSelection ? fields.month : null}
              focusedMonth={hasSelection ? fields.month : today.month}
              onSelectMonth={handleSelectMonth}
              gridRef={monthGridRef}
            />
          </>
        )}
        {hasDayGrid && (
          <>
            <PanelHeader
              year={viewYear} month={viewMonth} pickingMonth={pickingMonth}
              onToggleMonth={() => setPickingMonth(v => !v)}
              onPrevMonth={() => stepMonth(-1)} onToday={handleToday} onNextMonth={() => stepMonth(1)}
              prevDisabled={prevDisabled} nextDisabled={nextDisabled}
            />
            {pickingMonth ? (
              <>
                <YearRow year={viewYear} onChangeYear={setViewYear} />
                <MonthGrid
                  selectedMonth={viewMonth}
                  focusedMonth={viewMonth}
                  onSelectMonth={handleSelectMonth}
                  gridRef={monthGridRef}
                />
              </>
            ) : (
              <DayGrid
                viewYear={viewYear} viewMonth={viewMonth} selected={fields} hasSelection={hasSelection}
                focusedDay={focusedDay} today={today}
                onSelectDay={handleSelectDay} onCommitDay={handleCommitDay} onFocusDay={handleFocusDay} gridRef={gridRef}
              />
            )}
          </>
        )}
        {hasTime && (
          <TimeRow
            fields={fields} showSeconds={shape.seconds} fraction={fraction} zone={shape.zone}
            onChangeFields={onChange} onChangeFraction={onChangeFraction} hourRef={parts === 'time' ? hourRef : undefined}
          />
        )}
        <div className={cn('flex items-center justify-between pt-2 mt-1.5 border-t border-line')}>
          <button
            type="button"
            onClick={onEditAsText}
            className={cn('h-6 px-1.5 rounded-[6px] text-[12px] text-ink-muted hover:text-ink-body hover:bg-hover-surface-soft')}
          >
            Edit as text
          </button>
          <button
            type="button"
            onClick={() => onCommit()}
            className={cn('h-6 px-2.5 rounded-[6px] text-[12px] font-medium bg-accent text-white')}
          >
            Done
          </button>
        </div>
      </dialog>
    </>,
    document.body,
  );
}
