import React from 'react';
import { cn } from '../utils/cn';

export function PropertyRowRefusal({ reason }: Readonly<{ reason: string | null }>) {
  if (reason === null) return null;

  return (
    <div role="alert" className={cn('text-[11px] text-danger-text mt-0.5 leading-tight')}>
      Not saved: {reason}
    </div>
  );
}
