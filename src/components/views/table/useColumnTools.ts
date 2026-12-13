/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   useColumnTools.ts                                  :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { useMemo } from 'react';
import { columnTools, type ColumnTool } from '../../../store/live/columnTool';
import { useColumnView } from '../../../store/live/useColumnView';
import type { DatabaseSchema } from '../../../types/database';

const emptyTools = new Map<string, ColumnTool>();

export function useColumnTools(database: DatabaseSchema | undefined): ReadonlyMap<string, ColumnTool> {
  const view = useColumnView(database?.id ?? '');
  const properties = database?.properties;
  return useMemo(() => properties ? columnTools(properties, view) : emptyTools, [properties, view]);
}
