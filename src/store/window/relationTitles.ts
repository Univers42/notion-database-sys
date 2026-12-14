/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   relationTitles.ts                                  :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { LiveMountRef } from '../live/liveTypes';
import type { DecodedWindowBlock } from './windowQuery';

type Lookup = (target: LiveMountRef, keys: string[]) => Promise<ReadonlyMap<string, string>>;
type Listener = () => void;

const limit = 50_000;
const chunk = 1000;

export function createRelationTitles(lookup: Lookup) {
  const targets = new Map<string, ReturnType<typeof createTarget>>();
  const listeners = new Set<Listener>();
  let version = 0;
  function publish() {
    listeners.forEach(listener => listener());
  }
  return {
    target(id: string, mount: LiveMountRef) {
      let target = targets.get(id);
      if (!target) {
        target = createTarget(mount, lookup, () => ++version, publish);
        targets.set(id, target);
      }
      return target;
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

function blockRequests(want: (keys: Iterable<string>) => void, generation: () => number) {
  // Caveat: blocks are immutable. Optimistic changes live in a separate edit overlay.
  const seen = new WeakMap<DecodedWindowBlock, Map<number, number>>();
  return (block: DecodedWindowBlock, col: number) => {
    const columns = seen.get(block) ?? new Map<number, number>();
    if (columns.get(col) === generation()) return;
    columns.set(col, generation());
    seen.set(block, columns);
    const keys = new Set<string>();
    for (let row = 0; row < block.rowCount; row++) {
      const value = block.rows[row][col];
      if (value != null && !block.tagsByCell.has(row * block.colCount + col)) keys.add(String(value));
    }
    want(keys);
  };
}

function requestQueue(titles: ReadonlyMap<string, string | null>, load: (keys: string[], retry: boolean) => Promise<void>,
  pending: Set<string>) {
  const queued: string[] = [];
  function flush() {
    for (let i = 0; i < queued.length; i += chunk) void load(queued.slice(i, i + chunk), true);
    queued.length = 0;
  }

  function want(keys: Iterable<string>) {
    for (const key of keys) {
      if (titles.has(key) || pending.has(key)) continue;
      if (!queued.length) queueMicrotask(flush);
      pending.add(key);
      queued.push(key);
    }
  }

  return want;
}

function createTarget(mount: LiveMountRef, lookup: Lookup, advance: () => number, publish: Listener) {
  // Caveat: titles follow the grid lifetime. Another writer's renames appear on reload.
  const titles = new Map<string, string | null>();
  const versions = new Map<string, number>();
  const pending = new Set<string>();
  let generation = 0;

  async function load(keys: string[], retry: boolean) {
    try {
      const result = await lookup(mount, keys);
      const revision = advance();
      for (const key of keys) {
        pending.delete(key);
        titles.set(key, result.get(key) ?? null);
        versions.set(key, revision);
        if (titles.size > limit) {
          trim(titles, versions);
          generation++;
        }
      }
    } catch {
      // Caveat: one delayed retry covers brief outages. Longer ones leave the key visible.
      if (retry) setTimeout(() => void load(keys, false), 5000);
      else keys.forEach(key => pending.delete(key));
      return;
    }
    publish();
  }

  const want = requestQueue(titles, load, pending);
  return {
    want, wantBlock: blockRequests(want, () => generation), table: mount.table,
    get generation() { return generation; },
    version: (key: string) => versions.get(key) ?? 0,
    title: (key: string) => titles.get(key),
  };
}

// Caveat: FIFO can evict frequently used keys. Revisit their blocks after eviction.
function trim(titles: Map<string, string | null>, versions: Map<string, number>) {
  let remaining = Math.ceil(titles.size / 2);
  for (const key of titles.keys()) {
    titles.delete(key);
    versions.delete(key);
    if (--remaining === 0) break;
  }
}

export type RelationTarget = ReturnType<typeof createTarget>;
