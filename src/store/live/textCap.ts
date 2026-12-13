/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   textCap.ts                                         :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { ColumnTool } from './columnTool';

export interface TextCap {
  readonly max: number;
  readonly hard: boolean;
}

export function textCapOf(tool: ColumnTool | undefined): TextCap | null {
  if (tool?.maxChars == null) return null;
  return { max: tool.maxChars, hard: tool.hardCap };
}

// Caveat: engines count code points, not grapheme clusters (a flag counts twice).
// MSSQL VARCHAR(n) counts bytes and will need its own unit.
export function countChars(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; count++) {
    i += (text.codePointAt(i) ?? 0) > 0xffff ? 2 : 1;
  }
  return count;
}

export function acceptCapped(next: string, previous: string, cap: TextCap): boolean {
  if (!cap.hard) return true;
  const count = countChars(next);
  return count <= cap.max || count <= countChars(previous);
}
