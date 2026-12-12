/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveWindowQuery.ts                                 :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/05/18 21:19:17 by dlesieur          #+#    #+#             */
/*   Updated: 2026/05/18 21:19:17 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { isIncompleteFilter } from '../../lib/filter/filterHelpers.ts';
import type { Filter, SchemaProperty, Sort } from '../../types/database';
import { escapeLikePattern } from '../live/liveQueryTranslator.ts';
import type { WindowOrderKey } from './windowQuery';

type Column = Pick<SchemaProperty, 'id' | 'type' | 'options'>;
type Condition = Pick<Filter, 'propertyId' | 'operator' | 'value'>;
type Clause = Record<string, unknown>;

interface Inputs {
  properties: Readonly<Record<string, Column>>;
  filters: readonly Condition[];
  sorts: readonly Pick<Sort, 'propertyId' | 'direction'>[];
  search: string;
  filterConjunction?: 'and' | 'or';
}

const textTypes = new Set(['title', 'text', 'url', 'email', 'phone']);
// Caveat: search looks at the stored value of every column but these, so a row
// that only matches through a checkbox label, raw JSON/bytes or a related row's
// title is missed, where the in-memory search over 2,000 rows could find it.
// A number column is compared whole (12 finds 12, not 3120) and only when the
// query is a number: matching digits inside every number doubled the scan of a
// 13.5M-row table (10.3 s against 5.6 s, sqlite3 on geonames) past the page timeout.
const unsearched = new Set(['checkbox', 'id', 'relation']);
const numeric = new Map([
  ['equals', '$eq'], ['not_equals', '$ne'], ['greater_than', '$gt'],
  ['less_than', '$lt'], ['greater_than_or_equal', '$gte'], ['less_than_or_equal', '$lte'],
]);

// SQL drops a NULL cell from any negated comparison; the in-memory evaluator
// keeps it (an empty cell does "not contain" anything), so NULL is added back.
function orMissing(id: string, clause: Clause): Clause {
  return { $or: [{ [id]: { $null: true } }, clause] };
}

function numberClause(id: string, { operator, value }: Condition) {
  const op = numeric.get(operator);
  if (!op || !(typeof value === 'number' || (typeof value === 'string' && value.trim()))) return;
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  const clause = { [id]: { [op]: n } };
  return op === '$ne' ? orMissing(id, clause) : clause;
}

function textClause(id: string, { operator, value }: Condition) {
  if (typeof value !== 'string') return;
  const v = escapeLikePattern(value);
  const match = (pattern: string) => ({ [id]: { $ilike: pattern } });
  switch (operator) {
    case 'contains': return match(`%${v}%`);
    case 'not_contains': return orMissing(id, { $not: match(`%${v}%`) });
    case 'starts_with': return match(`${v}%`);
    case 'ends_with': return match(`%${v}`);
    case 'equals': return match(v);
    case 'not_equals': return orMissing(id, { $not: match(v) });
    default: return undefined;
  }
}

// Live options may be sampled from text, so enumerating them misses unseen
// case variants. SQLite folds ASCII only (even K can also match Kelvin K in JS).
// Numeric ids and date-like scalars trigger different branches of loose equality.
function literalOption(value: unknown): value is string {
  return typeof value === 'string' && /^[ -~]+$/.test(value) && !/[kK]/.test(value)
    && !Number.isFinite(Number(value)) && Number.isNaN(Date.parse(value));
}

function optionClause(id: string, { operator, value }: Condition): Clause | undefined {
  if (operator !== 'equals' && operator !== 'not_equals') return;
  const values: unknown[] = Array.isArray(value) ? value : [value];
  if (!values.length || !values.every(literalOption)) return;

  const exact = values.filter(item => !/[a-z]/i.test(item));
  const terms: Clause[] = values.filter(item => /[a-z]/i.test(item))
    .map(item => ({ [id]: { $ilike: escapeLikePattern(item) } }));
  if (exact.length) {
    terms.push({ [id]: exact.length === 1 ? { $eq: exact[0] } : { $in: exact } });
  }
  const match = terms.length === 1 ? terms[0] : { $or: terms };
  return operator === 'equals' ? match : orMissing(id, { $not: match });
}

function translate({ id, type, options }: Column, condition: Condition): Clause | undefined {
  const { operator } = condition;
  if (type === 'checkbox' && (operator === 'is_checked' || operator === 'is_not_checked')) {
    return { [id]: operator === 'is_checked' };
  }
  const option = type === 'select' || type === 'status';
  if (!option && type !== 'date' && !textTypes.has(type) && type !== 'number') return;
  if (operator === 'is_empty' || operator === 'is_not_empty') {
    // Aliases only change emptiness when they cross the blank/nonblank boundary.
    if (option && options?.some(item => (item.id === '') !== (item.value === ''))) return;
    const missing = { [id]: { $null: true } };
    const empty = type === 'number' ? missing : { $or: [missing, { [id]: '' }] };
    return operator === 'is_empty' ? empty : { $not: empty };
  }
  // mapLiveColumn retains a display flag, no storage guarantee. SQLite DATE
  // and DATETIME can mix local dates and instants that sort across local days.
  if (type === 'date') return;
  if (option) {
    if (options?.some(item => item.id !== item.value)) return;
    return optionClause(id, condition);
  }
  return type === 'number' ? numberClause(id, condition) : textClause(id, condition);
}

function searchClause({ properties, search }: Inputs, reasons: string[]) {
  const columns = Object.values(properties);
  if (!columns.length || columns.length > 40) {
    reasons.push('Search requires between 1 and 40 columns');
    return;
  }
  const pattern = `%${escapeLikePattern(search)}%`;
  const asNumber = search.trim() ? Number(search) : Number.NaN;
  const terms = columns.filter(({ type }) => !unsearched.has(type))
    .filter(({ type }) => type !== 'number' || Number.isFinite(asNumber))
    .map(({ id, type }): Clause => ({ [id]: type === 'number' ? { $eq: asNumber } : { $ilike: pattern } }));
  if (terms.length) return { $or: terms };
  reasons.push('Search has no text, number or date column to look in');
}

function planFilter(input: Inputs, reasons: string[]) {
  let clauses: Clause[] = [];
  for (const condition of input.filters) {
    if (isIncompleteFilter(condition)) continue;
    const { propertyId, operator } = condition;
    const column = input.properties[propertyId];
    const clause = column && translate(column, condition);
    if (clause) clauses.push(clause);
    else reasons.push(`Cannot apply ${operator} to ${propertyId} (${column?.type ?? 'unknown column'})`);
  }
  if (input.filterConjunction === 'or' && clauses.length > 1) {
    clauses = [{ $or: clauses }];
  }
  const search = input.search && searchClause(input, reasons);
  if (search) clauses.push(search);
  return clauses.length > 1 ? { $and: clauses } : clauses.at(0);
}

// Generated trees have at most six levels, including negated option lists.
function nodes(clause: Clause): number {
  const [[key, value]] = Object.entries(clause);
  if (key === '$not' && value && typeof value === 'object') return 1 + nodes(value as Clause);
  if ((key === '$and' || key === '$or') && Array.isArray(value)) {
    return 1 + (value as Clause[]).reduce((sum, child) => sum + nodes(child), 0);
  }
  return 1;
}

// Caveat: SQLite folds only ASCII, so É misses é where the client matches.
// Byte order puts Z before a where client locale sorting can put a first.
// Ascending SQLite puts NULL first while the client puts empty values last.
// Every column sorts by its stored value: a date kept as text sorts as text.
export function planWindowQuery(given: Inputs) {
  // A derived property (`__place`) has no engine column, and the router refuses the name.
  const stored = Object.entries(given.properties).filter(([id]) => !id.startsWith('__'));
  const input: Inputs = { ...given, properties: Object.fromEntries(stored) };
  const clientSide: string[] = [];
  const order = input.sorts.map(({ propertyId, direction }, index): WindowOrderKey => {
    if (!input.properties[propertyId]) clientSide.push(`Cannot sort ${propertyId} (unknown column)`);
    if (index >= 8) clientSide.push(`Sort on ${propertyId} exceeds eight keys`);
    return [propertyId, direction];
  });
  const filter = planFilter(input, clientSide);
  if (filter && nodes(filter) > 64) clientSide.push('Filter exceeds 64 nodes');
  return { order, filter, key: JSON.stringify({ order, filter }), clientSide };
}

export type WindowPlan = Pick<ReturnType<typeof planWindowQuery>, 'order' | 'filter' | 'key'>;
