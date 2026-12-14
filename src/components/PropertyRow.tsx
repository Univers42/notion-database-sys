/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   PropertyRow.tsx                                    :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:39:36 by dlesieur          #+#    #+#             */
/*   Updated: 2026/05/06 16:30:13 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React from 'react';
import { useStoreApi } from '../store/dbms/hardcoded/useDatabaseStore';
import { runButtonAction } from './views/table/cellRenderers';
import { PropIcon } from '../constants/propertyIcons';
import type { SchemaProperty, DatabaseSchema, Page } from '../types/database';
import {
  ReadOnlyText, ReadOnlyTime, TextEditor, NumberEditor, SelectEditor,
  MultiSelectEditor, CheckboxEditor, DateEditor, PlaceEditor,
} from './PropertyRowEditors';
import { AutofillValue } from './views/table/cellRenderers/AutofillCellRenderer';
import { cn } from '../utils/cn';
import { PropertyRowRefusal } from './PropertyRowRefusal';

type PropertyRowProps = Readonly<{
  prop: SchemaProperty;
  page: Page;
  pageId: string;
  database: DatabaseSchema;
}>;

/** Renders a single property label and its inline editor in the page modal.
 * Keyed by page and property so a refusal message never follows the row to another field. */
export function PropertyRow(props: PropertyRowProps) {
  return <PropertyRowContent key={JSON.stringify([props.pageId, props.prop.id])} {...props} />;
}

function PropertyRowContent({ prop, page, pageId, database: _database }: PropertyRowProps) {
  const storeApi = useStoreApi();
  const { updatePageProperty } = storeApi.getState();
  const val = page.properties[prop.id];
  const [refusalReason, setRefusalReason] = React.useState<string | null>(null);
  const update = (v: unknown) => setRefusalReason(updatePageProperty(pageId, prop.id, v));

  const editor = renderPropertyEditor(prop, val, page, update, storeApi);

  return (
    <div className={cn("flex items-center gap-3 py-1.5 group hover:bg-hover-surface -mx-3 px-3 rounded-lg transition-colors")}>
      <div className={cn("flex items-center gap-2 w-36 shrink-0")}>
        <span className={cn("text-ink-muted")}><PropIcon type={prop.type} className={cn("w-3.5 h-3.5")} /></span>
        <span className={cn("text-sm text-ink-secondary truncate")}>{prop.name}</span>
      </div>
      <div className={cn("min-w-0 flex-1")}>
        {editor}
        <PropertyRowRefusal reason={refusalReason} />
      </div>
    </div>
  );
}

function renderPropertyEditor(
  prop: SchemaProperty,
  val: unknown,
  page: Page,
  update: (v: unknown) => void,
  storeApi: ReturnType<typeof useStoreApi>,
): React.ReactNode {
  switch (prop.type) {
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
      return <TextEditor value={val as string} onChange={update} type={prop.type} />;
    case 'number':
      return <NumberEditor value={val as number | null} onChange={update} />;
    case 'select':
    case 'status':
      return prop.autofill
        ? <AutofillValue prop={prop} recordId={page.id} databaseId={page.databaseId} />
        : <SelectEditor value={val as string} options={prop.options ?? []} onChange={update} />;
    case 'multi_select':
      return <MultiSelectEditor value={val as string[]} options={(prop.options ?? []) as { id: string; value: string; color: string }[]} onChange={update} />;
    case 'date':
      return <DateEditor value={val as string} onChange={update} />;
    case 'checkbox':
      return <CheckboxEditor value={!!val} onChange={update} />;
    case 'user':
    case 'person':
      return <TextEditor value={val as string} onChange={update} />;
    case 'place':
      return <PlaceEditor value={val} onChange={update} />;
    case 'id':
      return <ReadOnlyText value={val} />;
    case 'files_media':
      return <span className={cn("text-sm text-ink-muted italic px-2")}>{Array.isArray(val) && val.length > 0 ? `${val.length} file(s)` : 'No files'}</span>;
    case 'button':
      return (
        <button className={cn("px-3 py-1 bg-surface-tertiary hover:bg-hover-surface3 text-xs font-medium text-ink-body rounded-md transition-colors")}
          onClick={() => runButtonAction(prop, { storeApi, page, databaseId: page.databaseId })}>
          {prop.buttonConfig?.label || 'Click'}
        </button>
      );
    case 'created_time':
      return <ReadOnlyTime iso={page.createdAt} />;
    case 'last_edited_time':
      return <ReadOnlyTime iso={page.updatedAt} />;
    case 'created_by':
      return <ReadOnlyText value={page.createdBy} />;
    case 'last_edited_by':
      return <ReadOnlyText value={page.lastEditedBy} />;
    default:
      return <span className={cn("text-sm text-ink-muted px-2")}>—</span>;
  }
}
