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

import { cellNumberText, compareNumberText, isCanonicalNumberText } from '../../store/live/numberText';
import { safeString } from '../../utils/safeString';
import { isEmpty } from './filterHelpers';

function compareNumberAndText(num: number, text: string, numFirst: boolean, mult: number): number | null {
  if (!Number.isFinite(num)) return null;
  if (isCanonicalNumberText(text)) {
    const numText = cellNumberText(num, true);
    if (typeof numText === 'string') {
      return compareNumberText(numFirst ? numText : text, numFirst ? text : numText) * mult;
    }
  }
  return Number.isFinite(Number(text)) ? null : (numFirst ? -1 : 1);
}

/**
 * Compare two property values for sorting. Empty values sort last in both
 * directions and tie with each other — returning 1 for an empty `a`
 * regardless of `b` made two empty rows each "greater" than the other.
 *
 * Caveat: in a text column that mixes canonical number text with other text,
 * number text orders numerically among itself and by locale collation against
 * the rest, so three such values can order inconsistently ("1.5", "1.25",
 * "1.30"); a number column is not affected.
 *
 * @param a - First value
 * @param b - Second value
 * @param direction - Sort direction ('asc' or 'desc')
 * @returns negative if a < b, 0 if equal, positive if a > b (adjusted for direction)
 */
export function compareValues(a: unknown, b: unknown, direction: 'asc' | 'desc'): number {
  const mult = direction === 'asc' ? 1 : -1;
  const aEmpty = isEmpty(a);
  const bEmpty = isEmpty(b);
  if (aEmpty || bEmpty) return Number(aEmpty) - Number(bEmpty);
  if (typeof a === 'number' && typeof b === 'number') return (a - b) * mult;
  if (typeof a === 'string' && typeof b === 'string') {
    if (isCanonicalNumberText(a) && isCanonicalNumberText(b)) {
      return compareNumberText(a, b) * mult;
    }
    return a.localeCompare(b, undefined, { numeric: true }) * mult;
  }
  if (typeof a === 'number' && typeof b === 'string') {
    const cmp = compareNumberAndText(a, b, true, mult);
    if (cmp !== null) return cmp;
  }
  if (typeof b === 'number' && typeof a === 'string') {
    const cmp = compareNumberAndText(b, a, false, mult);
    if (cmp !== null) return cmp;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') return ((a ? 1 : 0) - (b ? 1 : 0)) * mult;
  if (a instanceof Date && b instanceof Date) return (a.getTime() - b.getTime()) * mult;
  return safeString(a).localeCompare(safeString(b), undefined, { numeric: true }) * mult;
}
