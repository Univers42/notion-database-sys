/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   WindowedHeader.tsx                                 :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React from 'react';
import type { WindowColumn } from '../../../store/window/windowQuery';
import { columnWindow } from './windowedLayout';

export function visibleColumns(columns: readonly WindowColumn[], left: number, width: number) {
  const { first, end, offset } = columnWindow(left, width, columns.length);
  return { first, offset, columns: columns.slice(first, end) };
}

export type VisibleColumns = ReturnType<typeof visibleColumns>;

export function WindowedHeader({ first, offset, columns }: VisibleColumns) {
  return (
    <div role="row"
      className="flex h-[34px] border-b border-line bg-surface-secondary text-xs font-medium text-ink-muted">
      <div role="columnheader" className="w-[72px] shrink-0 border-r border-line px-2 leading-[34px]">#</div>
      <div className="flex" style={{ marginLeft: offset }}>
        {columns.map(({ name, type }, index) => (
          <div role="columnheader" aria-colindex={first + index + 2} key={first + index}
            className="flex w-[180px] items-center gap-2 border-r border-line px-2">
            <span className="truncate text-ink-secondary">{name}</span>
            <span className="truncate text-xs">{type}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
