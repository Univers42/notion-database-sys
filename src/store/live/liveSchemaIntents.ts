/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveSchemaIntents.ts                               :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/10 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/10 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * Translate live schema diffs into engine requests. Reloads can look like edits.
 * prop-* identifies local columns never created in the engine.
 * __* properties are derived for presentation and have no backing column.
 * Switching between text and select changes presentation only.
 * Drops and retypes require consuming consent for the exact target.
 */
import { consumeSchemaChange, isEngineColumn, isPresentationalRetype } from './liveSchemaConsent';
import { parseLiveDatabaseId } from './liveTypes';
import { ddlAddColumnRequest, ddlDropColumnRequest, ddlRetypeRequest } from './liveDdlMapper';
import type { LiveStateDiff } from './liveStateDiff';

export interface LiveDdlIntents {
  requests: Record<string, unknown>[];
  /** Human-readable skip explanations (console-surfaced by the caller). */
  messages: string[];
}

export function collectLiveDdlIntents(diff: LiveStateDiff, databaseId: string): LiveDdlIntents {
  const out: LiveDdlIntents = { requests: [], messages: [] };
  const mount = parseLiveDatabaseId(databaseId);
  if (!mount) return out;
  const { table } = mount;
  for (const property of diff.schemaAdds) {
    if (!property.id.startsWith('prop-')) continue;
    const { request, skipped } = ddlAddColumnRequest(table, property);
    if (request) out.requests.push(request);
    if (skipped) out.messages.push(`schema change skipped: ${skipped}`);
  }
  for (const propertyId of diff.schemaRemoves) {
    if (!isEngineColumn(databaseId, propertyId)) continue;
    if (!consumeSchemaChange({ databaseId, columnId: propertyId, op: 'drop' })) {
      console.warn('[live-db] ignored unconfirmed drop', table, propertyId);
      continue;
    }
    out.requests.push(ddlDropColumnRequest(table, propertyId));
  }
  for (const retype of diff.schemaRetypes) {
    const { propertyId: columnId, property, newType: toType } = retype;
    if (!isEngineColumn(databaseId, columnId) || property.id !== columnId || property.type !== toType) continue;
    if (isPresentationalRetype(retype.fromType, retype.newType)) {
      out.messages.push(`"${retype.propertyId}" text↔select is presentation-only (no engine ALTER)`);
      continue;
    }
    if (!consumeSchemaChange({ databaseId, columnId, op: 'retype', toType })) {
      console.warn('[live-db] ignored unconfirmed retype', table, columnId);
      continue;
    }
    const { request, skipped } = ddlRetypeRequest(table, retype.property);
    if (request) out.requests.push(request);
    if (skipped) out.messages.push(`schema change skipped: ${skipped}`);
  }
  return out;
}
