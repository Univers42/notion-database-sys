/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveViewColumns.ts                                 :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/14 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/14 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * Pure column reconciliation for saved live-mount views. A view saved with
 * `visibleProperties` only cannot tell a column the user HID from a column
 * the engine ADDED after the save — both are simply absent. `knownProperties`
 * (stamped on every save by stampKnownColumns) records the schema at save
 * time, so revealNewColumns can append only the genuinely new ids to table
 * views on load. Views saved before the field existed (no `knownProperties`)
 * are returned untouched: without a save-time snapshot, revealing would
 * un-hide columns the user deliberately hid. Non-table views never gain
 * columns here — their visible set is curated, not schema-wide.
 */

import type { ViewConfig } from '../../component/types';

type Views = Record<string, ViewConfig>;

function sameIds(a: string[] | undefined, b: string[]): boolean {
  return a !== undefined && a.length === b.length && a.every((id, index) => id === b[index]);
}

/** Record the current schema on every view of this database. Views whose
 *  `knownProperties` already matches (same ids, same order) keep their object
 *  identity; when nothing changes the SAME views map is returned, so the
 *  reload-echo guard upstream still fires. */
export function stampKnownColumns(views: Views, databaseId: string, propertyIds: string[]): Views {
  let changed = false;
  const next: Views = {};
  for (const [id, view] of Object.entries(views)) {
    if (view.databaseId !== databaseId || sameIds(view.knownProperties, propertyIds)) {
      next[id] = view;
      continue;
    }
    next[id] = { ...view, knownProperties: propertyIds };
    changed = true;
  }
  return changed ? next : views;
}

function columnsToReveal(view: ViewConfig, databaseId: string, propertyIds: string[]): string[] {
  if (view.databaseId !== databaseId || view.type !== 'table' || !view.knownProperties) return [];
  const known = new Set(view.knownProperties);
  const visible = new Set(view.visibleProperties);
  return propertyIds.filter((propertyId) => !known.has(propertyId) && !visible.has(propertyId));
}

/** Append engine columns added since the save to this database's table views,
 *  in schema order, after the existing visible ones. Legacy views (no
 *  `knownProperties`), other view types and other databases keep their object
 *  identity; when nothing is revealed the SAME views map is returned. */
export function revealNewColumns(views: Views, databaseId: string, propertyIds: string[]): Views {
  let changed = false;
  const next: Views = {};
  for (const [id, view] of Object.entries(views)) {
    const revealed = columnsToReveal(view, databaseId, propertyIds);
    if (revealed.length === 0) {
      next[id] = view;
      continue;
    }
    next[id] = { ...view, visibleProperties: [...view.visibleProperties, ...revealed] };
    changed = true;
  }
  return changed ? next : views;
}
