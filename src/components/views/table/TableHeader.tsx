/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   TableHeader.tsx                                    :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:38:48 by dlesieur          #+#    #+#             */
/*   Updated: 2026/10/26 15:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React from 'react';
import { createPortal } from 'react-dom';
import { columnToolBadge, describeColumnTool, type ColumnTool } from '../../../store/live/columnTool';
import { useStoreApi } from '../../../store/dbms/hardcoded/useDatabaseStore';
import type { SchemaProperty, PropertyType } from '../../../types/database';
import { CURSORS } from '../../ui/cursors';
import { PropIcon } from '../../../constants/propertyIcons';
import {
  ChevronDown, MoreHorizontal, EyeOff, Plus,
  GripVertical, Eye, Search,
} from 'lucide-react';
import * as Popover from '@radix-ui/react-popover';
import { AddPropertyPanel, ADD_PANEL_WIDTH, SENTIMENT_OPTIONS } from './AddPropertyPanel';
import { MIN_COL_WIDTH } from './useColumnResize';
import { anchoredPanelFrame, type AnchoredFrame } from '../../../utils/geometry';
import { cn } from '../../../utils/cn';

interface TableHeaderProps {
  tools: ReadonlyMap<string, ColumnTool>;
  visibleProps: SchemaProperty[];
  showRowNumbers: boolean;
  showVerticalLines: boolean;
  getColWidth: (propId: string) => number;
  resizingCol: string | null;
  handleResizeStart: (e: React.MouseEvent, propId: string) => void;
  dragColId: string | null;
  setDragColId: (id: string | null) => void;
  viewId: string;
  databaseId: string;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  filteredVisible: SchemaProperty[];
  filteredHidden: SchemaProperty[];
  onHeaderClick: (e: React.MouseEvent, prop: SchemaProperty) => void;
  /** Notion parity: a freshly added property opens its config panel to rename. */
  onPropertyCreated?: (prop: SchemaProperty, position: { top: number; left: number }) => void;
}

/** Renders the table header with column controls, drag reordering, resize handles, and property management. */
export const TableHeader = React.memo(function TableHeader({
  tools, visibleProps, showRowNumbers, showVerticalLines, getColWidth,
  resizingCol, handleResizeStart, dragColId, setDragColId,
  viewId, databaseId, searchQuery, setSearchQuery,
  filteredVisible, filteredHidden, onHeaderClick, onPropertyCreated,
}: Readonly<TableHeaderProps>) {
  const storeApi = useStoreApi();
  const { addProperty, togglePropertyVisibility, hideAllProperties } = storeApi.getState();
  const [addPanel, setAddPanel] = React.useState<AnchoredFrame | null>(null);
  const addBtnRef = React.useRef<HTMLButtonElement>(null);

  // Notion parity: the panel hangs under the + itself, extending right into
  // the free space past the last column; near the window's right edge it
  // aligns its right edge with the + instead.
  const openAddPanel = () => {
    const btn = addBtnRef.current;
    if (!btn) return;
    setAddPanel(anchoredPanelFrame(btn.getBoundingClientRect(), ADD_PANEL_WIDTH,
      { width: window.innerWidth, height: window.innerHeight }, 'start'));
  };

  const handleAddProperty = (label: string, type: PropertyType) => {
    const newPropId = addProperty(databaseId, label, type);
    setAddPanel(null);
    const rect = addBtnRef.current?.getBoundingClientRect();
    // Read the fresh property from the store — render-scope snapshots predate it.
    const prop = storeApi.getState().databases[databaseId]?.properties[newPropId];
    if (prop && rect) {
      onPropertyCreated?.(prop, { top: rect.bottom + 4, left: rect.left });
    }
  };

  /** One entry, one configured column: a select with the three closed labels
   *  and the title as its source text (the source picker can change it). */
  const handleAddSentiment = () => {
    const newPropId = addProperty(databaseId, 'Sentiment', 'select');
    const state = storeApi.getState();
    const database = state.databases[databaseId];
    const titlePropertyId = database?.titlePropertyId;
    state.updateProperty(databaseId, newPropId, {
      options: SENTIMENT_OPTIONS,
      autofill: { kind: 'sentiment', sourcePropertyIds: titlePropertyId ? [titlePropertyId] : [] },
    });
    setAddPanel(null);
    const rect = addBtnRef.current?.getBoundingClientRect();
    const prop = storeApi.getState().databases[databaseId]?.properties[newPropId];
    if (prop && rect) {
      onPropertyCreated?.(prop, { top: rect.bottom + 4, left: rect.left });
    }
  };

  return (
    <thead role="rowgroup" className={cn("sticky top-0 z-30")}>
      <tr role="row" className={cn("bg-surface-secondary [&>th]:border-b [&>th]:border-line")}>
        {showRowNumbers && (
          <th role="columnheader" className={cn("w-10 min-w-10 px-2 py-2 text-xs font-medium text-ink-muted border-r border-line bg-surface-secondary text-center")}>#</th>
        )}
        {visibleProps.map(prop => {
          const tool = tools.get(prop.id);
          const badge = tool ? columnToolBadge(tool) : '';
          // A resize drag rewrites this width in place through data-col (useColumnResize).
          const width = `${getColWidth(prop.id)}px`;
          return (
          <th key={prop.id} data-col={prop.id} role="columnheader"
            className={cn(`px-3 py-2 text-xs font-medium text-ink-secondary ${showVerticalLines ? 'border-r' : ''} border-line bg-surface-secondary group relative select-none transition-opacity ${dragColId === prop.id ? 'opacity-40' : ''}`)}
            style={{ width, minWidth: width, maxWidth: width, cursor: CURSORS.grab }}
            draggable
            onDragStart={e => { setDragColId(prop.id); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'; }}
            onDragEnd={() => setDragColId(null)}
            onDragOver={e => {
              // Live reorder (Notion parity): crossing a header's midpoint slides
              // the dragged column there immediately — the drag SHOWS its
              // consequence instead of committing invisibly on drop. Store write
              // only when the order actually changes (cheap per dragover).
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
              if (!dragColId || dragColId === prop.id) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const after = e.clientX > rect.left + rect.width / 2;
              const state = storeApi.getState();
              const order = state.views[viewId].visibleProperties;
              const without = order.filter(id => id !== dragColId);
              const hoverIdx = without.indexOf(prop.id);
              if (hoverIdx < 0) return;
              const next = [...without];
              next.splice(hoverIdx + (after ? 1 : 0), 0, dragColId);
              if (next.join(' ') !== order.join(' ')) state.reorderProperties(viewId, next);
            }}
            onDrop={e => { e.preventDefault(); setDragColId(null); }}>
            <button
              onClick={(e) => onHeaderClick(e, prop)}
              className={cn("flex items-center justify-between w-full hover:bg-hover-surface2 px-1 py-0.5 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--osio-focus-ring-color)]")}>
              <div className={cn("flex items-center gap-1.5", badge && "min-w-0")}>
                <PropIcon type={prop.type} className={cn("w-3.5 h-3.5 text-ink-muted")} />
                <span className={cn("truncate")}>{prop.name}</span>
                {tool && badge && (
                  <span className={cn("max-w-[40%] truncate font-mono text-[10px] text-ink-muted [flex-shrink:4]")}
                    title={describeColumnTool(tool)}>
                    {badge}
                  </span>
                )}
              </div>
              <ChevronDown className={cn("w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity text-ink-muted shrink-0")} />
            </button>
            <div // NOSONAR - custom resize separator
              role="separator" tabIndex={0} aria-label={`Resize ${prop.name} column`}
              aria-orientation="vertical" aria-valuemin={MIN_COL_WIDTH} aria-valuemax={600}
              onKeyDown={e => {
                const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
                if (!step) return;
                e.preventDefault();
                const current = storeApi.getState().views[viewId]?.settings?.columnWidths;
                const width = Math.min(600, Math.max(MIN_COL_WIDTH, getColWidth(prop.id) + step));
                storeApi.getState().updateViewSettings(viewId, { columnWidths: { ...current, [prop.id]: width } });
              }}
              aria-valuenow={Math.min(600, Math.max(MIN_COL_WIDTH, Math.round(getColWidth(prop.id))))}
              className={cn(`absolute top-0 right-0 w-1 h-full hover:bg-hover-accent-subtle transition-colors ${resizingCol === prop.id ? 'bg-accent' : ''}`)} // NOSONAR - resize separator needs tabIndex
              style={{ cursor: CURSORS.colResize }}
              onMouseDown={e => handleResizeStart(e, prop.id)} />
          </th>
          );
        })}
        <th role="columnheader" className={cn("w-10 px-2 py-2 border-line text-center bg-surface-secondary")}>
          <button ref={addBtnRef} onClick={openAddPanel} aria-label="Add property" className={cn("mx-auto flex h-6 w-6 min-h-[24px] min-w-[24px] items-center justify-center rounded text-ink-muted hover:bg-hover-surface3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--osio-focus-ring-color)] transition-colors")}><Plus className={cn("w-4 h-4")} /></button>
          {addPanel && createPortal(
            <>
              <button type="button" className={cn("fixed inset-0 z-40 appearance-none border-0 bg-transparent p-0 cursor-default")} onPointerDown={() => setAddPanel(null)} tabIndex={-1} aria-label="Close" />
              <div data-testid="add-property-panel" role="dialog" aria-label="Select type"
                className={cn("odb-pop-in fixed z-50 flex flex-col bg-surface-primary rounded-[10px] shadow-xl border border-line overflow-hidden")}
                style={{ top: addPanel.top, bottom: addPanel.bottom, left: addPanel.left, width: ADD_PANEL_WIDTH, maxHeight: addPanel.maxHeight }}
                onKeyDown={e => { if (e.key === 'Escape') setAddPanel(null); }}>
                <AddPropertyPanel onPick={handleAddProperty} onPickSentiment={handleAddSentiment} />
              </div>
            </>,
            document.body,
          )}
        </th>
        {/* w-full: this last column takes the table's slack. Without it the
            min-w-full table stretched the property columns past their set
            widths, so a resize edge lagged the pointer (+24 px for +80 px). */}
        <th role="columnheader" className={cn("min-w-10 px-2 py-2 text-left bg-surface-secondary")}>
          <Popover.Root>
            <Popover.Trigger asChild>
              <button aria-label="Column options" className={cn("flex h-6 w-6 min-h-[24px] min-w-[24px] items-center justify-center rounded text-ink-muted hover:bg-hover-surface3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--osio-focus-ring-color)] transition-colors")}><MoreHorizontal className={cn("w-4 h-4")} /></button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="end" className={cn("w-64 bg-surface-primary rounded-lg shadow-xl border border-line p-2 text-sm z-50")}>
                <div className={cn("relative mb-2")}>
                  <Search className={cn("w-4 h-4 absolute left-2 top-2 text-ink-muted")} />
                  <input name="search-properties" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} aria-label="Search properties"
                    className={cn("w-full bg-surface-secondary rounded-md pl-8 pr-2 py-1.5 outline-none focus:ring-1 ring-ring-accent text-sm")} placeholder="Search properties..." />
                </div>
                <div className={cn("max-h-64 overflow-y-auto")}>
                  {filteredVisible.length > 0 && (
                    <div className={cn("mb-2")}>
                      <div className={cn("flex justify-between items-center px-2 py-1 text-xs text-ink-muted font-medium")}>
                        <span>Shown in table</span>
                        <button onClick={() => hideAllProperties(viewId)} className={cn("hover:text-hover-text-strong")}>Hide all</button>
                      </div>
                      {filteredVisible.map(p => (
                        <div key={p.id} className={cn("flex items-center justify-between px-2 py-1.5 hover:bg-hover-surface rounded group")}>
                          <div className={cn("flex items-center gap-2 overflow-hidden")}>
                            <GripVertical className={cn("w-3.5 h-3.5 text-ink-disabled opacity-0 group-hover:opacity-100 cursor-grab shrink-0")} />
                            <PropIcon type={p.type} className={cn("w-3.5 h-3.5 text-ink-muted shrink-0")} />
                            <span className={cn("truncate text-ink-body")}>{p.name}</span>
                          </div>
                          <button aria-label={`Hide ${p.name}`} onClick={() => togglePropertyVisibility(viewId, p.id)} className={cn("shrink-0 ml-2")}>
                            <Eye className={cn("w-4 h-4 text-accent-text-soft hover:text-hover-accent-text-bold")} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {filteredHidden.length > 0 && (
                    <div>
                      <div className={cn("px-2 py-1 text-xs text-ink-muted font-medium")}>Hidden in table</div>
                      {filteredHidden.map(p => (
                        <div key={p.id} className={cn("flex items-center justify-between px-2 py-1.5 hover:bg-hover-surface rounded group")}>
                          <div className={cn("flex items-center gap-2 overflow-hidden")}>
                            <GripVertical className={cn("w-3.5 h-3.5 text-ink-disabled opacity-0 group-hover:opacity-100 cursor-grab shrink-0")} />
                            <PropIcon type={p.type} className={cn("w-3.5 h-3.5 text-ink-muted shrink-0")} />
                            <span className={cn("truncate text-ink-body")}>{p.name}</span>
                          </div>
                          <button aria-label={`Show ${p.name}`} onClick={() => togglePropertyVisibility(viewId, p.id)} className={cn("shrink-0 ml-2")}>
                            <EyeOff className={cn("w-4 h-4 text-ink-muted hover:text-hover-text-strong")} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </th>
      </tr>
    </thead>
  );
});
