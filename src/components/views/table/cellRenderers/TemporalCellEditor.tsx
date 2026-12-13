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
import type { FamilyName } from '../../../../store/live/columnTool';
import {
  commitDecision,
  commitNewTemporal,
  declaredEmptyShape,
  isBlankCell,
  newDeclaredTemporalValue,
  readTemporalCellForTool,
  temporalKindOf,
  todayCivil,
  type PanelTemporalKind,
} from '../../../../store/live/temporalCellEdit';
import {
  detectColumnEncoding,
  newTemporalValue,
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
  readonly declaredFamily: FamilyName | null;
  readonly shape: TextShape;
  readonly initialFields: CivilFields;
} & (
  | { readonly cell: TemporalCell; readonly column: null }
  | { readonly cell: null; readonly column: ColumnEncoding | null }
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
  if (!kind || !props.tool) return { mode: 'text' };
  const declaredFamily = props.tool.hinted || props.tool.advisory ? null : props.tool.family;
  const fallbackShape = canonicalShape(kind);
  if (!isBlankCell(props.value)) {
    const cell = readTemporalCellForTool(props.value, props.tool);
    if (!cell) return { mode: 'text' };
    const shape = cell.encoding === 'text' || cell.encoding === 'zoned_text' ? cell.shape : fallbackShape;
    return { mode: 'panel', kind, declaredFamily, cell, column: null, shape, initialFields: cell.fields };
  }
  const initialFields = todayCivil();
  if (declaredFamily !== null) {
    const shape = declaredEmptyShape(declaredFamily, sampleColumnValues(props));
    if (!shape) return { mode: 'text' };
    return { mode: 'panel', kind, declaredFamily, cell: null, column: null, shape, initialFields };
  }
  const column = detectColumnEncoding(sampleColumnValues(props), kind);
  if (commitNewTemporal(column, kind, initialFields) === null) return { mode: 'text' };
  const shape = column.kind === 'text' && column.shape ? column.shape : fallbackShape;
  return { mode: 'panel', kind, declaredFamily: null, cell: null, column, shape, initialFields };
}

export function TemporalCellEditor(props: Readonly<CellRendererProps>) {
  const [initial] = useState(() => resolveInitial(props));
  const [asText, setAsText] = useState(false);
  const [draft, setDraft] = useState<CivilFields>(() =>
    initial.mode === 'panel' ? initial.initialFields : todayCivil(),
  );
  const [fraction, setFraction] = useState(() =>
    initial.mode === 'panel' ? initial.shape.fraction : '',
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
  const { kind, declaredFamily, cell, column, shape } = initial;
  const hasSelection = cell !== null || dirty;
  const activeShape = fraction === shape.fraction ? shape : { ...shape, fraction };

  // Empty cells stay visually empty until the user picks a value.
  const draftText = cell
    ? String(writeTemporalCell(cell, draft, fraction))
    : dirty
      ? declaredFamily
        ? newDeclaredTemporalValue(declaredFamily, activeShape, draft)
        : String((column ? newTemporalValue(
          column.kind === 'text' && column.shape ? { ...column, shape: activeShape } : column,
          kind,
          draft,
        ) : '') ?? '')
      : '';

  function close() {
    onStopEditing();
    tableRef.current?.focus();
  }

  function commit(finalFields?: CivilFields) {
    if (closedRef.current) return;
    closedRef.current = true;
    const fields = finalFields ?? draft;
    const userChanged = dirtyRef.current || finalFields !== undefined;
    if (!cell && declaredFamily) {
      if (userChanged) onUpdate(page.id, prop.id, newDeclaredTemporalValue(declaredFamily, activeShape, fields));
      close();
      return;
    }
    const res = commitDecision({
      cell,
      column,
      kind,
      draft: fields,
      fraction,
      userChanged,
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
          fraction={fraction}
          hasSelection={hasSelection}
          onChange={next => { dirtyRef.current = true; setDirty(true); setDraft(next); }}
          onChangeFraction={next => { dirtyRef.current = true; setDirty(true); setFraction(next); }}
          onCommit={commit}
          onCancel={cancel}
          onEditAsText={() => setAsText(true)}
        />
      )}
    </>
  );
}
