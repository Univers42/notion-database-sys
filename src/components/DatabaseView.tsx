/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   DatabaseView.tsx                                   :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:39:15 by dlesieur          #+#    #+#             */
/*   Updated: 2026/04/04 22:31:03 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useDatabaseStore } from '../store/dbms/hardcoded/useDatabaseStore';
import { useActiveViewId, DatabaseScopeProvider } from '../hooks/useDatabaseScope';
import { ErrorBoundary } from './ErrorBoundary';
import { ViewSlideStage } from './ViewSlideStage';
import { GroupSidebar } from './views/shared/GroupSidebar';
import { sidebarGroupingActive } from '../hooks/useViewGrouping';
import { orderedDatabaseViews } from '../lib/viewOrder';
import type { ViewConfig, ViewType } from '../types/database';

import { liveWindowRegistry } from '../store/live/liveWindowRegistry';
import { announcePartialView } from '../store/live/livePreloadNotice';
import { planWindowQuery } from '../store/window/liveWindowQuery';
import { WindowedTable } from './views/windowed/WindowedTable';
import { TableView } from './views/table/TableView';
import { BoardView } from './views/board/BoardView';
import { CalendarView } from './views/calendar/CalendarView';
import { TimelineView } from './views/timeline/TimelineView';
import { useDateReminders } from './views/timeline/useDateReminders';
import { ListView } from './views/list/ListView';
import { GalleryView } from './views/gallery/GalleryView';
import { ChartView } from './views/chart/ChartView';
import { DashboardView } from './views/dashboard/DashboardView';
import { FeedView } from './views/feed/FeedView';
import { MapView } from './views/map/MapView';
import { FileText } from 'lucide-react';
import { cn } from '../utils/cn';

const VIEW_COMPONENTS: Record<ViewType, React.ComponentType> = {
  table: TableView,
  board: BoardView,
  calendar: CalendarView,
  timeline: TimelineView,
  list: ListView,
  gallery: GalleryView,
  chart: ChartView,
  dashboard: DashboardView,
  feed: FeedView,
  map: MapView,
};

function LivePane({ view, active }: { view: ViewConfig; active: boolean }) {
  const { databaseId: id, filters, sorts, filterConjunction } = view;
  const mount = useSyncExternalStore(liveWindowRegistry.subscribe, () => liveWindowRegistry.get(id));
  const total = useSyncExternalStore(liveWindowRegistry.subscribe, () => liveWindowRegistry.editingTotal(id));
  const search = useDatabaseStore(state => mount ? state.searchQuery : '');
  const properties = useDatabaseStore(state => mount && state.databases[id]?.properties);
  const table = view.type === 'table';
  const eligible = table && !view.grouping;
  const plan = useMemo(() => eligible && properties
    ? planWindowQuery({ filters, sorts, search, properties, filterConjunction })
    : undefined, [eligible, filters, sorts, search, properties, filterConjunction]);
  const partial = !plan || plan.clientSide.length > 0;
  useEffect(() => {
    if (active && mount && partial && !total) announcePartialView(mount);
  }, [active, mount, partial, total]);

  if (mount && table && total) return <TableView editingTotal={total} />;
  if (mount && plan && !partial) return <WindowedTable id={id} mount={mount} plan={plan} />;
  const Pane = VIEW_COMPONENTS[view.type];
  return <Pane />;
}

/** Props for {@link DatabaseView}. */
export interface DatabaseViewProps {
  /** Override: render this specific view instead of the global active one */
  viewId?: string;
  /** Compact mode for inline embeds (limits height, hides some chrome) */
  compact?: boolean;
}

/** Resolves the active view and renders the appropriate view component (Table, Board, etc.). */
export function DatabaseView({ viewId, compact = false }: Readonly<DatabaseViewProps>) {
  // If a viewId override is provided, scope it via context.
  // Otherwise, use the global activeViewId (from context or store).
  const globalViewId = useActiveViewId();
  const resolvedViewId = viewId ?? globalViewId;
  const views = useDatabaseStore(s => s.views);
  const databases = useDatabaseStore(s => s.databases);
  // Best-effort in-session reminders for date properties (panel "Remind").
  useDateReminders();

  const view = resolvedViewId ? views[resolvedViewId] : null;

  // Position of the active view among its database's views (same order the
  // header tabs render in) — the slide direction is the sign of its change.
  const orderIndex = useMemo(() => {
    if (!view) return 0;
    const ids = orderedDatabaseViews(views, view.databaseId, databases[view.databaseId]?.viewOrder).map(v => v.id);
    const i = ids.indexOf(resolvedViewId ?? '');
    return i < 0 ? 0 : i;
  }, [views, databases, view, resolvedViewId]);

  if (!view || !VIEW_COMPONENTS[view.type]) {
    return <EmptyDatabaseState />;
  }

  // Renders one view's body, scoped so an outgoing pane keeps showing its own
  // view while a new one slides in.
  const renderPane = (paneViewId: string): React.ReactNode => {
    const paneView = views[paneViewId];
    if (!paneView || !VIEW_COMPONENTS[paneView.type]) return null;
    // Keyed by view: a compact embed renders every view in one slot, so two views
    // of the same type shared one component and its state (a group collapsed in
    // one table stayed collapsed in the other).
    const body = (
      <DatabaseScopeProvider key={paneViewId} value={paneViewId}>
        <ErrorBoundary>
          <LivePane view={paneView} active={paneViewId === resolvedViewId} />
        </ErrorBoundary>
      </DatabaseScopeProvider>
    );
    // GitHub-mode grouping: the slice panel rides LEFT of the view body;
    // useViewPages applies the selected slice inside the view itself.
    if (sidebarGroupingActive(paneView)) {
      return (
        <div className={cn('flex-1 flex min-h-0 h-full')}>
          <GroupSidebar viewId={paneViewId} />
          <div className={cn('flex-1 min-w-0 flex flex-col min-h-0')}>{body}</div>
        </div>
      );
    }
    return body;
  };

  // Inline/compact embeds flow with the page, so their stage sizes to content.
  if (compact) {
    return (
      <div className={cn('database-view-compact')}>
        <ViewSlideStage viewId={resolvedViewId ?? ''} orderIndex={orderIndex} renderPane={renderPane} flow />
      </div>
    );
  }

  return <ViewSlideStage viewId={resolvedViewId ?? ''} orderIndex={orderIndex} renderPane={renderPane} />;
}

function EmptyDatabaseState() {
  return (
    <div className={cn("flex-1 flex items-center justify-center p-8")}>
      <div className={cn("text-center text-ink-muted max-w-sm")}>
        <FileText className={cn("w-12 h-12 mx-auto mb-3 text-ink-disabled")} />
        <h3 className={cn("text-lg font-semibold text-ink-body-light mb-2")}>No view selected</h3>
        <p className={cn("text-sm")}>Select a database and view from the sidebar to get started.</p>
      </div>
    </div>
  );
}
