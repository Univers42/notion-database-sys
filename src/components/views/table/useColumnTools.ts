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

import { useMemo, useRef } from 'react';
import { hintColumns, noHints, type ColumnHints } from '../../../store/live/columnHints';
import { columnTools, type ColumnTool } from '../../../store/live/columnTool';
import { useColumnView } from '../../../store/live/useColumnView';
import type { DatabaseSchema, Page } from '../../../types/database';

const emptyTools = new Map<string, ColumnTool>();

type Frozen = { properties: DatabaseSchema['properties'] | undefined; hints: ColumnHints };

export function useColumnTools(
  database: DatabaseSchema | undefined, pages: readonly Page[],
): ReadonlyMap<string, ColumnTool> {
  const view = useColumnView(database?.id ?? '');
  const properties = database?.properties;
  const frozen = useRef<Frozen>({ properties: undefined, hints: noHints });
  // Ruling Q4: hints are read once per schema, from the first rows loaded, then frozen, so
  // an edit or a scroll never swaps a column's tool under the cursor. Raw mode reads nothing.
  // Caveat: rows loaded later do not revise the guess; a new schema object (a column added
  // or renamed) does.
  const hints = useMemo(() => {
    if (view.mode !== 'smart' || !properties) return noHints;
    if (frozen.current.properties === properties) return frozen.current.hints;
    if (!pages.length) return noHints;
    frozen.current = { properties, hints: hintColumns(properties, pages) };
    return frozen.current.hints;
  }, [view.mode, properties, pages]);
  return useMemo(() => properties ? columnTools(properties, view, hints) : emptyTools, [properties, view, hints]);
}
