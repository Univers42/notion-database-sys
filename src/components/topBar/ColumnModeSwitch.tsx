/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   ColumnModeSwitch.tsx                               :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/06/09 12:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/06/09 12:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React from 'react';
import { columnViewStore } from '../../store/live/columnViewStore';
import { useColumnView } from '../../store/live/useColumnView';
import { cn } from '../../utils/cn';

const options = [
  { value: 'raw', label: 'Raw', title: 'Raw: each column is edited as the type the database declares.' },
  { value: 'smart', label: 'Smart', title: 'Smart: a column also gets a faster tool when its values allow it. Types and stored values do not change.' },
] as const;

export function ColumnModeSwitch({ databaseId }: Readonly<{ databaseId: string }>) {
  const { mode } = useColumnView(databaseId);

  function handleKey(event: React.KeyboardEvent<HTMLDivElement>) {
    const { key } = event;
    if (!['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    const index = key === 'ArrowLeft' || key === 'ArrowUp' ? 0 : 1;
    columnViewStore.setMode(databaseId, options[index].value);
    event.currentTarget.querySelectorAll('button')[index]?.focus();
  }

  return (
    <div role="radiogroup" aria-label="Column tools" onKeyDown={handleKey}
      className={cn('flex items-center rounded-full bg-surface-tertiary p-0.5')}>
      {options.map(({ value, label, title }) => (
        <button key={value} type="button" role="radio" title={title}
          aria-checked={mode === value} tabIndex={mode === value ? 0 : -1}
          onClick={() => columnViewStore.setMode(databaseId, value)}
          className={cn('rounded-full px-2 py-1 text-xs font-medium transition-colors',
            mode === value ? 'bg-surface-primary text-ink-body shadow-sm' : 'text-ink-muted hover:text-hover-text-strong')}>
          {label}
        </button>
      ))}
    </div>
  );
}
