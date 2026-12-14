/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   numberCellEdit.ts                                  :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/13 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/13 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { TOOL, type ColumnTool } from './columnTool';
import {
  cellNumberText, compareNumberText, numberTextToCell, parseNumberText, stepNumberText,
  type NumberRule,
} from './numberText';

const free: NumberRule = { scale: null, min: null, max: null, nullable: true };

// MySQL 8.0 / MariaDB YEAR(4) documented range: 1901–2155, plus 0000.
export const MYSQL_YEAR_RANGE = { min: '1901', max: '2155', zero: '0' } as const;

export function isNumberTool(tool: ColumnTool | undefined): tool is ColumnTool {
  return tool?.kind === TOOL.integer || tool?.kind === TOOL.year
    || tool?.kind === TOOL.decimal || tool?.kind === TOOL.float;
}

// Caveat: a year before 1000 or after 2999 held in an advisory YEAR column gets the
// text editor, not the stepper; it still saves as typed.
const FOUR_DIGIT_YEAR = /^[12]\d{3}$/;

function isFourDigitYearCell(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'number') return Number.isInteger(value) && value >= 1000 && value <= 2999;
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed === '' || FOUR_DIGIT_YEAR.test(trimmed);
}

export function usesNumberEditor(
  propertyType: string,
  tool: ColumnTool | undefined,
  value?: unknown,
): tool is ColumnTool {
  if (propertyType === 'number') return tool?.shownAsText === true || isNumberTool(tool);
  if (propertyType !== 'text' || !isNumberTool(tool)) return false;
  // Advisory year columns can hold arbitrary text alongside 4-digit years, so
  // non-year text keeps the plain text editor in smart mode.
  if (tool.advisory && tool.kind === TOOL.year && value !== undefined) {
    return isFourDigitYearCell(value);
  }
  return true;
}

export function isDeclaredYear(tool: ColumnTool): boolean {
  return tool.family === 'year' && !tool.advisory && !tool.hinted;
}

export function numberRuleOf(tool: ColumnTool, nullable: boolean): NumberRule {
  if (!isNumberTool(tool)) return { ...free, nullable };
  const { kind, min, max } = tool;
  const scale = kind === TOOL.integer || kind === TOOL.year ? 0 : kind === TOOL.decimal ? tool.scale : null;
  if (isDeclaredYear(tool)) {
    return { scale, min: min ?? MYSQL_YEAR_RANGE.min, max: max ?? MYSQL_YEAR_RANGE.max, nullable, allowZero: true };
  }
  return { scale, min, max, nullable };
}

export function editableNumberText(value: unknown, tool: ColumnTool): string | null | undefined {
  if (typeof value === 'string' && !value.trim()) return null;
  const text = cellNumberText(value, tool.kind === TOOL.float);
  if (tool.shownAsText && tool.loose && text !== undefined && text !== null) return String(value);
  if (isDeclaredYear(tool) && text === '0') return '0000';
  return text;
}

export type NumberRefusal =
  | 'not_a_number' | 'too_many_decimals' | 'out_of_range' | 'required' | 'not_exact';

export type NumberCommit =
  | { kind: 'write'; value: string | number | null }
  | { kind: 'unchanged' }
  | { kind: 'refused'; reason: NumberRefusal };

/** A number that cannot be edited here: engine-only identity columns, or values that lost digits. */
export function isLockedNumber(value: unknown, tool: ColumnTool): boolean {
  return tool.engineOnly || (typeof value !== 'string' && editableNumberText(value, tool) === undefined);
}

function isSameNumber(input: string, before: string | null): boolean {
  const typed = parseNumberText(input, free);
  if (!typed.ok) return false;
  if (typed.text === null || before === null) return typed.text === before;
  return compareNumberText(typed.text, before) === 0;
}

/** A hint is a tool, never a rule: the column stores text and accepts any text. */
function commitHintedText(input: string, previous: unknown, tool: ColumnTool): NumberCommit {
  const before = String(previous ?? '');
  if (input === before) return { kind: 'unchanged' };
  const parsed = parseNumberText(input, numberRuleOf(tool, true));
  if (!parsed.ok || parsed.text === null) return { kind: 'write', value: input };
  // The editor opens on canonical text ("12.5" for a stored "12.50"): the same number
  // typed back is a reopen, not an edit, so the stored spelling stays.
  const was = parseNumberText(before, free);
  const same = was.ok && was.text !== null && compareNumberText(parsed.text, was.text) === 0;
  return same ? { kind: 'unchanged' } : { kind: 'write', value: input };
}

const MAX_SAFE_INT_TEXT = String(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_INT_TEXT = String(Number.MIN_SAFE_INTEGER);

/** Whole-number columns whose declared bounds exceed 2^53 and decimal columns
 *  accept an exact digit string when a JS double would round; floats and
 *  unbounded integer tools without a 64-bit range keep `not_exact`. */
function allowsExactString(tool: ColumnTool): boolean {
  if (tool.kind === TOOL.decimal) return true;
  if (tool.kind !== TOOL.integer) return false;
  return (tool.max !== null && compareNumberText(tool.max, MAX_SAFE_INT_TEXT) > 0)
    || (tool.min !== null && compareNumberText(tool.min, MIN_SAFE_INT_TEXT) < 0);
}

export function commitNumberText(
  input: string, previous: unknown, tool: ColumnTool, nullable: boolean,
): NumberCommit {
  if (isLockedNumber(previous, tool)) return { kind: 'unchanged' };
  if (tool.shownAsText && tool.loose) {
    return input === String(previous ?? '') ? { kind: 'unchanged' } : { kind: 'write', value: input };
  }
  if (tool.hinted || (tool.advisory && tool.kind === TOOL.year)) {
    return commitHintedText(input, previous, tool);
  }
  // Existing data is never rewritten by reopening it: SQLite can already hold more
  // decimals than the column declares, or text that is not a number at all.
  const before = editableNumberText(previous, tool);
  if (before === undefined ? input === previous : isSameNumber(input, before)) {
    return { kind: 'unchanged' };
  }

  const parsed = parseNumberText(input, numberRuleOf(tool, nullable));
  if (!parsed.ok) return { kind: 'refused', reason: parsed.reason };
  if (parsed.text === null) return { kind: 'write', value: null };
  const value = numberTextToCell(parsed.text, previous, allowsExactString(tool));
  return value === undefined ? { kind: 'refused', reason: 'not_exact' } : { kind: 'write', value };
}

export function stepTypedNumber(
  input: string, direction: 1 | -1, tool: ColumnTool, nullable: boolean, currentYear = new Date().getFullYear(),
): { text: string } | { reason: NumberRefusal } {
  const parsed = parseNumberText(input, free);
  if (!parsed.ok) return { reason: parsed.reason };
  if (parsed.text === null && tool.kind === TOOL.year) return { text: String(currentYear) };
  const rule = numberRuleOf(tool, nullable);
  // Zero is a typed YEAR sentinel outside the step interval.
  if (rule.allowZero && rule.min !== null && parsed.text === '0') return { text: rule.min };
  const next = stepNumberText(parsed.text, direction, rule.allowZero ? { ...rule, allowZero: false } : rule, '0');
  if (parsed.text !== null && compareNumberText(parsed.text, next) === 0) return { reason: 'out_of_range' };
  return { text: next };
}

export function inexactNumberText(raw: string): string | undefined {
  const parsed = parseNumberText(raw, free);
  if (!parsed.ok || parsed.text === null) return undefined;
  return numberTextToCell(parsed.text, 0) === undefined ? parsed.text : undefined;
}

export function numberRefusalText(reason: NumberRefusal, rule: NumberRule): string {
  const { scale, min, max } = rule;
  switch (reason) {
    case 'not_a_number':
      return scale === 0 ? 'Enter a whole number, for example 12.' : 'Enter a number, for example 12.5.';
    case 'too_many_decimals':
      if (scale === 0) return 'This column holds whole numbers only.';
      return `This column keeps at most ${scale} decimal${scale === 1 ? '' : 's'}.`;
    case 'out_of_range':
      if (rule.allowZero && min !== null && max !== null) return `Enter 0000 or a year between ${min} and ${max}.`;
      if (min === null) return `Enter a number of at most ${max}.`;
      if (max === null) return `Enter a number of at least ${min}.`;
      return `Enter a number between ${min} and ${max}.`;
    case 'required': return 'This column cannot be empty.';
    case 'not_exact': return 'This number has more digits than can be saved exactly from here.';
  }
}
