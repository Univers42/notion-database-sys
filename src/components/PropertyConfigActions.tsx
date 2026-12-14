/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   PropertyConfigActions.tsx                          :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:39:33 by dlesieur          #+#    #+#             */
/*   Updated: 2026/10/29 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useEffect, useState } from 'react';
import { Copy, PanelLeftClose, PanelRightClose, Trash2 } from 'lucide-react';
import { useStoreApi } from '../store/dbms/hardcoded/useDatabaseStore';
import { getLiveSchema } from '../store/live/liveMountClient';
import { parseLiveDatabaseId } from '../store/live/liveTypes';
import { isEngineColumn } from '../store/live/liveSchemaConsent';
import { deleteDisabledReason } from '../store/live/liveSchemaConfirmModel';
import type { SchemaProperty } from '../types/database';
import { cn } from '../utils/cn';
import { ActionButton } from './propertyConfig/index';

function usePrimaryKey(databaseId: string) {
  const [keys, setKeys] = useState<{ id: string; columns: string[] }>();
  useEffect(() => {
    const mount = parseLiveDatabaseId(databaseId);
    if (!mount) return undefined;
    let active = true;
    // The property contract omits composite keys. Use the mount's cached schema.
    void getLiveSchema(mount.dbId).then(schema => {
      const table = schema.tables.find(candidate => candidate.name === mount.table);
      if (active && table) setKeys({ id: databaseId, columns: table.primary_key });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [databaseId]);
  return keys?.id === databaseId ? keys.columns : undefined;
}

interface Props {
  databaseId: string;
  viewId: string;
  property: SchemaProperty;
  schemaLocked: boolean;
  engineOnly: boolean;
  onClose: () => void;
  onDelete: () => void;
}

export function PropertyConfigActions({
  databaseId, viewId, property, schemaLocked, engineOnly, onClose, onDelete,
}: Readonly<Props>) {
  const storeApi = useStoreApi();
  const { insertPropertyAt, duplicateProperty } = storeApi.getState();
  const primaryKey = usePrimaryKey(databaseId);
  const isTitle = property.type === 'title';
  const reason = isEngineColumn(databaseId, property.id)
    ? deleteDisabledReason(property, primaryKey, engineOnly) : undefined;
  return (
    <div className={cn("py-1 px-1")}>
      <ActionButton icon={<PanelLeftClose className={cn("w-3.5 h-3.5")} />} label="Insert left"
        onClick={() => {
          const view = storeApi.getState().views[viewId];
          const idx = view?.visibleProperties.indexOf(property.id) ?? 0;
          const prevPropId = idx > 0 ? view.visibleProperties[idx - 1] : null;
          insertPropertyAt(databaseId, 'New column', 'text', viewId, prevPropId);
          onClose();
        }} disabled={schemaLocked} />
      <ActionButton icon={<PanelRightClose className={cn("w-3.5 h-3.5")} />} label="Insert right"
        onClick={() => { insertPropertyAt(databaseId, 'New column', 'text', viewId, property.id); onClose(); }} disabled={schemaLocked} />
      {!parseLiveDatabaseId(databaseId) && (
        <ActionButton icon={<Copy className={cn("w-3.5 h-3.5")} />} label="Duplicate property"
          onClick={() => { duplicateProperty(databaseId, property.id, viewId); onClose(); }} disabled={isTitle || schemaLocked} />
      )}
      <button type="button" title={reason ?? (isTitle ? 'The title property is required.' : undefined)}
        onClick={onDelete} disabled={!!reason || isTitle || schemaLocked}
        className={cn("w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-danger-text enabled:hover:bg-hover-danger disabled:text-ink-disabled disabled:cursor-not-allowed")}>
        <Trash2 className={cn("w-3.5 h-3.5")} />Delete property
      </button>
    </div>
  );
}
