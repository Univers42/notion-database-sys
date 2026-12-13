/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   GalleryView.tsx                                    :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/01 16:38:38 by dlesieur          #+#    #+#             */
/*   Updated: 2026/05/10 00:36:01 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import React from 'react';
import { useDatabaseStore, useStoreApi } from '../../../store/dbms/hardcoded/useDatabaseStore';
import { useDefaultTemplateCreate } from '../useDefaultTemplateCreate';
import { useCanCreateRecords, useHostAdapters } from '../../../hooks/useHostAdapters';
import { cardClickUsesTemplate } from './cardClick';
import { useActiveViewId } from '../../../hooks/useDatabaseScope';
import { Plus, Image } from 'lucide-react';
import type { Page, Block } from '../../../types/database';
import { CURSORS } from '../../ui/cursors';
import { CARD_COVER_GRADIENTS as coverColors } from '../../../utils/color';
import { CardBody } from '../shared/CardBody';
import { cn } from '../../../utils/cn';
import { useViewPages } from '../../../hooks/useViewPages';
import { useViewPager } from '../../../hooks/useViewPager';
import { ViewPaginationBar } from '../shared/ViewPaginationBar';
import { useStackedGroups } from '../../../hooks/useViewGrouping';
import { GroupSectionHeader } from '../shared/GroupSectionHeader';
import { colorForPage } from '../../../lib/conditionalColor';
import { useColumnTools } from '../table/useColumnTools';

/** Renders a gallery view of database pages as cards with optional cover previews. */
export function GalleryView() {
  const activeViewId = useActiveViewId();
  // Narrow selectors (MapView's fixed idiom): a bare useDatabaseStore() re-
  // rendered the gallery on EVERY store write in this database. useViewPages
  // subscribes pages; searchQuery is subscribed here because getPagesForView
  // filters by it — actions come off the store api (stable, no subscription).
  const views = useDatabaseStore(s => s.views);
  const databases = useDatabaseStore(s => s.databases);
  useDatabaseStore(s => s.searchQuery);
  const storeApi = useStoreApi();
  const { openPage, getPageTitle, addPage, getCellValue } = storeApi.getState();
  const view = activeViewId ? views[activeViewId] : null;
  const database = view ? databases[view.databaseId] : null;
  const pages = useViewPages(view?.id);
  const tools = useColumnTools(database ?? undefined, pages);
  const pager = useViewPager(pages, view?.settings?.loadLimit, view?.id);
  // Notion-mode grouping: stacked, collapsible sections (null when inactive).
  const { groups, collapsed, toggleCollapse } = useStackedGroups(view?.id);
  const createRecord = useDefaultTemplateCreate(() => { if (database) addPage(database.id); });
  const canCreate = useCanCreateRecords();
  const { onUseTemplate } = useHostAdapters();

  if (!view || !database) return null;

  const settings = view.settings || {};
  const openCard = (pageId: string) => {
    if (cardClickUsesTemplate(settings.cardClick, Boolean(onUseTemplate))) onUseTemplate?.(pageId);
    else openPage(pageId);
  };
  const cardSize = settings.cardSize || 'medium';
  const fitMedia = settings.fitMedia !== false;
  const showPageIcon = settings.showPageIcon !== false;
  const wrapContent = settings.wrapContent === true;
  // Notion parity: a gallery previews the page cover unless explicitly disabled.
  const cardPreview = settings.cardPreview || 'page_cover';
  // Carousel = a single horizontally-scrolling row (show one row, scroll sideways
  // for the rest) instead of the wrapping grid. Cards get a fixed width per size.
  const isCarousel = settings.galleryLayout === 'carousel';
  const carouselWidthMap: Record<string, string> = { small: '180px', large: '300px', xl: '340px' };
  const carouselWidth = carouselWidthMap[cardSize] || '248px';

  const visibleProps = view.visibleProperties.map(id => database.properties[id]).filter(Boolean);
  const nonTitleProps = visibleProps.filter(p => p.id !== database.titlePropertyId);

  // Columns follow the gallery's own width, not the viewport: in a 160 px page
  // column the viewport breakpoints still gave 4 tracks of 14 px (measured
  // 2026-10-28). A card keeps its size's minimum width and never overflows.
  const gridColsMap: Record<string, string> = {
    small: 'grid-cols-[repeat(auto-fill,minmax(min(100%,10rem),1fr))]',
    large: 'grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))]',
    xl: 'grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))]',
  };
  const gridCols = gridColsMap[cardSize] || 'grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))]';

  const coverHeightMap: Record<string, string> = {
    small: 'h-24',
    large: 'h-48',
    xl: 'h-56',
  };
  const coverHeight = coverHeightMap[cardSize] || 'h-36';

  // Render cover based on cardPreview setting
  const renderCover = (page: Page, idx: number) => {
    const coverColor = coverColors[idx % coverColors.length];

    if (cardPreview === 'page_cover') {
      // Show page cover image, icon, or colored placeholder
      return (
        <div data-testid="gallery-card-cover" className={cn(`${coverHeight} ${coverColor} relative flex items-center justify-center`)}>
          {(() => {
            if (page.cover) {
              // A cover is a URL or a CSS gradient — gradients render as a
              // painted div, not an <img> (which would show a broken image).
              const isGradientCover = page.cover.startsWith('linear-gradient')
                || page.cover.startsWith('radial-gradient');
              if (isGradientCover) {
                return <div className={cn("w-full h-full")} style={{ background: page.cover }} />;
              }
              return <img src={page.cover} alt="" className={cn(`w-full h-full ${fitMedia ? 'object-cover' : 'object-contain'}`)} />;
            }
            if (page.icon) {
              return <span className={cn("text-4xl")}>{page.icon}</span>;
            }
            return <Image className={cn("w-8 h-8 text-ink-disabled")} />;
          })()}
        </div>
      );
    }

    if (cardPreview === 'page_content') {
      // Show a preview of the page's block content
      const textContent = page.content?.map((b: Block) => b.content).filter(Boolean).join('\n') || '';
      return (
        <div className={cn(`${coverHeight} ${coverColor} relative p-3 overflow-hidden`)}>
          <p className={cn("text-xs text-ink-secondary leading-relaxed line-clamp-5 whitespace-pre-line")}>{textContent || 'No content'}</p>
          <div className={cn("absolute bottom-0 left-0 right-0 h-8 bg-gradient-to-t from-gradient-fade-from to-transparent")} />
        </div>
      );
    }

    // 'none' and the legacy 'page_properties': properties live in the card
    // body, as on the board.
    return null;
  };

  const renderCard = (page: Page, idx: number) => {
          const title = getPageTitle(page);

          const accent = colorForPage(page, settings.conditionalColors, database.properties, getCellValue)?.accent ?? null;
          return (
            <div key={page.id}
              style={{
                cursor: CURSORS.pointer,
                ...(accent ? { boxShadow: `inset 0 3px 0 0 ${accent}` } : {}),
                ...(isCarousel ? { width: carouselWidth, scrollSnapAlign: "start" } : {}),
              }}
              className={cn("relative group/card border border-line-light rounded-[10px] shadow-sm overflow-hidden hover:shadow-md hover:border-hover-border focus-within:border-hover-border transition-[box-shadow,border-color] bg-surface-primary text-left", isCarousel ? "shrink-0" : "w-full")}>
              {/* Cover / Preview */}
              {renderCover(page, idx)}

              <CardBody page={page} title={title} icon={showPageIcon ? page.icon : undefined} props={nonTitleProps}
                databaseId={database.id} wrap={wrapContent} className="p-3" titleClass="text-sm"
                onOpen={() => openCard(page.id)} tools={tools} />
            </div>
          );
  };

  /* One card grid (or carousel row). groupValue === undefined → ungrouped
     (template-aware New); a group's grid seeds new cards into that group. */
  const renderGrid = (list: Page[], groupValue?: string | null) => (
      <div
        className={cn(isCarousel ? "flex gap-4" : `grid ${gridCols} gap-4`)}
        style={isCarousel ? { scrollSnapType: "x proximity" } : undefined}
      >
        {list.map((page, idx) => renderCard(page, idx))}
        {/* Add card — Notion's full-height tile: it stretches with its grid row. */}
        {canCreate && <button type="button" data-testid="gallery-new-page"
          onClick={groupValue === undefined
            ? createRecord
            : () => { if (view.grouping) addPage(database.id, { [view.grouping.propertyId]: groupValue }); }}
          className={cn("min-h-24 border border-line-light rounded-[10px] flex items-center justify-center hover:bg-hover-surface transition-colors", isCarousel ? "shrink-0" : "w-full")}
          style={{ cursor: CURSORS.pointer, ...(isCarousel ? { width: carouselWidth } : {}) }}>
          <div className={cn("flex items-center gap-1.5 text-ink-muted")}>
            <Plus className={cn("w-4 h-4")} />
            <span className={cn("text-sm")}>New page</span>
          </div>
        </button>}
      </div>
  );

  // Notion-mode grouping: one collapsible section per group value.
  if (groups) {
    return (
      <div className={cn("odb-view-body flex-1 p-6 bg-surface-primary overflow-auto flex flex-col gap-5")}>
        {groups.map(g => (
          <section key={g.groupId} data-testid="gallery-group-section">
            <GroupSectionHeader label={g.groupLabel} color={g.groupColor} count={g.pages.length}
              collapsed={collapsed.has(g.groupId)} onToggle={() => toggleCollapse(g.groupId)} />
            {!collapsed.has(g.groupId) && (
              <div className={cn("mt-2")}>
                {renderGrid(g.pages, g.groupId === '__unassigned__' ? null : g.groupId)}
              </div>
            )}
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className={cn("flex-1 flex flex-col min-h-0")}>
      <ViewPaginationBar pager={pager} />
      <div className={cn("odb-view-body flex-1 p-6 bg-surface-primary", isCarousel ? "overflow-x-auto overflow-y-hidden" : "overflow-auto")}>
        {renderGrid(pager.items)}
        {pager.items.length === 0 && (
          <div className={cn("text-center py-20 text-ink-muted")}>
            <Image className={cn("w-10 h-10 mx-auto mb-3 text-ink-disabled")} />
            <p className={cn("text-sm")}>No pages to display</p>
          </div>
        )}
      </div>
    </div>
  );
}
