/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveSchemaConfirmModel.ts                          :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/10 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/10 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { SchemaProperty } from '../../types/database';
import type { SchemaTarget } from './liveSchemaConsent';

export function deleteDisabledReason(
  property: SchemaProperty, primaryKey: readonly string[] | undefined, engineOnly: boolean,
): string | undefined {
  if (!property.typeContract) return 'This column has no type contract.';
  if (engineOnly) return 'Only the database can change this column.';
  if (property.typeContract.auto) return 'The database generates this column.';
  if (!primaryKey) return 'The primary key is unknown.';
  if (primaryKey.includes(property.id)) return 'This column belongs to the primary key.';
  return undefined;
}

export function cancelSchemaKey(key: string): boolean {
  return key === 'Enter' || key === 'Escape';
}

export function schemaConfirmModel(target: SchemaTarget, from: string, table: string, rows?: number) {
  const count = rows === undefined ? '' : ` (${rows} rows)`;
  const defaults = { defaultButton: 'Cancel' };
  if (target.op === 'drop') return {
    ...defaults,
    title: `Delete column “${target.columnId}” from “${table}”?`,
    body: `Its value in every row${count} is deleted from the database. This cannot be undone.`,
    danger: 'Delete column',
  };
  return {
    ...defaults,
    title: `Change “${target.columnId}” from ${from} to ${target.toType}?`,
    body: 'The database converts every value or refuses the change. Values that do not fit can be cut or lost.',
    danger: 'Change type',
  };
}
