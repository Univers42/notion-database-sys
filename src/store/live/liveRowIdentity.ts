/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveRowIdentity.ts                                 :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

export const NO_PRIMARY_KEY = 'This table has no primary key, so its rows cannot be edited safely.';

export const LIVE_POSITION_PREFIX = '__live_position__:';

export function encodeLivePosition(position: number): string {
  return `${LIVE_POSITION_PREFIX}${Math.max(0, Math.trunc(position))}`;
}

export function decodeLivePosition(pk: string): number | null {
  if (!pk.startsWith(LIVE_POSITION_PREFIX)) return null;
  const position = Number(pk.slice(LIVE_POSITION_PREFIX.length));
  return Number.isSafeInteger(position) && position >= 0 ? position : null;
}

export function encodeLiveKey(parts: string[]): string {
  return parts.length === 1 ? parts[0] : parts.map(encodeURIComponent).join(':');
}

export function decodeLiveKey(pk: string, width: number): string[] {
  if (!width) throw new Error(NO_PRIMARY_KEY);
  if (width === 1) return [pk];
  const parts = pk.split(':');
  // Older queued keys with extra separators cannot be assigned to one row safely.
  if (parts.length !== width) throw new Error('Ambiguous primary key.');
  return parts.map(decodeURIComponent);
}
