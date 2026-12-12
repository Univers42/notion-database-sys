/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   windowedCellText.ts                                :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { WindowCellTagKind, WindowCellValue } from '../../../store/window/windowQuery';

const numeric = /^(?:u?int\d*|integer|smallint|bigint|tinyint|decimal|numeric|real|double|float\d*|number|money)\b/i;

export function windowedCellText(value: WindowCellValue, tag: WindowCellTagKind | undefined, _type: string) {
  if (tag === 'nan') return 'NaN';
  if (tag === 'inf') return 'Infinity';
  if (tag === '-inf') return '-Infinity';
  if (value === null) return 'NULL';
  if (tag === 'bytes') return '⟨binary⟩ ' + String(value);
  if (tag === 'badutf8') return '⚠ ' + String(value);
  if (tag?.startsWith('trunc:')) return String(value) + '…';
  return String(value);
}

export function cellTitle(tag: WindowCellTagKind | undefined) {
  if (tag === 'badutf8') return 'not valid UTF-8, shown as hex';
  if (tag?.startsWith('trunc:')) return tag.slice(6) + ' bytes, cut for display';
  return undefined;
}

export function rightAligned(value: WindowCellValue, type: string, tag?: WindowCellTagKind) {
  return typeof value === 'number' || numeric.test(type) || tag === 'nan' || tag === 'inf' || tag === '-inf';
}
