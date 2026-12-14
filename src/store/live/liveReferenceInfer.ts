/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveReferenceInfer.ts                              :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/26 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/26 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/**
 * Engine-agnostic foreign-key-by-convention. A key column — snake `<base>_id` /
 * `<base>_ref`, camel `<base>Id` / `<base>ID` / `<base>Ref`, Pascal `<Base>Id` /
 * `<Base>ID` — whose base resolves to a SIBLING table on the same mount is surfaced
 * as a `references` so the grid renders it as a relation (a tag showing the
 * referenced record's title) instead of a bare number. This fills the gap for
 * engines that don't report real FK metadata (sqlite, mssql, mongo, dynamodb);
 * postgres/mysql already carry real `references` from information_schema and
 * always win. Mirrors the query-router graph heuristic
 * (`graph.generators.ts:fkBase/pluralCandidates`). Only same-mount targets are
 * inferred — the grid can't resolve a relation into another mount. Pure.
 */

import type { LiveMountTableSet } from './liveCrossMount';
import type {
  LiveColumnSchema,
  LiveForeignKeyRef,
  LiveSchemaResponse,
  LiveTableSchema,
} from './liveTypes';

/** Ownership/tenancy stamps that look like FKs but collapse every row onto one
 *  owner — never a meaningful relation. Keys are lower-cased so the camel and
 *  Pascal spellings (`ownerId`, `OwnerID`, `TenantId`) are stamped too. */
const FK_STAMPS = new Set(['owner_id', 'tenant_id', 'owner_pk', 'owner', 'ownerid', 'tenantid']);

const FK_SUFFIXES = ['_id', '_ref', 'Id', 'ID', 'Ref'];

/** The reference base of a key column — snake `<base>_id`/`_ref`, camel
 *  `<base>Id`/`ID`/`Ref`, Pascal `<Base>Id`/`ID` — first letter lower-cased for
 *  matching, else null. A bare suffix (`id`, `Id`, `ID`, `Ref`) has no base.
 *  Caveat: name-based, so `parentId` without a `parents` table is not a
 *  relation (under-reporting), and a column that merely ends in Id while
 *  meaning something else is over-reported when a table of that name exists. */
function fkBase(field: string): string | null {
  if (FK_STAMPS.has(field.toLowerCase())) return null;
  for (const suffix of FK_SUFFIXES) {
    if (field.length > suffix.length && field.endsWith(suffix)) {
      const base = field.slice(0, -suffix.length);
      return base.charAt(0).toLowerCase() + base.slice(1);
    }
  }
  return null;
}

/** Candidate table names for a base: singular + common plural inflections
 *  (`device`→[device, devices]; `company`→[…, companies]; `box`→[…, boxes]). */
function pluralCandidates(base: string): string[] {
  const out = [base, `${base}s`];
  if (/[^aeiou]y$/.test(base)) out.push(`${base.slice(0, -1)}ies`);
  if (/(s|x|z|ch|sh)$/.test(base)) out.push(`${base}es`);
  return out;
}

/** A schema with convention-inferred `references` filled in. Real FK metadata
 *  is kept as-is; returns the SAME object when nothing was inferred. */
export function inferLiveReferences(
  schema: LiveSchemaResponse,
  ownDbId?: string,
  crossMount?: LiveMountTableSet[],
): LiveSchemaResponse {
  const byName = new Map<string, LiveTableSchema>();
  for (const table of schema.tables) byName.set(table.name.toLowerCase(), table);
  const others = (crossMount ?? []).filter((mount) => mount.dbId !== ownDbId);
  const resolve = (base: string): LiveForeignKeyRef | null => resolveFkTarget(base, byName, others);
  let anyChange = false;
  const tables = schema.tables.map((table) => {
    let tableChanged = false;
    const columns = table.columns.map((column) => {
      const inferred = inferColumnReference(column, table, resolve);
      if (inferred !== column) {
        tableChanged = true;
        anyChange = true;
      }
      return inferred;
    });
    return tableChanged ? { ...table, columns } : table;
  });
  return anyChange ? { ...schema, tables } : schema;
}

/** Resolve a FK base to a target ref: own mount first (same-mount, no dbId),
 *  else exactly ONE other mount owning the table (cross-mount, carries dbId);
 *  ambiguous (≥2 other mounts) or unknown → null. The same-mount target column
 *  is the target's primary key; a composite or absent PK can't address one
 *  record, so nothing is inferred. Mirrors the query-router graph
 *  `resolveTarget`. */
function resolveFkTarget(
  base: string,
  byName: Map<string, LiveTableSchema>,
  others: LiveMountTableSet[],
): LiveForeignKeyRef | null {
  const candidates = pluralCandidates(base.toLowerCase());
  for (const candidate of candidates) {
    const hit = byName.get(candidate);
    if (hit) {
      const pk = hit.primary_key.length === 1 ? hit.primary_key[0] : undefined;
      return pk === undefined ? null : { table: hit.name, column: pk };
    }
  }
  let found: LiveForeignKeyRef | null = null;
  let matches = 0;
  for (const mount of others) {
    const table = mount.tables.find((name) => candidates.includes(name.toLowerCase()));
    if (table) {
      found = { table, column: 'id', dbId: mount.dbId };
      matches += 1;
    }
  }
  return matches === 1 ? found : null;
}

/** One column → itself, or a copy with a convention `references` when its name
 *  is a key spelling resolving to another table (same mount, or exactly one
 *  other mount). Real FKs, the own table's primary key (`_id` in a Mongo
 *  collection, `CustomerID` in Customers) and same-mount self-references are
 *  left as-is. */
function inferColumnReference(
  column: LiveColumnSchema,
  ownTable: LiveTableSchema,
  resolve: (base: string) => LiveForeignKeyRef | null,
): LiveColumnSchema {
  if (column.references || ownTable.primary_key.includes(column.name)) return column;
  const base = fkBase(column.name);
  if (base === null) return column;
  const target = resolve(base);
  if (target === null || (target.dbId === undefined && target.table === ownTable.name)) return column;
  return { ...column, references: target };
}

/**
 * Whether inferring `table`'s references needs other mounts' table lists. Fetching them
 * costs one schema call per mount the user has (19 on one page load, a 503 from an
 * unrelated engine among them), and a key the engine reports or a sibling table answers
 * needs none of that (#264).
 */
export function needsCrossMountCatalog(schema: LiveSchemaResponse, table: LiveTableSchema): boolean {
  const siblings = new Set(schema.tables.map((candidate) => candidate.name.toLowerCase()));
  return table.columns.some((column) => {
    if (column.references || table.primary_key.includes(column.name)) return false;
    const base = fkBase(column.name);
    return base !== null && !pluralCandidates(base.toLowerCase()).some((name) => siblings.has(name));
  });
}
