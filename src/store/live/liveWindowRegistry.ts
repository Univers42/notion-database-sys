/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveWindowRegistry.ts                              :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { LiveMountRef } from './liveTypes';

const mounts = new Map<string, LiveMountRef>();
const subscriptions = new WeakMap<LiveMountRef, number>();
const eligible = new WeakSet<LiveMountRef>();
const editing = new Map<string, string>();
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(listener => listener());
}

export const liveWindowRegistry = {
  // The host can resubscribe to the same adapter or leave while its preload is in flight.
  track(id: string, ref: LiveMountRef, unsubscribe: () => void) {
    subscriptions.set(ref, (subscriptions.get(ref) ?? 0) + 1);
    if (eligible.has(ref)) liveWindowRegistry.set(id, ref);
    return () => {
      unsubscribe();
      const remaining = (subscriptions.get(ref) ?? 1) - 1;
      subscriptions.set(ref, remaining);
      if (!remaining) liveWindowRegistry.remove(id, ref);
    };
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  get(id: string) {
    return mounts.get(id);
  },
  set(id: string, ref: LiveMountRef) {
    eligible.add(ref);
    if (subscriptions.get(ref) === 0 || mounts.get(id) === ref) return;
    mounts.set(id, ref);
    notify();
  },
  remove(id: string, owner?: LiveMountRef) {
    if (owner && mounts.get(id) !== owner) return;
    if (mounts.delete(id)) notify();
  },
  edit(id: string, total?: string) {
    if (total === undefined) editing.delete(id);
    else editing.set(id, total);
    notify();
  },
  editingTotal(id: string) {
    return mounts.has(id) ? editing.get(id) : undefined;
  },
};
