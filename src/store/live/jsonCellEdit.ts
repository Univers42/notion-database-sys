/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   jsonCellEdit.ts                                    :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/14 02:34:41 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/14 02:34:41 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * Pure editing and validation rules for non-inferred JSON cells:
 * - empty input commits as SQL NULL;
 * - non-empty input must parse with JSON.parse (invalid JSON is refused);
 * - cells holding integers beyond ±(2^53−1) stay read-only so re-sending
 *   parsed JSON never silently rounds 64-bit numbers.
 */

export const JSON_UNSAFE_INTEGER_REASON =
  'Contains an integer beyond ±(2^53−1); editing is disabled because saving would round it.';

export type JsonCellParseResult =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

/** Parse a JSON cell's text input; empty/whitespace commits as null. */
export function parseJsonCellInput(text: string): JsonCellParseResult {
  if (text.trim() === '') return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `Not valid JSON: ${message}` };
  }
}

/** InlineInput validator for JSON cells: null when valid, error message otherwise. */
export function validateJsonCellText(text: string): string | null {
  const result = parseJsonCellInput(text);
  return result.ok ? null : result.error;
}

// Caveat: walks the parsed JSON value; an integer already rounded by the
// transport before reaching JS cannot be detected as distinct from 2^53.
export function hasUnsafeJsonInteger(value: unknown): boolean {
  if (typeof value === 'bigint') {
    return value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER);
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) && !Number.isSafeInteger(value);
  }
  if (Array.isArray(value)) return value.some(hasUnsafeJsonInteger);
  if (value !== null && typeof value === 'object') {
    return Object.values(value).some(hasUnsafeJsonInteger);
  }
  return false;
}

/** True when a decoded JSON cell value contains an unsafe integer and must stay read-only. */
export function isJsonCellReadOnly(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return false;
  if (typeof value === 'string') {
    try {
      return hasUnsafeJsonInteger(JSON.parse(value));
    } catch {
      return false;
    }
  }
  return hasUnsafeJsonInteger(value);
}
