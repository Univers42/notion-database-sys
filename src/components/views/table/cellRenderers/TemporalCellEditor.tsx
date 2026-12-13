/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   TemporalCellEditor.tsx                             :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/13 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/13 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useEffect, useRef, useState } from 'react';
import type { CivilFields } from '../../../../store/live/civilCalendar';
import { HINT_SAMPLE } from '../../../../store/live/columnHints';
import {
  commitDecision,
  commitNewTemporal,
  isBlankCell,
  temporalKindOf,
  todayCivil,
  type PanelTemporalKind,
} from '../../../../store/live/temporalCellEdit';
import {
  detectColumnEncoding,
  newTemporalValue,
  readTemporalCell,
  writeTemporalCell,
  type ColumnEncoding,
  type TemporalCell,
} from '../../../../store/live/temporalEncoding';
import { canonicalShape, type TextShape } from '../../../../store/live/temporalText';
import { cn } from '../../../../utils/cn';
import type { CellRendererProps } from '../CellRenderer';
import { renderTitleOrText } from './TextCellRenderers';
import { TemporalPanel } from './TemporalPanel';

type ResolvedPanel = {
  readonly mode: 'panel';
  readonly kind: PanelTemporalKind;
  readonly shape: TextShape;
  readonly initialFields: CivilFields;
} & (
  | { readonly cell: TemporalCell; readonly column: null }
  | { readonly cell: null; readonly column: ColumnEncoding }
);

type Resolved = { readonly mode: 'text' } | ResolvedPanel;

function sampleColumnValues(props: CellRendererProps): unknown[] {
  const pages = Object.values(props.storeApi.getState().pages);
  const values: unknown[] = [];
  for (const page of pages) {
    if (page.databaseId !== props.databaseId) continue;
    values.push(page.properties[props.prop.id]);
    if (values.length >= HINT_SAMPLE) break;
  }
  return values;
}

function resolveInitial(props: CellRendererProps): Resolved {
  const kind = temporalKindOf(props.tool);
  if (!kind) return { mode: 'text' };
  const fallbackShape = canonicalShape(kind);
  if (!isBlankCell(props.value)) {
    const cell = readTemporalCell(props.value, kind);
    if (!cell) return { mode: 'text' };
    const shape = cell.encoding === 'text' ? cell.shape : fallbackShape;
    return { mode: 'panel', kind, cell, column: null, shape, initialFields: cell.fields };
  }
  const column = detectColumnEncoding(sampleColumnValues(props), kind);
  const initialFields = todayCivil();
  if (commitNewTemporal(column, kind, initialFields) === null) return { mode: 'text' };
  const shape = column.kind === 'text' && column.shape ? column.shape : fallbackShape;
  return { mode: 'panel', kind, cell: null, column, shape, initialFields };
}

export function TemporalCellEditor(props: Readonly<CellRendererProps>) {
  const [initial] = useState(() => resolveInitial(props));
  const [asText, setAsText] = useState(false);
  const [draft, setDraft] = useState<CivilFields>(() =>
    initial.mode === 'panel' ? initial.initialFields : todayCivil(),
  );
  const [dirty, setDirty] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const dirtyRef = useRef(false);
  const closedRef = useRef(false);

  useEffect(() => {
    const td = measureRef.current?.closest('td');
    if (td) setRect(td.getBoundingClientRect());
  }, []);

  if (asText || initial.mode === 'text') {
    return <>{renderTitleOrText(props)}</>;
  }

  const { page, prop, value, onUpdate, onStopEditing, tableRef } = props;
  const { kind, cell, column, shape } = initial;
  const hasSelection = cell !== null || dirty;

  // Empty cells stay visually empty until the user picks a value.
  const draftText = cell
    ? String(writeTemporalCell(cell, draft))
    : dirty
      ? String(newTemporalValue(column, kind, draft) ?? '')
      : '';

  function close() {
    onStopEditing();
    tableRef.current?.focus();
  }

  function commit(finalFields?: CivilFields) {
    if (closedRef.current) return;
    closedRef.current = true;
    const res = commitDecision({
      cell,
      column,
      kind,
      draft: finalFields ?? draft,
      userChanged: dirtyRef.current || finalFields !== undefined,
      original: value,
    });
    if (res.kind === 'write') onUpdate(page.id, prop.id, res.value);
    close();
  }

  function cancel() {
    if (closedRef.current) return;
    closedRef.current = true;
    close();
  }

  return (
    <>
      <div ref={measureRef} className={cn('w-full h-0')} />
      <div className={cn('text-sm text-ink truncate')}>{draftText}</div>
      {rect && (
        <TemporalPanel
          anchorRect={rect}
          columnName={prop.name}
          shape={shape}
          fields={draft}
          hasSelection={hasSelection}
          onChange={next => { dirtyRef.current = true; setDirty(true); setDraft(next); }}
          onCommit={commit}
          onCancel={cancel}
          onEditAsText={() => setAsText(true)}
        />
      )}
    </>
  );
}
