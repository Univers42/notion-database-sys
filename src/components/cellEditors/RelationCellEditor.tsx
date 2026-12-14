/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   RelationCellEditor.tsx                             :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:36:03 by dlesieur          #+#    #+#             */
/*   Updated: 2026/04/04 13:36:40 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useState, useMemo } from 'react';
import { useDatabaseStore } from '../../store/dbms/hardcoded/useDatabaseStore';
import type { SchemaProperty, PropertyValue } from '../../types/database';
import { X, Search, ArrowUpRight, ExternalLink, CheckCircle2 } from 'lucide-react';
import { CellPortal } from './CellPortal';
import {
  canClearRelation,
  isSingleRelation,
  pickRelationValue,
  relationSearchPlaceholder,
} from './relationPickerModel';
import { useListHighlight } from '../../hooks/useListHighlight';
import { cn } from '../../utils/cn';

interface RelationCellEditorProps {
  property: SchemaProperty;
  value: PropertyValue;
  pageId: string;
  databaseId: string;
  onUpdate: (v: PropertyValue) => void;
  onClose: () => void;
  /** Opens a related page — Ctrl/Cmd+Enter on the highlighted row, or a chip. */
  onOpenPage?: (pageId: string) => void;
}

/** Renders an inline editor for linking/unlinking pages via a relation property. */
export function RelationCellEditor({ property, value, pageId, databaseId: _databaseId, onUpdate, onClose, onOpenPage }: Readonly<RelationCellEditorProps>) {
  const [search, setSearch] = useState('');
  const databases = useDatabaseStore(s => s.databases);
  const pages = useDatabaseStore(s => s.pages);

  const targetDbId = property.relationConfig?.databaseId;
  const targetDb = targetDbId ? databases[targetDbId] : null;
  const titlePropId = targetDb?.titlePropertyId;
  const selectedIds: string[] = Array.isArray(value) ? value : [];
  const single = isSingleRelation(property);
  const canClear = canClearRelation(property);

  const targetPages = useMemo(() => {
    if (!targetDbId) return [];
    return Object.values(pages)
      .filter(p => p.databaseId === targetDbId && p.id !== pageId)
      .map(p => ({
        id: p.id,
        title: titlePropId ? (p.properties[titlePropId] || 'Untitled') : p.id,
      }));
  }, [targetDbId, pages, pageId, titlePropId]);

  const filteredPages = useMemo(() => {
    const q = search.toLowerCase();
    return targetPages.filter(p => p.title.toLowerCase().includes(q));
  }, [targetPages, search]);
  const { index: hi, setIndex: setHi, onArrowKey, activeRef } = useListHighlight(filteredPages.length);

  const toggleRelation = (rid: string) => {
    const { next, close } = pickRelationValue(selectedIds, rid, single);
    onUpdate(next);
    if (close) onClose();
  };

  const openRelated = onOpenPage ? (rid: string) => { onClose(); onOpenPage(rid); } : undefined;

  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (onArrowKey(e)) return;
    // Same chord as the table's open-row, so it reads as "open this one".
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && openRelated && filteredPages[hi]) {
      e.preventDefault(); openRelated(filteredPages[hi].id); return;
    }
    if (e.key === 'Enter' && filteredPages[hi]) { e.preventDefault(); toggleRelation(filteredPages[hi].id); }
    if (e.key === 'Escape') onClose();
  };

  if (!targetDb) {
    return (
      <CellPortal onClose={onClose}>
        <UnconfiguredRelation />
      </CellPortal>
    );
  }

  return (
    <CellPortal onClose={onClose} minWidth={340} maxWidth={560}>
      <SearchBar search={search} setSearch={setSearch} onKeyDown={handleSearchKeyDown} targetDb={targetDb}
        canOpen={Boolean(openRelated)} single={single} placeholder={relationSearchPlaceholder(property, targetDb.name)} />
      <SelectedChips selectedIds={selectedIds} targetPages={targetPages}
        onRemove={canClear ? (rid => onUpdate(selectedIds.filter(id => id !== rid))) : undefined}
        onOpen={openRelated} />
      <PageList filteredPages={filteredPages} selectedIds={selectedIds} search={search} onToggle={toggleRelation}
        highlightIndex={hi} onHover={setHi} activeRef={activeRef} />
    </CellPortal>
  );
}

function UnconfiguredRelation() {
  return (
    <div className={cn("p-4 text-center")}>
      <ExternalLink className={cn("w-8 h-8 text-ink-disabled mx-auto mb-2")} />
      <p className={cn("text-sm text-ink-secondary")}>Relation not configured yet.</p>
      <p className={cn("text-xs text-ink-muted mt-1")}>Click the column header → "Edit relation" to set it up.</p>
    </div>
  );
}

function SearchBar({ search, setSearch, onKeyDown, targetDb, canOpen, single, placeholder }: Readonly<{
  search: string; setSearch: (s: string) => void; onKeyDown: (e: React.KeyboardEvent) => void; targetDb: { icon?: string; name: string };
  canOpen: boolean; single: boolean; placeholder: string;
}>) {
  const ariaLabel = single
    ? (canOpen ? 'Search rows to choose — Enter selects, Ctrl+Enter opens' : 'Search rows to choose')
    : (canOpen ? 'Search pages to link — Enter links or unlinks, Ctrl+Enter opens' : 'Search pages to link');
  return (
    <div className={cn("flex items-center gap-2 px-3 py-2 border-b border-line-light bg-surface-secondary-soft")}>
      <Search className={cn("w-4 h-4 text-ink-muted shrink-0")} />
      <input name="relation-search" autoFocus type="text" value={search} onChange={e => setSearch(e.target.value)}
        aria-label={ariaLabel} onKeyDown={onKeyDown}
        className={cn("flex-1 text-sm bg-transparent outline-none placeholder:text-placeholder")} placeholder={placeholder} />
      <div className={cn("flex items-center gap-1 text-xs text-ink-muted shrink-0")}>
        <span>In</span>
        <span className={cn("flex items-center gap-1 px-1.5 py-0.5 bg-surface-tertiary rounded text-ink-body-light font-medium")}>
          {targetDb.icon && <span>{targetDb.icon}</span>}
          <span className={cn("max-w-[100px] truncate")}>{targetDb.name}</span>
        </span>
      </div>
    </div>
  );
}

function SelectedChips({ selectedIds, targetPages, onRemove, onOpen }: Readonly<{
  selectedIds: string[]; targetPages: { id: string; title: string }[]; onRemove?: (rid: string) => void;
  onOpen?: (rid: string) => void;
}>) {
  if (selectedIds.length === 0) return null;
  return (
    <div className={cn("flex flex-wrap gap-1 px-3 py-2 border-b border-line-light")}>
      {selectedIds.map(rid => {
        const tp = targetPages.find(p => p.id === rid);
        return (
          <span key={rid} className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent-soft text-accent-text text-xs font-medium")}>
            {onOpen ? (
              <button onClick={() => onOpen(rid)} aria-label={`Open ${tp?.title || 'Untitled'}`}
                className={cn("inline-flex items-center gap-1 min-w-0 hover:underline")}>
                <ArrowUpRight className={cn("w-2.5 h-2.5 shrink-0")} />
                <span className={cn("max-w-[120px] truncate")}>{tp?.title || 'Untitled'}</span>
              </button>
            ) : (
              <>
                <ArrowUpRight className={cn("w-2.5 h-2.5")} />
                <span className={cn("max-w-[120px] truncate")}>{tp?.title || 'Untitled'}</span>
              </>
            )}
            {onRemove && (
              <button onClick={() => onRemove(rid)} aria-label={`Remove ${tp?.title || 'Untitled'}`} className={cn("hover:text-hover-accent-text-bolder ml-0.5")}><X className={cn("w-3 h-3")} /></button>
            )}
          </span>
        );
      })}
    </div>
  );
}

function PageList({ filteredPages, selectedIds, search, onToggle, highlightIndex, onHover, activeRef }: Readonly<{
  filteredPages: { id: string; title: string }[]; selectedIds: string[]; search: string; onToggle: (id: string) => void;
  highlightIndex: number; onHover: (i: number) => void; activeRef: React.RefObject<HTMLElement | null>;
}>) {
  return (
    <div className={cn("max-h-[300px] overflow-y-auto")}>
      {filteredPages.length === 0 ? (
        <div className={cn("px-4 py-6 text-center text-sm text-ink-muted")}>
          {search ? 'No matching pages' : 'No pages in this database'}
        </div>
      ) : filteredPages.map((p, i) => {
        const isSelected = selectedIds.includes(p.id);
        const isActive = i === highlightIndex;
        return (
          <button key={p.id} onClick={() => onToggle(p.id)}
            ref={isActive ? (activeRef as React.RefObject<HTMLButtonElement>) : undefined}
            aria-selected={isActive}
            onMouseEnter={() => onHover(i)}
            className={cn(`w-full flex items-center gap-2 px-3 py-2 text-sm text-left transition-colors ${isActive ? 'bg-hover-surface' : 'hover:bg-hover-surface'} ${isSelected ? 'bg-accent-soft2' : ''}`)}>
            <ArrowUpRight className={cn("w-3.5 h-3.5 text-ink-muted shrink-0")} />
            <span className={cn("flex-1 truncate text-ink-body")}>{p.title}</span>
            {isSelected && <CheckCircle2 className={cn("w-4 h-4 text-accent-text-soft shrink-0")} />}
          </button>
        );
      })}
    </div>
  );
}
