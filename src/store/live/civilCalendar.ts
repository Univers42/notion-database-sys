/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   civilCalendar.ts                                   :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

export interface CivilFields {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

export type CivilUnit = 'year' | 'month' | 'day' | 'hour' | 'minute' | 'second';

export const MIN_YEAR = 0;
export const MAX_YEAR = 9999;

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
const EPOCH_OFFSET_DAYS = 719468;
const DAYS_PER_ERA = 146097;
const SECONDS_PER_DAY = 86400;

const UNIT_SECONDS: Record<'day' | 'hour' | 'minute' | 'second', number> = {
  day: SECONDS_PER_DAY,
  hour: 3600,
  minute: 60,
  second: 1,
};

export function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function daysInMonth(year: number, month: number): number {
  if (!Number.isInteger(month) || month < 1 || month > 12) return 0;
  if (month === 2 && isLeapYear(year)) return 29;
  return DAYS_IN_MONTH[month - 1];
}

/** Days since 1970-01-01 (negative before). */
export function daysFromCivil(year: number, month: number, day: number): number {
  // Shift Jan/Feb to the end of the previous year so leap day falls at the end of the cycle.
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * DAYS_PER_ERA + doe - EPOCH_OFFSET_DAYS;
}

export function civilFromDays(days: number): { year: number; month: number; day: number } {
  const z = days + EPOCH_OFFSET_DAYS;
  const era = Math.floor(z / DAYS_PER_ERA);
  const doe = z - era * DAYS_PER_ERA;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  const year = y + (month <= 2 ? 1 : 0);
  return { year: year === 0 ? 0 : year, month, day };
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayOf(days: number): number {
  // 1970-01-01 (day 0) was a Thursday (index 3).
  return (((days + 3) % 7) + 7) % 7;
}

/** Seconds since 1970-01-01 00:00:00, reading the fields as written (no zone). */
export function secondsFromCivil(fields: CivilFields): number {
  const days = daysFromCivil(fields.year, fields.month, fields.day);
  return days * SECONDS_PER_DAY + fields.hour * 3600 + fields.minute * 60 + fields.second;
}

/** Inverse; a fractional input is floored. */
export function civilFromSeconds(seconds: number): CivilFields {
  const whole = Math.floor(seconds);
  const days = Math.floor(whole / SECONDS_PER_DAY);
  const rem = whole - days * SECONDS_PER_DAY;
  const hour = Math.floor(rem / 3600);
  const minute = Math.floor((rem - hour * 3600) / 60);
  const second = rem - hour * 3600 - minute * 60;
  const { year, month, day } = civilFromDays(days);
  return { year, month, day, hour, minute, second };
}

/** Real calendar day, hour 0-23, minute and second 0-59, year MIN_YEAR..MAX_YEAR. */
export function isValidCivil(fields: CivilFields): boolean {
  if (
    !Number.isInteger(fields.year) ||
    !Number.isInteger(fields.month) ||
    !Number.isInteger(fields.day) ||
    !Number.isInteger(fields.hour) ||
    !Number.isInteger(fields.minute) ||
    !Number.isInteger(fields.second)
  ) {
    return false;
  }
  if (fields.year < MIN_YEAR || fields.year > MAX_YEAR) return false;
  if (fields.month < 1 || fields.month > 12) return false;
  if (fields.day < 1 || fields.day > daysInMonth(fields.year, fields.month)) return false;
  return (
    fields.hour >= 0 &&
    fields.hour <= 23 &&
    fields.minute >= 0 &&
    fields.minute <= 59 &&
    fields.second >= 0 &&
    fields.second <= 59
  );
}

/** null when the result leaves MIN_YEAR..MAX_YEAR. */
export function shiftCivil(
  fields: CivilFields,
  unit: CivilUnit,
  amount: number,
): CivilFields | null {
  if (!Number.isInteger(amount)) return null;
  if (unit === 'year' || unit === 'month') {
    const deltaMonths = unit === 'year' ? amount * 12 : amount;
    const totalMonths = fields.year * 12 + (fields.month - 1) + deltaMonths;
    const year = Math.floor(totalMonths / 12);
    if (year < MIN_YEAR || year > MAX_YEAR) return null;
    const month = totalMonths - year * 12 + 1;
    const day = Math.min(fields.day, daysInMonth(year, month));
    return { ...fields, year: year === 0 ? 0 : year, month, day };
  }
  const shifted = civilFromSeconds(secondsFromCivil(fields) + amount * UNIT_SECONDS[unit]);
  if (shifted.year < MIN_YEAR || shifted.year > MAX_YEAR) return null;
  return shifted;
}
