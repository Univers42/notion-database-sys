/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   CellRenderer.tsx                                   :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:37:45 by dlesieur          #+#    #+#             */
/*   Updated: 2026/05/06 16:30:13 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React from 'react';
import { usesNumberEditor } from '../../../store/live/numberCellEdit';
import { usesTemporalEditor } from '../../../store/live/temporalCellEdit';
import type { ColumnTool } from '../../../store/live/columnTool';
import type { SchemaProperty, Page, PropertyValue } from '../../../types/database';
import type { DatabaseStoreApi } from '../../../store/dbms/hardcoded/useDatabaseStore';
import {
  renderTitleOrText,
  renderNumber,
  renderNumberTool,
  renderCheckbox,
  renderDate,
  renderPerson,
  renderEmailUrlPhone,
  renderPlace,
  renderId,
  renderTimestamp,
  renderUserMeta,
  renderSelect,
  renderStatus,
  renderMultiSelect,
  renderFormula,
  renderRollup,
  renderRelation,
  renderAssignedTo,
  renderFilesMedia,
  renderButton,
  renderDueDate,
  renderCustom,
} from './cellRenderers';
import { AutofillSelectCell } from './cellRenderers/AutofillCellRenderer';
import { TemporalCellEditor } from './cellRenderers/TemporalCellEditor';
import { cn } from '../../../utils/cn';
import { safeString } from '../../../utils/safeString';
import { isLiveDatabaseId } from '../../../store/live/liveTypes';

/** Props passed to every cell renderer function. */
export interface CellRendererProps {
  /** The column's editing tool, absent for a column without a type contract. */
  tool?: ColumnTool;
  prop: SchemaProperty;
  page: Page;
  value: PropertyValue;
  isEditing: boolean;
  /** Typed character that opened the editor; replaces the current text. */
  editSeed?: string;
  wrapContent: boolean;
  databaseId: string;
  onUpdate: (pageId: string, propId: string, value: PropertyValue) => void;
  onStopEditing: () => void;
  onOpenPage: (pageId: string) => void;
  onFormulaEdit: (propId: string) => void;
  onPropertyConfig: (prop: SchemaProperty, position: { top: number; left: number }) => void;
  tableRef: React.RefObject<HTMLDivElement | null>;
  storeApi: DatabaseStoreApi;
}

/** Dispatches cell rendering based on property type. */
export function renderCellContent(props: CellRendererProps): React.ReactNode {
  const { prop, value, page, wrapContent } = props;
  if (props.isEditing && props.editSeed === undefined && usesTemporalEditor(prop.type, props.tool, value)) {
    return <TemporalCellEditor {...props} />;
  }
  if (props.isEditing && prop.type === 'date' && props.tool?.advisory) {
    return renderTitleOrText(props);
  }
  if (props.isEditing && usesNumberEditor(prop.type, props.tool, value)) {
    return renderNumberTool({ ...props, tool: props.tool });
  }
  switch (prop.type) {
    case 'title':
    case 'text':            return renderTitleOrText(props);
    case 'number':          return renderNumber(props);
    case 'select':          return prop.autofill ? <AutofillSelectCell {...props} /> : renderSelect(props);
    case 'status':          return renderStatus(props);
    case 'multi_select':    return renderMultiSelect(props);
    case 'date':            return renderDate(props);
    case 'checkbox':        return renderCheckbox(value, isLiveDatabaseId(props.databaseId));
    case 'person':
    case 'user':            return renderPerson(props);
    case 'email':
    case 'url':
    case 'phone':           return renderEmailUrlPhone(props);
    case 'place':           return renderPlace(props);
    case 'id':              return renderId(value);
    case 'files_media':     return renderFilesMedia(props);
    case 'button':          return renderButton(props);
    case 'formula':         return renderFormula(props);
    case 'rollup':          return renderRollup(props);
    case 'relation':        return renderRelation(props);
    case 'assigned_to':     return renderAssignedTo(value, wrapContent);
    case 'due_date':        return renderDueDate(props);
    case 'custom':          return renderCustom(props);
    case 'created_time':
    case 'last_edited_time': return renderTimestamp(prop, page);
    case 'created_by':
    case 'last_edited_by':  return renderUserMeta(prop, page);
    default:                return <span className={cn("text-sm text-ink-secondary truncate block")}>{safeString(value)}</span>;
  }
}
