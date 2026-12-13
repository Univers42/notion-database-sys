/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   NumberStepInput.tsx                                :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/05/18 21:19:17 by dlesieur          #+#    #+#             */
/*   Updated: 2026/05/18 21:19:17 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { PropertyValue } from '../../../../types/database';
import type { ColumnTool } from '../../../../store/live/columnTool';
import {
  commitNumberText, editableNumberText, isLockedNumber, isNumberTool, numberRefusalText,
  numberRuleOf, stepTypedNumber, type NumberRefusal,
} from '../../../../store/live/numberCellEdit';
import { cn } from '../../../../utils/cn';
import { safeString } from '../../../../utils/safeString';
import type { CellRendererProps } from '../CellRenderer';

type Props = Readonly<{
  value: PropertyValue;
  seed?: string;
  tool: ColumnTool;
  nullable: boolean;
  label: string;
  onChange: (v: PropertyValue) => void;
  onStop: () => void;
  tableRef: React.RefObject<HTMLDivElement | null>;
}>;

function useNumberEdit(props: Props) {
  const { value, tool, nullable, onStop, onChange, tableRef } = props;
  const readOnly = isLockedNumber(value, tool);
  // Text that is not a number (a loose SQLite column holds anything) opens as it is.
  const [local, setLocal] = useState(props.seed ?? editableNumberText(value, tool) ?? safeString(value));
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const committed = useRef(false);
  const rule = numberRuleOf(tool, nullable);

  function refuse(reason: NumberRefusal) {
    setInvalid(true);
    input.current?.setCustomValidity(numberRefusalText(reason, rule));
    input.current?.reportValidity();
  }
  function change(text: string) {
    setInvalid(false);
    input.current?.setCustomValidity('');
    setLocal(text);
  }
  function step(direction: 1 | -1) {
    const result = stepTypedNumber(local, direction, tool, nullable);
    if ('reason' in result) refuse(result.reason);
    else change(result.text);
  }
  function finish(action: 'Enter' | 'Escape' | 'blur') {
    if (committed.current) return;
    committed.current = true;
    if (!readOnly && action !== 'Escape') {
      const result = commitNumberText(local, value, tool, nullable);
      if (result.kind === 'refused' && action === 'Enter') {
        committed.current = false;
        return refuse(result.reason);
      }
      if (result.kind === 'write') onChange(result.value);
    }
    onStop();
    if (action !== 'blur') tableRef.current?.focus();
  }
  return { input, local, readOnly, rule, invalid, change, step, finish };
}

function StepButtons({ step }: Readonly<{ step: (direction: 1 | -1) => void }>) {
  function button(direction: 1 | -1) {
    const Icon = direction === 1 ? ChevronUp : ChevronDown;
    return (
      <button type="button" tabIndex={-1} aria-label={direction === 1 ? 'Increase' : 'Decrease'}
        className={cn('flex h-[10px] items-center text-ink-muted hover:text-hover-text-strong')}
        onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }}
        onClick={e => { e.stopPropagation(); step(direction); }}>
        <Icon className={cn('w-3 h-3')} />
      </button>
    );
  }
  return <div className={cn('flex flex-col')}>{button(1)}{button(-1)}</div>;
}

function finiteValue(text: string | null) {
  if (!text?.trim()) return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

export function NumberStepInput(props: Props): React.ReactElement {
  const { input, local, readOnly, rule, invalid, change, step, finish } = useNumberEdit(props);
  const arrows = !readOnly && isNumberTool(props.tool);
  React.useEffect(() => {
    const el = input.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [input]);

  function keyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish(e.key);
    } else if (arrows && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      e.stopPropagation();
      step(e.key === 'ArrowUp' ? 1 : -1);
    }
  }

  return (
    <div className={cn('flex items-center gap-1')}>
      <input ref={input} type="text" name="cell-value" data-writing-surface autoComplete="off"
        className={cn('block w-full min-w-0 bg-transparent outline-none text-sm tabular-nums text-ink')}
        readOnly={readOnly} value={readOnly ? safeString(props.value) : local}
        title={readOnly ? 'This number is too large to edit exactly here.' : undefined}
        role={readOnly ? undefined : 'spinbutton'} aria-label={props.label} aria-invalid={invalid || undefined}
        inputMode={rule.scale === 0 ? 'numeric' : 'decimal'}
        aria-valuemin={readOnly ? undefined : finiteValue(rule.min)}
        aria-valuemax={readOnly ? undefined : finiteValue(rule.max)}
        aria-valuenow={readOnly ? undefined : finiteValue(local)}
        aria-valuetext={readOnly ? undefined : local}
        onChange={e => change(e.target.value)} onBlur={() => finish('blur')} onKeyDown={keyDown} />
      {arrows && <StepButtons step={step} />}
    </div>
  );
}

export function renderNumberTool(p: CellRendererProps & { tool: ColumnTool }): React.ReactNode {
  return (
    <NumberStepInput value={p.value} seed={p.editSeed} tool={p.tool} nullable={p.prop.nullable !== false}
      label={p.prop.name} onChange={v => p.onUpdate(p.page.id, p.prop.id, v)}
      onStop={p.onStopEditing} tableRef={p.tableRef} />
  );
}
