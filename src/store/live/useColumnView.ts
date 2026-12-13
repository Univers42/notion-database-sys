/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   useColumnView.ts                                   :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import { useSyncExternalStore } from 'react';
import type { ColumnView } from './columnTool';
import { columnViewStore } from './columnViewStore';

export function useColumnView(databaseId: string): ColumnView {
  const read = () => columnViewStore.get(databaseId);
  return useSyncExternalStore(columnViewStore.subscribe, read, read);
}
