/**
 * A person's photo inside a round avatar slot, or the fallback (initials) when there is no
 * photo or it fails to load. The host resolves bridge-relative paths through
 * HostAdapters.ProfilePhoto (they 404 to the app's index.html when app and bridge are on
 * different origins); without one the kit draws the URL as given.
 */

import React, { useState } from 'react';

import { useHostAdapters } from '../../../hooks/useHostAdapters';
import { cn } from '../../../utils/cn';

export function FeedPhoto({ src, fallback }: Readonly<{ src: string | null | undefined; fallback: React.ReactNode }>) {
  const HostPhoto = useHostAdapters().ProfilePhoto;
  const [failed, setFailed] = useState<string | undefined>(undefined);
  if (HostPhoto) return <HostPhoto src={src} fallback={fallback} className={cn('h-full w-full object-cover')} />;
  if (!src || src === failed) return <>{fallback}</>;
  return <img src={src} alt="" className={cn('h-full w-full object-cover')} onError={() => setFailed(src)} />;
}
