/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   useViewGrouping.ts                                  :+:      :+:    :+:  */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/07/08 14:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/07/08 14:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

// ─── View grouping — the two display modes every groupable view shares ──────
// 'stacked'  → Notion model: groups render in place as collapsible sections
//              (collapse persists per view in settings.collapsedGroupIds).
// 'sidebar'  → GitHub Projects "Slice by": a left panel lists the group
//              values; picking one filters the view to that slice (selection
//              is session-local, not persisted).
// Timeline and calendar cannot stack their temporal layout, so grouping on
// them always behaves as 'sidebar'.

import { useState } from 'react';
import { create } from 'zustand';
import { useDatabaseStore } from '../store/dbms/hardcoded/useDatabaseStore';
import type { ViewConfig } from '../types/views';
import { isViewLocked } from '../lib/lockGuards';

/** Per-view "slice" selection (GitHub mode). null/absent → all groups. */
interface GroupSliceState {
  slices: Record<string, string | null>;
  setSlice: (viewId: string, groupId: string | null) => void;
}

export const useGroupSliceStore = create<GroupSliceState>(set => ({
  slices: {},
  setSlice: (viewId, groupId) =>
    set(s => ({ slices: { ...s.slices, [viewId]: groupId } })),
}));

/** View types that render the slice sidebar (board groups natively; table
 *  keeps its own in-table stacking). */
const SLICEABLE_TYPES = new Set(['gallery', 'list', 'feed', 'timeline', 'calendar']);

/** True when this view shows the GitHub-style slice panel. */
export function sidebarGroupingActive(view: ViewConfig | null | undefined): boolean {
  if (!view?.grouping || !SLICEABLE_TYPES.has(view.type)) return false;
  if (view.type === 'timeline' || view.type === 'calendar') return true;
  return view.settings?.groupLayout === 'sidebar';
}

/** True when this view renders Notion-style stacked sections itself. */
export function stackedGroupingActive(view: ViewConfig | null | undefined): boolean {
  return Boolean(view?.grouping) && !sidebarGroupingActive(view);
}

/** Stacked-mode helper: groups + collapse state + toggle. The collapse is saved with the
 *  view; on a locked view, whose settings take no change, it is the reader's own and lasts
 *  as long as the view stays on screen. */
export function useStackedGroups(viewId: string | null | undefined) {
  const views = useDatabaseStore(s => s.views);
  useDatabaseStore(s => s.pages); // re-render on record edits
  const getGroupedPages = useDatabaseStore(s => s.getGroupedPages);
  const updateViewSettings = useDatabaseStore(s => s.updateViewSettings);
  const view = viewId ? views[viewId] : null;
  const locked = useDatabaseStore(s => isViewLocked(view, view ? s.databases[view.databaseId] : null));
  const [folded, setFolded] = useState<{ viewId: string; ids: string[] } | null>(null);

  const saved = view?.settings?.collapsedGroupIds ?? [];
  const collapsedIds = locked && folded && folded.viewId === viewId ? folded.ids : saved;
  const collapsed = new Set(collapsedIds);
  const toggleCollapse = (groupId: string) => {
    if (!viewId) return;
    const ids = collapsed.has(groupId) ? collapsedIds.filter(id => id !== groupId) : [...collapsedIds, groupId];
    if (locked) setFolded({ viewId, ids });
    else updateViewSettings(viewId, { collapsedGroupIds: ids });
  };

  const active = stackedGroupingActive(view);
  return {
    groups: active && viewId ? getGroupedPages(viewId) : null,
    collapsed,
    toggleCollapse,
  };
}
