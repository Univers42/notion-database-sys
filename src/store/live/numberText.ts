/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   numberText.ts                                      :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/13 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/13 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * Exact decimal-text arithmetic for number cells: parse what a person types,
 * step it by 10^-scale, compare it and write it back. Every calculation runs on
 * BigInt scaled integers, never on JS floats, so 0.1 + 0.2 stays 0.3 and digits
 * beyond 2^53 are neither rounded nor silently lost. Pure: no React, no store.
 */

export interface NumberRule {
  /** 0 = whole numbers; n > 0 = exactly n decimals; null = any decimals (floating point). */
  scale: number | null;
  /** Inclusive bounds as canonical decimal text, null = unbounded. */
  min: string | null;
  max: string | null;
  nullable: boolean;
  /** MySQL/MariaDB YEAR accepts 0000 outside 1901–2155. */
  allowZero?: boolean;
}

export type NumberParse =
  | { ok: true; text: string | null }
  | { ok: false; reason: 'not_a_number' | 'too_many_decimals' | 'out_of_range' | 'required' };

/** A signed scaled integer: value = digits × 10^-scale, scale always >= 0. */
interface Decimal {
  value: bigint;
  scale: number;
}

// Caveat: a decimal comma is refused, not guessed — `1,5` means 1.5 in French and
// `1,500` means 1500 in English, and a wrong guess writes a wrong number. `[0-9]`
// (not \d) also refuses non-ASCII digits such as `٣` or `１２`.
const GRAMMAR = /^([+-]?)([0-9]*)(?:\.([0-9]*))?(?:[eE]([+-]?[0-9]+))?$/;

// Caveat: |exponent| > 400 is refused to keep the point-shift bounded; a genuinely
// larger exponent is rejected rather than expanded into an enormous string.
function parseExponent(expText: string | undefined): number | null {
  if (expText === undefined) return 0;
  const digits = expText.replace(/^[+-]/, '').replace(/^0+(?=[0-9])/, '');
  if (digits.length > 3) return null;
  const magnitude = BigInt(digits);
  if (magnitude > 400n) return null;
  return Number(magnitude) * (expText[0] === '-' ? -1 : 1);
}

function parseDecimal(input: string): Decimal | null {
  const match = GRAMMAR.exec(input.trim());
  if (!match) return null;
  const intPart = match[2];
  const fracPart = match[3] ?? '';
  if (intPart === '' && fracPart === '') return null;
  const exp = parseExponent(match[4]);
  if (exp === null) return null;
  let value = BigInt((match[1] === '-' ? '-' : '') + intPart + fracPart);
  let scale = fracPart.length - exp;
  if (scale < 0) {
    value *= 10n ** BigInt(-scale);
    scale = 0;
  }
  return { value, scale };
}

/** Contract boundary: callers pass canonical text, so a non-number here is a bug. */
function decimalOf(text: string): Decimal {
  const decimal = parseDecimal(text);
  if (!decimal) throw new Error(`not decimal text: ${text}`);
  return decimal;
}

function atScale(decimal: Decimal, scale: number): bigint {
  return decimal.value * 10n ** BigInt(scale - decimal.scale);
}

function compareDecimals(a: Decimal, b: Decimal): number {
  const scale = Math.max(a.scale, b.scale);
  const left = atScale(a, scale);
  const right = atScale(b, scale);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Move to exactly `scale` fraction digits; null when non-zero digits would drop. */
function rescale(decimal: Decimal, scale: number): Decimal | null {
  if (decimal.scale === scale) return decimal;
  if (decimal.scale < scale) return { value: atScale(decimal, scale), scale };
  const factor = 10n ** BigInt(decimal.scale - scale);
  if (decimal.value % factor !== 0n) return null;
  return { value: decimal.value / factor, scale };
}

function renderDecimal(decimal: Decimal, trimZeros: boolean): string {
  const negative = decimal.value < 0n;
  const abs = (negative ? -decimal.value : decimal.value).toString().padStart(decimal.scale + 1, '0');
  const cut = abs.length - decimal.scale;
  const intPart = abs.slice(0, cut);
  const fracPart = trimZeros ? abs.slice(cut).replace(/0+$/, '') : abs.slice(cut);
  const sign = negative ? '-' : '';
  return fracPart === '' ? sign + intPart : `${sign}${intPart}.${fracPart}`;
}

function outsideRange(text: string, rule: NumberRule): boolean {
  if (rule.allowZero && compareNumberText(text, '0') === 0) return false;
  if (rule.min !== null && compareNumberText(text, rule.min) < 0) return true;
  return rule.max !== null && compareNumberText(text, rule.max) > 0;
}

/** What a person typed → canonical decimal text (null = empty cell), or why not. */
export function parseNumberText(input: string, rule: NumberRule): NumberParse {
  const trimmed = input.trim();
  if (trimmed === '') {
    return rule.nullable ? { ok: true, text: null } : { ok: false, reason: 'required' };
  }
  const decimal = parseDecimal(trimmed);
  if (!decimal) return { ok: false, reason: 'not_a_number' };
  const aligned = rule.scale === null ? decimal : rescale(decimal, rule.scale);
  if (!aligned) return { ok: false, reason: 'too_many_decimals' };
  const text = renderDecimal(aligned, rule.scale === null);
  if (outsideRange(text, rule)) return { ok: false, reason: 'out_of_range' };
  return { ok: true, text };
}

/** Exact comparison of two canonical texts: -1, 0 or 1. "1.50" equals "1.5". */
export function compareNumberText(a: string, b: string): number {
  return compareDecimals(decimalOf(a), decimalOf(b));
}

function stepOf(scale: number | null): Decimal {
  return { value: 1n, scale: scale ?? 0 };
}

function addStep(decimal: Decimal, step: Decimal, direction: 1 | -1): Decimal {
  const scale = Math.max(decimal.scale, step.scale);
  const delta = atScale(step, scale);
  return { value: atScale(decimal, scale) + (direction === 1 ? delta : -delta), scale };
}

function clampToRange(decimal: Decimal, rule: NumberRule): Decimal {
  const min = rule.min === null ? null : decimalOf(rule.min);
  const max = rule.max === null ? null : decimalOf(rule.max);
  if (min && compareDecimals(decimal, min) < 0) return min;
  if (max && compareDecimals(decimal, max) > 0) return max;
  return decimal;
}

function canonicalForRule(decimal: Decimal, scale: number | null): string {
  const aligned = scale === null ? decimal : (rescale(decimal, scale) ?? decimal);
  return renderDecimal(aligned, scale === null);
}

/** One arrow press. `text` is canonical (or null for an empty cell). */
export function stepNumberText(
  text: string | null, direction: 1 | -1, rule: NumberRule, emptyStart?: string,
): string {
  const step = stepOf(rule.scale);
  if (text === null) {
    const started = emptyStart === undefined
      ? addStep({ value: 0n, scale: step.scale }, step, direction) : decimalOf(emptyStart);
    return canonicalForRule(clampToRange(started, rule), rule.scale);
  }
  const current = decimalOf(text);
  if (rule.allowZero) {
    if (compareNumberText(text, '0') === 0 && direction === 1 && rule.min !== null) return rule.min;
    if (rule.min !== null && compareNumberText(text, rule.min) === 0 && direction === -1) return '0';
  }
  if (outsideRange(text, rule)) {
    // Existing data outside the bounds must not be rewritten: a step toward the
    // range moves by exactly one step (never jumps to the bound), a step away is a no-op.
    const towardMin = rule.min !== null && direction === 1 && compareNumberText(text, rule.min) < 0;
    const towardMax = rule.max !== null && direction === -1 && compareNumberText(text, rule.max) > 0;
    if (!towardMin && !towardMax) return text;
    return canonicalForRule(addStep(current, step, direction), rule.scale);
  }
  return canonicalForRule(clampToRange(addStep(current, step, direction), rule), rule.scale);
}

function canonicalText(source: string): string | undefined {
  const decimal = parseDecimal(source);
  return decimal ? renderDecimal(decimal, true) : undefined;
}

/** True for text that is already a number in canonical form ("7", "-2.5"; not "007", "1e3"). */
export function isCanonicalNumberText(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  const first = value.charCodeAt(0);
  if (first !== 45 && (first < 48 || first > 57)) return false;
  return canonicalText(value) === value;
}

/** Coerce decimal text to a double only when JSON can print the same numeric value. */
export function coerceNumberTextToDouble(text: string): number | string | null {
  const canonical = canonicalText(text);
  if (canonical === undefined) return null;
  const candidate = Number(text);
  if (!Number.isFinite(candidate)) return null;
  const printed = canonicalText(String(candidate));
  if (printed !== undefined && compareNumberText(printed, canonical) === 0) return candidate;
  return text;
}

/**
 * A loaded cell value → canonical text; null for an empty cell; undefined when
 * the cell is not a number the tools may touch.
 *
 * `storedAsFloat` says the column stores IEEE doubles, so a JS number IS the
 * stored value. Anywhere else a whole number beyond 2^53 lost digits on its way
 * here (2**53 and 2**53+1 arrive as the same number) and stays read-only. Text
 * cells are exact whatever their length.
 */
export function cellNumberText(value: unknown, storedAsFloat: boolean): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return canonicalText(value);
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (!storedAsFloat && Number.isInteger(value) && !Number.isSafeInteger(value)) return undefined;
  return canonicalText(String(value));
}

/** Canonical text → the value to write, in the encoding of the cell it replaces;
 *  undefined when a JS number cannot hold it exactly (unless `allowExactString`
 *  is set, in which case the canonical text is returned instead of rounding). */
export function numberTextToCell(
  text: string, previous: unknown, allowExactString = false,
): string | number | undefined {
  if (typeof previous === 'string') return text;
  const candidate = Number(text);
  // Refuse the edit rather than round: what JSON will print for this number
  // must be the same value as the text.
  const printed = canonicalText(String(candidate));
  if (printed !== undefined && compareNumberText(printed, text) === 0) return candidate;
  return allowExactString ? text : undefined;
}
