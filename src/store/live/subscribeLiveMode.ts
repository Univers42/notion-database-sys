/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   subscribeLiveMode.ts                               :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/10/30 05:40:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { columnViewStore } from './columnViewStore';

export function subscribeLiveMode(databaseId: string, reload: () => void): () => void {
  let mode = columnViewStore.get(databaseId).mode;
  return columnViewStore.subscribe(() => {
    const next = columnViewStore.get(databaseId).mode;
    if (next === mode) return;
    mode = next;
    reload();
  });
}
