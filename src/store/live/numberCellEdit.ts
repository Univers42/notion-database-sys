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

export function isNumberTool(tool: ColumnTool | undefined): tool is ColumnTool {
  return tool?.kind === TOOL.integer || tool?.kind === TOOL.year
    || tool?.kind === TOOL.decimal || tool?.kind === TOOL.float;
}

export function usesNumberEditor(propertyType: string, tool: ColumnTool | undefined): tool is ColumnTool {
  if (propertyType === 'number') return tool?.shownAsText === true || isNumberTool(tool);
  return propertyType === 'text' && isNumberTool(tool);
}

export function numberRuleOf(tool: ColumnTool, nullable: boolean): NumberRule {
  if (!isNumberTool(tool)) return { ...free, nullable };
  const { kind, min, max } = tool;
  const scale = kind === TOOL.integer || kind === TOOL.year ? 0 : kind === TOOL.decimal ? tool.scale : null;
  return { scale, min, max, nullable };
}

export function editableNumberText(value: unknown, tool: ColumnTool): string | null | undefined {
  if (typeof value === 'string' && !value.trim()) return null;
  return cellNumberText(value, tool.kind === TOOL.float);
}

export type NumberRefusal =
  | 'not_a_number' | 'too_many_decimals' | 'out_of_range' | 'required' | 'not_exact';

export type NumberCommit =
  | { kind: 'write'; value: string | number | null }
  | { kind: 'unchanged' }
  | { kind: 'refused'; reason: NumberRefusal };

/** A number that lost digits on its way here: no edit can start from it exactly. */
export function isLockedNumber(value: unknown, tool: ColumnTool): boolean {
  return typeof value !== 'string' && editableNumberText(value, tool) === undefined;
}

function isSameNumber(input: string, before: string | null): boolean {
  const typed = parseNumberText(input, free);
  if (!typed.ok) return false;
  if (typed.text === null || before === null) return typed.text === before;
  return compareNumberText(typed.text, before) === 0;
}

export function commitNumberText(
  input: string, previous: unknown, tool: ColumnTool, nullable: boolean,
): NumberCommit {
  if (isLockedNumber(previous, tool)) return { kind: 'unchanged' };
  // Existing data is never rewritten by reopening it: SQLite can already hold more
  // decimals than the column declares, or text that is not a number at all.
  const before = editableNumberText(previous, tool);
  if (before === undefined ? input === previous : isSameNumber(input, before)) {
    return { kind: 'unchanged' };
  }

  const parsed = parseNumberText(input, numberRuleOf(tool, nullable));
  if (!parsed.ok) return { kind: 'refused', reason: parsed.reason };
  if (parsed.text === null) return { kind: 'write', value: null };
  const value = numberTextToCell(parsed.text, previous);
  return value === undefined ? { kind: 'refused', reason: 'not_exact' } : { kind: 'write', value };
}

export function stepTypedNumber(
  input: string, direction: 1 | -1, tool: ColumnTool, nullable: boolean,
): { text: string } | { reason: NumberRefusal } {
  const parsed = parseNumberText(input, free);
  if (!parsed.ok) return { reason: parsed.reason };
  return { text: stepNumberText(parsed.text, direction, numberRuleOf(tool, nullable)) };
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
      if (min === null) return `Enter a number of at most ${max}.`;
      if (max === null) return `Enter a number of at least ${min}.`;
      return `Enter a number between ${min} and ${max}.`;
    case 'required': return 'This column cannot be empty.';
    case 'not_exact': return 'This number has more digits than can be saved exactly from here.';
  }
}
