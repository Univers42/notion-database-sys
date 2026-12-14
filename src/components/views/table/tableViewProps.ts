/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   tableViewProps.ts                                  :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/05 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/10/26 15:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

// Pure column-list derivations for the table view (no hooks): which properties
// are visible, hidden, and matching the column-search box. Extracted from
// useTableViewState so the hook keeps only state/wiring; the useMemo callers
// pass the same inputs and dependency arrays as before.

import type { DatabaseSchema, SchemaProperty, ViewConfig } from '../../../types/database';

/** The view's visible columns in view order, dropping ids the schema lacks. */
export function visibleTableProps(view: ViewConfig | null, database: DatabaseSchema | null): SchemaProperty[] {
  return (view && database) ? view.visibleProperties.map(id => database.properties[id]).filter(Boolean) : [];
}

/** Every column the database defines (empty when there is no database). */
export function allTableProps(database: DatabaseSchema | null): SchemaProperty[] {
  return database ? Object.values(database.properties) : [];
}

/** Columns the view hides — every column when there is no view. */
export function hiddenTableProps(allProps: SchemaProperty[], view: ViewConfig | null): SchemaProperty[] {
  return allProps.filter(p => view ? !view.visibleProperties.includes(p.id) : true);
}

/** Case-insensitive name match for the column-search box. */
export function filterPropsByQuery(props: SchemaProperty[], searchQuery: string): SchemaProperty[] {
  return props.filter(p => p.name.toLowerCase().includes(searchQuery.toLowerCase()));
}
