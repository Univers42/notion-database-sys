/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   temporalFraction.ts                                :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/13 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/13 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

export interface FractionEditResult {
  readonly fraction: string;
  readonly cursor: number;
  readonly handled: boolean;
}

/** Step a fixed-width fractional-second digit string by +/-1 with wrap-around (no carry into seconds). */
export function stepFraction(fraction: string, delta: 1 | -1): string {
  const width = fraction.length;
  if (width === 0) return '';
  const span = 10 ** width;
  const parsed = Number.parseInt(fraction, 10);
  const current = Number.isFinite(parsed) ? parsed : 0;
  const next = (((current + delta) % span) + span) % span;
  return String(next).padStart(width, '0');
}

/** Overwrite the digit at `cursor` left-to-right, wrapping back to index 0 once full. */
export function pushFractionDigit(fraction: string, cursor: number, digit: string): FractionEditResult {
  const width = fraction.length;
  if (width === 0 || !/^[0-9]$/.test(digit)) {
    return { fraction, cursor, handled: false };
  }
  const index = cursor < 0 || cursor >= width ? 0 : cursor;
  const next = `${fraction.slice(0, index)}${digit}${fraction.slice(index + 1)}`;
  return { fraction: next, cursor: index + 1, handled: true };
}

/** Clear the last typed digit back to `0` and step the cursor left by one. */
export function backspaceFractionDigit(fraction: string, cursor: number): FractionEditResult {
  const width = fraction.length;
  if (width === 0 || cursor <= 0) {
    return { fraction, cursor: 0, handled: false };
  }
  const index = Math.min(cursor, width) - 1;
  const next = `${fraction.slice(0, index)}0${fraction.slice(index + 1)}`;
  return { fraction: next, cursor: index, handled: true };
}

/** Format a fractional-second digit string with its leading dot, or empty string when absent. */
export function formatFraction(fraction: string): string {
  return fraction ? `.${fraction}` : '';
}
