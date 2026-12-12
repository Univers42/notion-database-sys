/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   compareValues.ts                                   :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/05/18 21:19:17 by dlesieur          #+#    #+#             */
/*   Updated: 2026/05/18 21:19:17 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

// ─── compareValues — pure sort comparator for property values ────────────────

import { safeString } from '../../utils/safeString';
import { isEmpty } from './filterHelpers';

/**
 * Compare two property values for sorting. Empty values sort last in both
 * directions and tie with each other — returning 1 for an empty `a`
 * regardless of `b` made two empty rows each "greater" than the other.
 *
 * @param a - First value
 * @param b - Second value
 * @param direction - Sort direction ('asc' or 'desc')
 * @returns negative if a < b, 0 if equal, positive if a > b (adjusted for direction)
 */
/** An integer a double cannot hold arrives as its digits (liveJson.ts); 16 digits is
 *  where doubles stop being exact, so shorter text keeps the ordinary comparison. */
const LONG_INTEGER = /^-?\d{16,}$/;

function asInteger(value: unknown): bigint | null {
  if (typeof value === 'number') return Number.isInteger(value) ? BigInt(value) : null;
  return typeof value === 'string' && /^-?\d+$/.test(value) ? BigInt(value) : null;
}

function isLongInteger(value: unknown): boolean {
  return typeof value === 'string' && LONG_INTEGER.test(value);
}

export function compareValues(a: unknown, b: unknown, direction: 'asc' | 'desc'): number {
  const mult = direction === 'asc' ? 1 : -1;
  const aEmpty = isEmpty(a);
  const bEmpty = isEmpty(b);
  if (aEmpty || bEmpty) return Number(aEmpty) - Number(bEmpty);
  if (isLongInteger(a) || isLongInteger(b)) {
    const aInteger = asInteger(a);
    const bInteger = asInteger(b);
    if (aInteger !== null && bInteger !== null) {
      return (aInteger < bInteger ? -1 : Number(aInteger > bInteger)) * mult;
    }
  }
  const aFiniteNumber = typeof a === 'number' && Number.isFinite(a);
  const bFiniteNumber = typeof b === 'number' && Number.isFinite(b);
  if (aFiniteNumber && typeof b === 'string') {
    const bNumber = Number(b);
    if (!Number.isFinite(bNumber)) return -1;
  }
  if (bFiniteNumber && typeof a === 'string') {
    const aNumber = Number(a);
    if (!Number.isFinite(aNumber)) return 1;
  }
  if (typeof a === 'string' && typeof b === 'string') return a.localeCompare(b, undefined, { numeric: true }) * mult;
  if (typeof a === 'number' && typeof b === 'number') return (a - b) * mult;
  if (typeof a === 'boolean' && typeof b === 'boolean') return ((a ? 1 : 0) - (b ? 1 : 0)) * mult;
  if (a instanceof Date && b instanceof Date) return (a.getTime() - b.getTime()) * mult;
  return safeString(a).localeCompare(safeString(b), undefined, { numeric: true }) * mult;
}
