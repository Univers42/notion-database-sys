/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   SelectEditors.tsx                                  :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:37:52 by dlesieur          #+#    #+#             */
/*   Updated: 2026/04/04 23:41:54 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDatabaseStore } from '../../../store/dbms/hardcoded/useDatabaseStore';
import { liveSelectCreate } from '../../../store/live/liveSelectCreate';
import { randomTagColor } from '../../../constants/colors';
import type { SchemaProperty, PropertyValue } from '../../../types/database';
import { CheckCircle2, Plus } from 'lucide-react';
import { useCellAnchor } from '../../../hooks/useCellAnchor';
import { useListHighlight } from '../../../hooks/useListHighlight';
import { cn } from '../../../utils/cn';

interface EditorProps {
  readonly property: SchemaProperty;
  readonly value: PropertyValue;
  readonly onUpdate: (v: PropertyValue) => void;
  readonly onClose: () => void;
  readonly databaseId: string;
}

function useOptionMatch(
  property: SchemaProperty,
  databaseId: string,
  input: string,
  select: (id: string) => void,
) {
  const addSelectOption = useDatabaseStore(s => s.addSelectOption);
  const mode = liveSelectCreate(property, databaseId);
  const value = input.trim();
  const search = (mode === 'local' ? input : value).toLowerCase();
  const exact = property.options?.find(option => option.value.toLowerCase() === search);
  if (!value || exact || mode === 'closed') return { exact, handleCreate: undefined };

  const handleCreate = () => {
    const id = mode === 'local' ? `opt-${Date.now()}` : value;
    addSelectOption(databaseId, property.id, { id, value, color: randomTagColor() });
    select(id);
  };
  return { exact, handleCreate };
}

/** Portal-based single-select dropdown editor for table cells. */
export function SelectEditor({ property, value, onUpdate, onClose, databaseId }: Readonly<EditorProps>) {
  const [input, setInput] = useState('');
  const measureRef = useRef<HTMLDivElement>(null);
  const rect = useCellAnchor(measureRef);

  const options = property.options || [];
  const filtered = options.filter(o => o.value.toLowerCase().includes(input.toLowerCase()));
  const { index: hi, setIndex: setHi, onArrowKey, activeRef } = useListHighlight(filtered.length);

  const handleSelect = (optId: string) => { onUpdate(optId); onClose(); };

  const { exact, handleCreate } = useOptionMatch(property, databaseId, input, handleSelect);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (onArrowKey(e)) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[hi]) handleSelect(filtered[hi].id);
      else if (exact) handleSelect(exact.id);
      else handleCreate?.();
    }
    if (e.key === 'Escape') onClose();
  };

  return (
    <>
      <div ref={measureRef} className={cn("w-full h-0")} />
      {rect && createPortal(
        <>
          <button type="button" className={cn("fixed inset-0 z-[9998] appearance-none border-0 bg-transparent p-0 cursor-default")} onClick={e => { e.stopPropagation(); onClose(); }} tabIndex={-1} aria-label="Close" />
          <dialog open className={cn("fixed min-w-[220px] bg-surface-primary shadow-xl border border-line rounded-lg z-[9999] overflow-hidden")} // NOSONAR
            style={{ top: rect.bottom + 2, left: rect.left, width: Math.max(rect.width, 220) }}
            onClick={e => e.stopPropagation()}
            onKeyDown={e => e.stopPropagation()}>
            <div className={cn("p-2 border-b border-line-light")}>
              <input name="option-search" autoFocus value={input} onChange={e => setInput(e.target.value)} onKeyDown={handleKeyDown}
                aria-label="Search or create an option"
                className={cn("w-full text-sm px-2 py-1.5 bg-surface-secondary rounded outline-none focus:ring-1 ring-ring-accent")} placeholder="Search or create..." />
            </div>
            <div className={cn("max-h-52 overflow-y-auto p-1")}>
              {value && (
                <button onClick={() => { onUpdate(null); onClose(); }} className={cn("w-full px-2 py-1.5 hover:bg-hover-surface text-sm text-ink-secondary text-left rounded")}>
                  Clear selection
                </button>
              )}
              {filtered.map((opt, i) => (
                <button key={opt.id} onClick={() => handleSelect(opt.id)}
                  ref={i === hi ? (activeRef as React.RefObject<HTMLButtonElement>) : undefined}
                  aria-selected={i === hi}
                  onMouseEnter={() => setHi(i)}
                  className={cn(`w-full px-2 py-1.5 text-sm text-left rounded flex items-center gap-2 ${i === hi ? 'bg-hover-surface' : 'hover:bg-hover-surface'}`)}>
                  <span className={cn(`px-2 py-0.5 rounded text-xs font-medium ${opt.color}`)}>{opt.value}</span>
                  {opt.id === value && <CheckCircle2 className={cn("w-3.5 h-3.5 text-accent-text-soft ml-auto")} />}
                </button>
              ))}
              {handleCreate && (
                <button onClick={handleCreate}
                  className={cn("w-full px-2 py-1.5 hover:bg-hover-surface text-sm text-left rounded flex items-center gap-2 text-ink-body-light")}>
                  <Plus className={cn("w-3.5 h-3.5")} /> Create <span className={cn("px-2 py-0.5 rounded text-xs font-medium bg-surface-tertiary")}>"{input}"</span>
                </button>
              )}
            </div>
          </dialog>
        </>,
        document.body
      )}
    </>
  );
}

/** Portal-based multi-select tag editor for table cells. */
export function MultiSelectEditor({ property, value, onUpdate, onClose, databaseId }: Readonly<EditorProps>) {
  const [input, setInput] = useState('');
  const measureRef = useRef<HTMLDivElement>(null);
  const rect = useCellAnchor(measureRef);

  const options = property.options || [];
  const selectedIds: string[] = Array.isArray(value) ? value : [];
  const unselected = options.filter(o => !selectedIds.includes(o.id));
  const filtered = unselected.filter(o => o.value.toLowerCase().includes(input.toLowerCase()));
  const { index: hi, setIndex: setHi, onArrowKey, activeRef } = useListHighlight(filtered.length);

  const toggle = (optId: string) => {
    const next = selectedIds.includes(optId) ? selectedIds.filter(id => id !== optId) : [...selectedIds, optId];
    onUpdate(next);
    setInput('');
  };

  const { exact, handleCreate } = useOptionMatch(property, databaseId, input, id => {
    onUpdate([...selectedIds, id]);
    setInput('');
  });

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (onArrowKey(e)) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[hi]) toggle(filtered[hi].id);
      else if (exact) toggle(exact.id);
      else handleCreate?.();
    }
    if (e.key === 'Escape') onClose();
    if (e.key === 'Backspace' && !input && selectedIds.length) onUpdate(selectedIds.slice(0, -1));
  };

  return (
    <>
      <div ref={measureRef} className={cn("w-full h-0")} />
      {rect && createPortal(
        <>
          <button type="button" className={cn("fixed inset-0 z-[9998] appearance-none border-0 bg-transparent p-0 cursor-default")} onClick={e => { e.stopPropagation(); onClose(); }} tabIndex={-1} aria-label="Close" />
          <dialog open className={cn("fixed min-w-[220px] bg-surface-primary shadow-xl border border-line rounded-lg z-[9999] overflow-hidden")} // NOSONAR
            style={{ top: rect.bottom + 2, left: rect.left, width: Math.max(rect.width, 220) }}
            onClick={e => e.stopPropagation()}
            onKeyDown={e => e.stopPropagation()}>
            <div className={cn("p-2 border-b border-line-light")}>
              <div className={cn("flex flex-wrap gap-1 mb-1")}>
                {selectedIds.map(id => {
                  const opt = options.find(o => o.id === id);
                  if (!opt) return null;
                  return (
                    <span key={id} className={cn(`px-1.5 py-0.5 rounded text-xs font-medium flex items-center gap-1 ${opt.color}`)}>
                      {opt.value}
                      <button onClick={() => toggle(id)} aria-label={`Remove ${opt.value}`} className={cn("hover:opacity-60")}>&times;</button>
                    </span>
                  );
                })}
              </div>
              <input name="option-search" autoFocus value={input} onChange={e => setInput(e.target.value)} onKeyDown={handleKeyDown}
                aria-label="Search or create an option"
                className={cn("w-full text-sm px-1 py-1 outline-none bg-transparent")} placeholder={selectedIds.length ? '' : 'Search or create...'} />
            </div>
            <div className={cn("max-h-48 overflow-y-auto p-1")}>
              {filtered.map((opt, i) => (
                <button key={opt.id} onClick={() => toggle(opt.id)}
                  ref={i === hi ? (activeRef as React.RefObject<HTMLButtonElement>) : undefined}
                  aria-selected={i === hi}
                  onMouseEnter={() => setHi(i)}
                  className={cn(`w-full px-2 py-1.5 text-sm text-left rounded flex items-center ${i === hi ? 'bg-hover-surface' : 'hover:bg-hover-surface'}`)}>
                  <span className={cn(`px-2 py-0.5 rounded text-xs font-medium ${opt.color}`)}>{opt.value}</span>
                </button>
              ))}
              {handleCreate && (
                <button onClick={handleCreate}
                  className={cn("w-full px-2 py-1.5 hover:bg-hover-surface text-sm text-left rounded flex items-center gap-2 text-ink-body-light")}>
                  <Plus className={cn("w-3.5 h-3.5")} /> Create "{input}"
                </button>
              )}
            </div>
          </dialog>
        </>,
        document.body
      )}
    </>
  );
}
