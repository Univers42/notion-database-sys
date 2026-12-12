/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   useTimelineDatePicker.ts                           :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/04 23:14:06 by dlesieur          #+#    #+#             */
/*   Updated: 2026/04/04 23:14:06 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { useState, useMemo, useCallback, useRef, useEffect, useLayoutEffect } from 'react';
import {
  format, startOfMonth, endOfMonth, eachDayOfInterval, parse,
  isSameDay, startOfWeek, endOfWeek,
  addMonths, isValid,
} from 'date-fns';
import type { TimelineDatePickerProps, DateFormatLabel, RemindOption } from './timelineDatePickerTypes';
import { DATE_FORMATS } from './timelineDatePickerTypes';


function preserveTime(day: Date, source: Date | null): Date {
  if (!source) return day;
  const result = new Date(day);
  result.setHours(source.getHours(), source.getMinutes(), source.getSeconds(), source.getMilliseconds());
  return result;
}

export function useTimelineDatePicker(props: Readonly<TimelineDatePickerProps>) {
  const {
    anchorRect, startDate, endDate, hasEndDate,
    onChangeStart, onChangeEnd, onToggleEndDate, onClose,
    onChangeDateFormat, onToggleIncludeTime, onChangeRemind,
  } = props;

  const [currentMonth, setCurrentMonth] = useState(startDate ?? new Date());
  const [selectingEnd, setSelectingEnd] = useState(false);
  // Settings are CONTROLLED when the property supplies them (persisted); the
  // local state is the fallback for panel-only callers.
  const [localFormat, setLocalFormat] = useState<DateFormatLabel>('Full date');
  const [localIncludeTime, setLocalIncludeTime] = useState(false);
  const [localRemind, setLocalRemind] = useState<RemindOption>('None');
  const dateFormat = props.dateFormat ?? localFormat;
  const includeTime = props.includeTime ?? localIncludeTime;
  const remind = props.remind ?? localRemind;
  const setDateFormat = useCallback((v: DateFormatLabel) => {
    (onChangeDateFormat ?? setLocalFormat)(v);
  }, [onChangeDateFormat]);
  const setIncludeTime = useCallback((next: boolean) => {
    (onToggleIncludeTime ?? setLocalIncludeTime)(next);
  }, [onToggleIncludeTime]);
  const setRemind = useCallback((v: RemindOption) => {
    (onChangeRemind ?? setLocalRemind)(v);
  }, [onChangeRemind]);
  const [showFormatDropdown, setShowFormatDropdown] = useState(false);
  const [showRemindDropdown, setShowRemindDropdown] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const panelRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  /** "HH:mm" for the given date, or '' if none. */
  const timeStr = (d: Date | null): string => (d ? format(d, 'HH:mm') : '');
  /** Merge a "HH:mm" time into a base date, keeping its Y/M/D. */
  const mergeTime = useCallback((base: Date | null, hhmm: string): Date | null => {
    const [h, m] = hhmm.split(':').map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    const d = new Date(base ?? new Date());
    d.setHours(h, m, base?.getSeconds() ?? 0, base?.getMilliseconds() ?? 0);
    return d;
  }, []);
  const handleStartTimeChange = useCallback((hhmm: string) => {
    const merged = mergeTime(startDate, hhmm);
    if (merged) onChangeStart(merged);
  }, [startDate, mergeTime, onChangeStart]);
  const handleEndTimeChange = useCallback((hhmm: string) => {
    const merged = mergeTime(endDate ?? startDate, hhmm);
    if (merged) onChangeEnd(merged);
  }, [endDate, startDate, mergeTime, onChangeEnd]);

  // Measured before paint, and again when the end date or time rows change it.
  const [panelHeight, setPanelHeight] = useState(0);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return undefined;
    setPanelHeight(panel.offsetHeight);
    const observer = new ResizeObserver(() => setPanelHeight(panel.offsetHeight));
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  // Below the anchor when the panel fits there, else above it, growing upward
  // from the anchor. It used to clamp its top into the window instead, which
  // slid it up over the very cell it edits whenever the room below was short.
  // Only a window too short for either side still lets it cover the anchor.
  const style = useMemo(() => {
    const left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - 300));
    if (window.innerHeight - anchorRect.bottom - 12 >= panelHeight) return { top: anchorRect.bottom + 4, left };
    if (anchorRect.top - 12 >= panelHeight) return { bottom: window.innerHeight - anchorRect.top + 4, left };
    return { top: Math.max(8, window.innerHeight - panelHeight - 8), left };
  }, [anchorRect, panelHeight]);

  useEffect(() => {
    const d = selectingEnd ? endDate : startDate;
    if (d) {
      setInputValue(format(d, 'MMM d, yyyy'));
    } else {
      setInputValue('');
    }
  }, [startDate, endDate, selectingEnd]);


  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // One Escape closes one layer. Let through, it reached the table under
        // the picker, which read it as "leave the grid" and dropped the cell
        // selection the picker had just handed focus back to.
        e.stopPropagation();
        if (showFormatDropdown) setShowFormatDropdown(false);
        else if (showRemindDropdown) setShowRemindDropdown(false);
        else onClose();
      }
    };
    // Capture phase: the panel stopPropagation()s bubbling keys (so typing never
    // leaks to the grid), which would starve a bubble listener whenever the
    // input has focus — Escape must close regardless of focus.
    document.addEventListener('keydown', handler, true);
    return () => document.removeEventListener('keydown', handler, true);
  }, [onClose, showFormatDropdown, showRemindDropdown]);


  const monthStart = startOfMonth(currentMonth);
  const monthEnd = endOfMonth(currentMonth);
  const calStart = startOfWeek(monthStart, { weekStartsOn: 1 });
  const calEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
  const allDays = eachDayOfInterval({ start: calStart, end: calEnd });
  // Always show 6 weeks (42 cells) for consistent sizing
  const calDays = allDays.length < 42
    ? [
        ...allDays,
        ...eachDayOfInterval({
          start: addMonths(calEnd, 0),
          end: new Date(calEnd.getTime() + (42 - allDays.length) * 86400000),
        }).slice(1, 42 - allDays.length + 1),
      ]
    : allDays.slice(0, 42);

  const handleDayClick = useCallback(
    (day: Date) => {
      if (selectingEnd && hasEndDate) {
        onChangeEnd(preserveTime(day, includeTime ? endDate : null));
        setSelectingEnd(false);
      } else {
        onChangeStart(preserveTime(day, includeTime ? startDate : null));
        if (hasEndDate) setSelectingEnd(true);
      }
    },
    [selectingEnd, hasEndDate, onChangeStart, onChangeEnd, includeTime, startDate, endDate],
  );

  const inRange = useCallback(
    (day: Date): boolean => {
      if (!hasEndDate || !startDate || !endDate) return false;
      return day > startDate && day < endDate;
    },
    [hasEndDate, startDate, endDate],
  );

  const isStart = useCallback(
    (day: Date): boolean => (startDate ? isSameDay(day, startDate) : false),
    [startDate],
  );

  const isEnd = useCallback(
    (day: Date): boolean =>
      hasEndDate && endDate ? isSameDay(day, endDate) : false,
    [hasEndDate, endDate],
  );


  const handleInputSubmit = useCallback(() => {
    if (!inputValue.trim()) return;
    const parsed = parse(inputValue, 'MMM d, yyyy', new Date());
    if (isValid(parsed)) {
      if (selectingEnd && hasEndDate) {
        onChangeEnd(preserveTime(parsed, includeTime ? endDate : null));
      } else {
        onChangeStart(preserveTime(parsed, includeTime ? startDate : null));
      }
      setCurrentMonth(parsed);
    }
  }, [inputValue, selectingEnd, hasEndDate, onChangeStart, onChangeEnd, includeTime, startDate, endDate]);


  const handleToggleEnd = useCallback(() => {
    const next = !hasEndDate;
    onToggleEndDate(next);
    if (!next) onChangeEnd(null);
    setSelectingEnd(false);
  }, [hasEndDate, onToggleEndDate, onChangeEnd]);

  const activeFmt = DATE_FORMATS.find(f => f.label === dateFormat) ?? DATE_FORMATS[0];


  const _formatDate = useCallback(
    (d: Date | null): string => {
      if (!d) return '';
      if (activeFmt.fmt === 'relative') {
        const today = new Date();
        const diff = Math.round((d.getTime() - today.getTime()) / 86400000);
        if (diff === 0) return 'Today';
        if (diff === 1) return 'Tomorrow';
        if (diff === -1) return 'Yesterday';
        return format(d, 'MMM d, yyyy');
      }
      return format(d, activeFmt.fmt);
    },
    [activeFmt],
  );


  return {
    currentMonth, setCurrentMonth,
    selectingEnd,
    dateFormat, setDateFormat,
    includeTime, setIncludeTime,
    remind, setRemind,
    showFormatDropdown, setShowFormatDropdown,
    showRemindDropdown, setShowRemindDropdown,
    inputValue, setInputValue,
    panelRef, inputRef,
    style, calDays,
    handleDayClick, inRange, isStart, isEnd,
    handleInputSubmit, handleToggleEnd,
    activeFmt, _formatDate,
    startTime: timeStr(startDate), endTime: timeStr(endDate),
    handleStartTimeChange, handleEndTimeChange,
  };
}
