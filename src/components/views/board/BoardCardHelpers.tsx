/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   BoardCardHelpers.tsx                               :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:38:02 by dlesieur          #+#    #+#             */
/*   Updated: 2026/07/08 10:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React, { useState } from 'react';
import { Image } from 'lucide-react';
import { CURSORS } from '../../ui/cursors';
import type { ColumnTool } from '../../../store/live/columnTool';
import type { Page, SchemaProperty } from '../../../types/database';
import { CARD_COVER_GRADIENTS as COVER_COLORS } from '../../../utils/color';
import { cn } from '../../../utils/cn';
import { CardBody } from '../shared/CardBody';

/** Card-size axis: column width + cover height + body density scale together. */
const CARD_SIZES = {
  small: { col: 'w-56', cover: 'h-16', pad: 'p-2.5', title: 'text-[13px]', icon: 'text-2xl' },
  medium: { col: 'w-72', cover: 'h-24', pad: 'p-3', title: 'text-sm', icon: 'text-3xl' },
  large: { col: 'w-80', cover: 'h-32', pad: 'p-3.5', title: 'text-sm', icon: 'text-4xl' },
  xl: { col: 'w-96', cover: 'h-40', pad: 'p-4', title: 'text-[15px]', icon: 'text-5xl' },
} as const;
type CardSizeKey = keyof typeof CARD_SIZES;

function sizeCfg(cardSize: string) {
  return CARD_SIZES[(cardSize in CARD_SIZES ? cardSize : 'medium') as CardSizeKey];
}

/** Returns the Tailwind width class for a board column based on card size. */
export function getColumnWidth(cardSize: string) {
  return sizeCfg(cardSize).col;
}

/** Cover strip: real cover (image url OR css gradient string), else the page
 *  icon, else a deterministic placeholder tint. Sits ABOVE the card padding. */
function BoardCardCover({ page, coverColor, heightCls, iconCls }: Readonly<{
  page: Page; coverColor: string; heightCls: string; iconCls: string;
}>) {
  const cover = typeof page.cover === 'string' ? page.cover : '';
  if (cover.includes('gradient(')) {
    return <div className={cn(`${heightCls} w-full shrink-0`)} style={{ backgroundImage: cover }} />;
  }
  if (cover) {
    return <img src={cover} alt="" className={cn(`${heightCls} w-full object-cover shrink-0`)} />;
  }
  return (
    <div className={cn(`${heightCls} w-full shrink-0 ${coverColor} flex items-center justify-center`)}>
      {page.icon
        ? <span className={cn(iconCls)}>{page.icon}</span>
        : <Image className={cn('w-6 h-6 text-ink-disabled/60')} aria-hidden="true" />}
    </div>
  );
}

/** Optional preview header above the card body (page cover or content). */
export function BoardCardPreview({ cardPreview, coverColor, page, size }: Readonly<{
  cardPreview: string;
  coverColor: string;
  page: Page;
  size: ReturnType<typeof sizeCfg>;
}>) {
  if (cardPreview === 'page_cover') {
    return <BoardCardCover page={page} coverColor={coverColor} heightCls={size.cover} iconCls={size.icon} />;
  }
  if (cardPreview === 'page_content') {
    const textContent = page.content?.map(b => b.content).filter(Boolean).join(' ') || '';
    return (
      <div className={cn('shrink-0 bg-surface-secondary border-b border-line-light px-3 py-2')}>
        <p className={cn('text-[11px] text-ink-secondary leading-relaxed line-clamp-3')}>
          {textContent || <span className={cn('text-ink-muted italic')}>Empty page</span>}
        </p>
      </div>
    );
  }
  // 'none' and the legacy 'page_properties' (properties now always live in
  // the body — no duplicated gray block).
  return null;
}

interface BoardCardProps {
  page: Page;
  pageIdx: number;
  cardPreview: string;
  cardSize: string;
  wrapContent: boolean;
  databaseId: string;
  nonTitleGroupProps: SchemaProperty[];
  tools?: ReadonlyMap<string, ColumnTool>;
  openPage: (id: string) => void;
  getPageTitle: (page: Page) => string;
  onDragStart: (e: React.DragEvent, pageId: string) => void;
  /** Conditional-color edge accent, if a rule matched. */
  accent?: string | null;
}

/** Draggable board card: optional cover/preview strip above the shared card
 *  body — every property type renders, none throw. */
export function BoardCard({
  page, pageIdx, cardPreview, cardSize, wrapContent, databaseId,
  nonTitleGroupProps, tools, openPage, getPageTitle, onDragStart, accent,
}: Readonly<BoardCardProps>) {
  const size = sizeCfg(cardSize);
  const coverColor = COVER_COLORS[pageIdx % COVER_COLORS.length];
  const [editing, setEditing] = useState(false);

  // A div, not a button: the card holds its own value buttons. CardBody's
  // title button stretches over the card to open the page.
  return (
    <div draggable={!editing}
      onDragStart={e => onDragStart(e, page.id)}
      style={{ cursor: CURSORS.grab, ...(accent ? { boxShadow: `inset 3px 0 0 0 ${accent}` } : {}) }}
      className={cn('relative bg-surface-primary w-full min-w-0 rounded-[10px] border border-line-light shadow-sm overflow-hidden flex flex-col active:cursor-grabbing hover:shadow-md hover:border-hover-border focus-within:border-hover-border transition-[box-shadow,border-color] group/card text-left')}>
      <BoardCardPreview cardPreview={cardPreview} coverColor={coverColor} page={page} size={size} />
      <CardBody page={page} title={getPageTitle(page)} icon={page.icon} props={nonTitleGroupProps}
        databaseId={databaseId} wrap={wrapContent} className={size.pad} titleClass={size.title}
        onOpen={() => openPage(page.id)} onEditingChange={setEditing} tools={tools} />
    </div>
  );
}
