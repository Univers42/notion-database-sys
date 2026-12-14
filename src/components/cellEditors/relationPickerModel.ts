/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   relationPickerModel.ts                             :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/14 14:50:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/14 14:50:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { SchemaProperty } from '../../types/database';

/** True when a relation property holds at most one linked row (e.g. a live FK). */
export function isSingleRelation(property: Pick<SchemaProperty, 'relationConfig'>): boolean {
  return property.relationConfig?.limit === 1;
}

/** Single-row FKs can be cleared only when the underlying column is nullable. */
export function canClearRelation(property: Pick<SchemaProperty, 'nullable' | 'relationConfig'>): boolean {
  return !isSingleRelation(property) || property.nullable !== false;
}

/** Input placeholder: single-row relations pick an existing row, multi-relations link or create. */
export function relationSearchPlaceholder(
  property: Pick<SchemaProperty, 'relationConfig'>,
  targetDbName: string,
): string {
  return isSingleRelation(property)
    ? `Choose a ${targetDbName} row…`
    : 'Link or create a page…';
}

/** Next selection and whether the picker should close after picking `rid`. */
export function pickRelationValue(
  selectedIds: readonly string[],
  rid: string,
  single: boolean,
): { next: string[]; close: boolean } {
  if (single) return { next: [rid], close: true };
  const next = selectedIds.includes(rid)
    ? selectedIds.filter(id => id !== rid)
    : [...selectedIds, rid];
  return { next, close: false };
}
