/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   LiveSchemaConfirm.tsx                              :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:39:33 by dlesieur          #+#    #+#             */
/*   Updated: 2026/10/29 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useEffect, useId, useRef } from 'react';
import { grantSchemaChange, type SchemaTarget } from '../store/live/liveSchemaConsent';
import { cancelSchemaKey, schemaConfirmModel } from '../store/live/liveSchemaConfirmModel';
import { cn } from '../utils/cn';

interface Props {
  target: SchemaTarget;
  table: string;
  from: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function LiveSchemaConfirm({ target, table, from, onCancel, onConfirm }: Readonly<Props>) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // Loaded pages may be a partial window or include related tables.
  const model = schemaConfirmModel(target, from, table);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} role="alertdialog" aria-labelledby={id} aria-describedby={id + '-body'}
      className={cn("m-auto max-w-sm rounded-xl bg-surface-primary p-5 text-ink shadow-xl backdrop:bg-black/40")}
      onCancel={onCancel} onKeyDown={event => {
        if (!cancelSchemaKey(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}>
      <h2 id={id} className={cn("font-semibold")}>{model.title}</h2>
      <p id={id + '-body'} className={cn("my-4 text-sm")}>{model.body}</p>
      <div className={cn("flex justify-end gap-3 text-sm")}>
        <button type="button" autoFocus onClick={onCancel}>{model.defaultButton}</button>
        <button type="button" className={cn("rounded-lg px-3 py-2 text-danger-text hover:bg-hover-danger")}
          onClick={() => grantSchemaChange(target, onConfirm)}>{model.danger}</button>
      </div>
    </dialog>
  );
}
