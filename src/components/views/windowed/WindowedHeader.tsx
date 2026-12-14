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
import { PropIcon } from '../../../constants/propertyIcons';
import type { SchemaProperty } from '../../../types/database';
import type { WindowColumn } from '../../../store/window/windowQuery';

interface HeaderProps {
  first: number;
  offset: number;
  columns: readonly (WindowColumn & { prop?: SchemaProperty })[];
}

export function WindowedHeader({ first, offset, columns }: HeaderProps) {
  return (
    <div role="row"
      className="flex h-[34px] border-b border-line bg-surface-secondary text-xs font-medium text-ink-muted">
      <div role="columnheader" className="w-[72px] shrink-0 border-r border-line px-2 leading-[34px]">#</div>
      <div className="flex" style={{ marginLeft: offset }}>
        {columns.map(({ name, type, prop }, index) => (
          <div role="columnheader" aria-colindex={first + index + 2} key={first + index}
            className="flex w-[180px] items-center gap-2 border-r border-line px-2">
            {prop && <PropIcon type={prop.type} className="w-3.5 h-3.5 shrink-0 text-ink-muted" />}
            <span className="truncate text-ink-secondary">{prop?.name ?? name}</span>
            <span className="max-w-[40%] truncate font-mono text-[10px]">{prop?.nativeType || type}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
