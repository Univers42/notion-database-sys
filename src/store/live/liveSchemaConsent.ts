/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveSchemaConsent.ts                               :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/10 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/10 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { PropertyType } from '../../types/database';
import { parseLiveDatabaseId } from './liveTypes';

export type SchemaTarget = { databaseId: string; columnId: string } & (
  | { op: 'drop' }
  | { op: 'retype'; toType: PropertyType }
);

interface Grant {
  expiry: number;
  stillApplied?: () => boolean;
  timer?: ReturnType<typeof setTimeout>;
}
const pending = new Map<string, Grant>();

function key(target: SchemaTarget): string {
  return JSON.stringify([target.databaseId, target.columnId, target.op,
    target.op === 'retype' ? target.toType : null]);
}

export function grantSchemaChange(target: SchemaTarget, apply?: () => void): void {
  // Caveat: a busy tab delaying persistence beyond five seconds loses confirmation.
  const id = key(target);
  const lifetime = 5000;
  const grant: Grant = { expiry: Date.now() + lifetime };
  clearTimeout(pending.get(id)?.timer);
  pending.set(id, grant);
  // Release references to abandoned stores even if persistence never runs.
  const clear = () => { if (pending.get(id) === grant) pending.delete(id); };
  grant.timer = setTimeout(clear, lifetime);
  if (!apply) return;
  try {
    apply();
  } finally {
    if (!grant.stillApplied) {
      clearTimeout(grant.timer);
      clear();
    }
  }
}

export function hasSchemaConsent(target: SchemaTarget): boolean {
  const grant = pending.get(key(target));
  return !!grant && !grant.stillApplied && grant.expiry > Date.now();
}

export function claimSchemaChange(target: SchemaTarget, stillApplied: () => boolean): boolean {
  const grant = pending.get(key(target));
  if (!grant || !hasSchemaConsent(target)) return false;
  grant.stillApplied = stillApplied;
  return true;
}

export function consumeSchemaChange(target: SchemaTarget): boolean {
  const id = key(target);
  const grant = pending.get(id);
  clearTimeout(grant?.timer);
  pending.delete(id);
  return !!grant && grant.expiry > Date.now() && (grant.stillApplied?.() ?? true);
}

export function isEngineColumn(databaseId: string, id: string): boolean {
  return !id.startsWith('prop-') && !id.startsWith('__') && !!parseLiveDatabaseId(databaseId);
}

export function isPresentationalRetype(from: string, to: string): boolean {
  return (from === 'text' && to === 'select') || (from === 'select' && to === 'text');
}
