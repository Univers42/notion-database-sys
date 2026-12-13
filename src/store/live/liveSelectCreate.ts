/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveSelectCreate.ts                                :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { SchemaProperty } from '../../types/database';
import { mysqlSetValues } from './liveTagColumns';
import { parseLiveDatabaseId } from './liveTypes';

export function liveSelectCreate(
  property: SchemaProperty,
  databaseId: string,
): 'local' | 'closed' | 'open' {
  if (!parseLiveDatabaseId(databaseId)) return 'local';

  const { nativeType, typeContract } = property;
  if (typeContract?.family === 'enum' || mysqlSetValues(nativeType)) return 'closed';
  if (property.type === 'multi_select') return 'open';

  // Caveat: mapLiveColumn drops normalized_type. An unfamiliar text alias without
  // a contract stays closed because it could be a named PostgreSQL enum.
  const text = /^(?:(?:tiny|medium|long)?text|(?:var)?char|character(?: varying)?|jsonb?)(?:\(\d+\))?$/i;
  return typeContract?.family === 'text' || text.test(nativeType?.trim() ?? '') ? 'open' : 'closed';
}
