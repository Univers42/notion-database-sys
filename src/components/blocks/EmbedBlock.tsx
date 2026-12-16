/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   EmbedBlock.tsx                                     :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:35:06 by dlesieur          #+#    #+#             */
/*   Updated: 2026/04/04 22:31:03 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useState, useCallback, useMemo } from 'react';
import type { BlockRendererProps } from './BlockRenderer';
import { useDatabaseStore } from '../../store/dbms/hardcoded/useDatabaseStore';
import { useForeignUrls } from '../../hooks/useHostAdapters';
import { Globe, ExternalLink } from 'lucide-react';
import { cn } from '../../utils/cn';
import { httpLink } from '../../utils/httpLink';

/**
 * The players this block frames. Each pattern is matched from the start of the URL's host, so a
 * provider's name in another site's path or query matches nothing, and every `src` built here
 * is on the provider's own host. There is no "any page" entry: a URL of no known provider is
 * shown as a link. The frame is someone else's page, and any collaborator can write the URL.
 */
const EMBED_PROVIDERS: { pattern: RegExp; transform: (url: string, match: RegExpMatchArray) => string; aspectRatio?: string }[] = [
  // YouTube
  { pattern: /^(?:www\.|m\.)?youtube\.com\/watch\?(?:[^#]*&)?v=([\w-]+)/, transform: (_, m) => `https://www.youtube.com/embed/${m[1]}`, aspectRatio: '16/9' },
  { pattern: /^youtu\.be\/([\w-]+)/, transform: (_, m) => `https://www.youtube.com/embed/${m[1]}`, aspectRatio: '16/9' },
  // Vimeo
  { pattern: /^(?:www\.)?vimeo\.com\/(\d+)/, transform: (_, m) => `https://player.vimeo.com/video/${m[1]}`, aspectRatio: '16/9' },
  // Figma
  { pattern: /^(?:www\.)?figma\.com\/(?:file|proto)\//, transform: (url) => `https://www.figma.com/embed?embed_host=notion&url=${encodeURIComponent(url)}`, aspectRatio: '16/10' },
  // Loom
  { pattern: /^(?:www\.)?loom\.com\/share\/([\w-]+)/, transform: (_, m) => `https://www.loom.com/embed/${m[1]}`, aspectRatio: '16/9' },
  // CodePen
  { pattern: /^codepen\.io\/([\w-]+)\/pen\/([\w-]+)/, transform: (_, m) => `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result`, aspectRatio: '16/9' },
  // Google Maps
  { pattern: /^(?:www\.)?google\.com\/maps\/embed/, transform: (url) => url, aspectRatio: '16/9' },
  // Twitter/X
  { pattern: /^(?:www\.)?(?:twitter|x)\.com\/\w+\/status\/(\d+)/, transform: (_, m) => `https://platform.twitter.com/embed/Tweet.html?id=${m[1]}`, aspectRatio: '3/4' },
];

/** The player for a URL, or null: not https, or no provider this block knows. */
export function resolveEmbed(url: string): { src: string; aspectRatio: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '' || parsed.port !== '') return null;
  const fromHost = `${parsed.hostname}${parsed.pathname}${parsed.search}`;
  for (const provider of EMBED_PROVIDERS) {
    const match = provider.pattern.exec(fromHost);
    if (match) {
      return {
        src: provider.transform(parsed.href, match),
        aspectRatio: provider.aspectRatio || '16/9',
      };
    }
  }
  return null;
}

/** Renders an embeddable content block (iframe URL or placeholder). */
export function EmbedBlock({ block, pageId }: Readonly<BlockRendererProps>) {
  const updateBlock = useDatabaseStore(s => s.updateBlock);
  const [urlInput, setUrlInput] = useState('');

  const handleSubmit = useCallback(() => {
    const url = urlInput.trim();
    if (url) {
      updateBlock(pageId, block.id, { url, content: url });
      setUrlInput('');
    }
  }, [urlInput, updateBlock, pageId, block.id]);

  const embed = useMemo(() => block.url ? resolveEmbed(block.url) : null, [block.url]);
  // The host filters what a frame of someone else's page may reach by the name it is born with;
  // where it gives none, or the URL has no player, the URL is shown as a link only.
  const { frameName } = useForeignUrls();
  const link = block.url ? httpLink(block.url) : null;

  if (link !== null) {
    return (
      <div className={cn("my-2")}>
        {embed && frameName !== null && (
          <div
            className={cn("relative w-full rounded-lg overflow-hidden border border-line")}
            style={{ aspectRatio: embed.aspectRatio }}
          >
            <iframe
              name={frameName}
              title="Embedded content"
              src={embed.src}
              className={cn("absolute inset-0 w-full h-full")}
              style={{ border: 'none' }}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
            />
          </div>
        )}
        <div className={cn("flex items-center gap-1 mt-1")}>
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className={cn("text-xs text-ink-muted hover:text-accent-text-light flex items-center gap-1")}
          >
            <ExternalLink className={cn("w-3 h-3")} />
            {link.length > 60 ? link.slice(0, 60) + '…' : link}
          </a>
        </div>
      </div>
    );
  }

  // Empty state — URL input
  return (
    <div className={cn("my-2 border border-dashed border-line-medium rounded-lg p-6 flex flex-col items-center gap-3 bg-surface-secondary-soft")}>
      <div className={cn("w-10 h-10 rounded-lg bg-surface-tertiary flex items-center justify-center")}>
        <Globe className={cn("w-5 h-5 text-ink-muted")} />
      </div>
      <p className={cn("text-sm text-ink-secondary")}>Embed a URL</p>
      <p className={cn("text-xs text-ink-muted")}>YouTube, Figma, Vimeo, Loom, CodePen, Google Maps, X. Any other link is shown as a link.</p>
      <div className={cn("flex items-center gap-2 w-full max-w-sm")}>
        <input name="embed-url"
          type="text"
          value={urlInput}
          onChange={e => setUrlInput(e.target.value)}
          placeholder="Paste embed URL..."
          className={cn("flex-1 text-xs px-3 py-1.5 border border-line rounded-md outline-none focus:ring-1 focus:ring-focus-ring-solid bg-surface-primary")}
          onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
        />
        <button
          onClick={handleSubmit}
          className={cn("text-xs px-3 py-1.5 bg-accent text-ink-inverse rounded-md hover:bg-hover-accent transition-colors")}
        >
          Embed
        </button>
      </div>
    </div>
  );
}
