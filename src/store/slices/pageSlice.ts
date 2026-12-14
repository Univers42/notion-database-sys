/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   pageSlice.ts                                       :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/04/02 14:39:14 by dlesieur          #+#    #+#             */
/*   Updated: 2026/04/05 01:31:17 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

import type { Page, Block, DatabaseSchema, SchemaProperty } from '../../types/database';
import type { StoreSet, StoreGet, DatabaseState } from '../dbms/hardcoded/storeTypes';
import type { PageSliceActions } from './pageSliceTypes';
import { runStoreAutomations } from './pageAutomations';

export type { PageSliceState, PageSliceActions, PageSlice } from './pageSliceTypes';

/** Next free number of an ID column: the stored counter, but never one an
 *  existing row already shows (imports and synced rows don't advance it). */
export function nextIdNumber(prop: SchemaProperty, pages: Iterable<Page>): number {
  let next = prop.autoIncrement || 1;
  const prefix = prop.prefix || '';
  for (const page of pages) {
    const value = page.properties[prop.id];
    if (typeof value !== 'string' || !value.startsWith(prefix)) continue;
    const n = Number(value.slice(prefix.length));
    if (Number.isInteger(n) && n >= next) next = n + 1;
  }
  return next;
}

/**
 * Creates the page CRUD and block mutation slice for the Zustand store.
 *
 * Mutates `pages` state. Auto-increments ID properties on `addPage`.
 */
export function createPageSlice(set: StoreSet, get: StoreGet): PageSliceActions {
  const now = (): string => new Date().toISOString();

  return {
    addPage: (databaseId, properties = {}) => {
      const id = crypto.randomUUID();
      const db: DatabaseSchema | undefined = get().databases[databaseId];
      if (!db) return id;

      const props = { ...properties };
      if (db.titlePropertyId && !props[db.titlePropertyId]) {
        props[db.titlePropertyId] = '';
      }

      const dbUpdates: Record<string, SchemaProperty> = {};
      const siblings = Object.values(get().pages).filter(p => p.databaseId === databaseId);
      for (const prop of Object.values(db.properties)) {
        if (prop.type === 'id' && !props[prop.id]) {
          const counter = nextIdNumber(prop, siblings);
          props[prop.id] = `${prop.prefix || ''}${counter}`;
          dbUpdates[prop.id] = { ...prop, autoIncrement: counter + 1 };
        }
      }

      const newPage: Page = {
        id,
        databaseId,
        properties: props,
        content: [],
        createdAt: now(),
        updatedAt: now(),
        createdBy: 'You',
        lastEditedBy: 'You',
      };
      set((state: DatabaseState) => {
        const updatedDb = Object.keys(dbUpdates).length > 0
          ? {
              ...state.databases,
              [databaseId]: {
                ...state.databases[databaseId],
                properties: { ...state.databases[databaseId].properties, ...dbUpdates },
              },
            }
          : state.databases;
        return { pages: { ...state.pages, [id]: newPage }, databases: updatedDb };
      });
      void runStoreAutomations(set, get, { type: 'row_added', page: newPage });
      return id;
    },

    updatePageProperty: (pageId, propertyId, value) => {
      set((state: DatabaseState) => {
        const page = state.pages[pageId];
        if (!page) return state;
        return {
          pages: {
            ...state.pages,
            [pageId]: {
              ...page,
              properties: { ...page.properties, [propertyId]: value },
              updatedAt: now(),
              lastEditedBy: 'You',
            },
          },
        };
      });
      // row_updated automations fire from the EFFECTIVE layer
      // (dbmsStoreActions.updatePageProperty) — this slice version is
      // shadowed by the dbms wrapper spread, so a hook here never runs.
      return null;
    },

    deletePage: (pageId) => set((state: DatabaseState) => {
      const newPages = { ...state.pages };
      delete newPages[pageId];
      return { pages: newPages, openPageId: state.openPageId === pageId ? null : state.openPageId };
    }),

    duplicatePage: (pageId) => {
      const state = get();
      const page = state.pages[pageId];
      if (!page || state.databases[page.databaseId]?.readOnly) return;
      const id = crypto.randomUUID();
      const newPage: Page = {
        ...page,
        id,
        properties: { ...page.properties },
        content: [...page.content],
        createdAt: now(),
        updatedAt: now(),
      };
      const db = state.databases[page.databaseId];
      if (db?.titlePropertyId && newPage.properties[db.titlePropertyId]) {
        newPage.properties[db.titlePropertyId] += ' (copy)';
      }
      set({ pages: { ...state.pages, [id]: newPage } });
    },

    updatePageContent: (pageId, content) => set((state: DatabaseState) => {
      const page = state.pages[pageId];
      if (!page) return state;
      return {
        pages: {
          ...state.pages,
          [pageId]: { ...page, content, updatedAt: now(), lastEditedBy: 'You' },
        },
      };
    }),

    updatePageMeta: (pageId, meta) => set((state: DatabaseState) => {
      const page = state.pages[pageId];
      if (!page) return state;
      return {
        pages: {
          ...state.pages,
          [pageId]: { ...page, ...meta, updatedAt: now(), lastEditedBy: 'You' },
        },
      };
    }),

    addTemplatePage: (databaseId) => {
      const db = get().databases[databaseId];
      const props: Record<string, unknown> = {};
      if (db?.titlePropertyId) props[db.titlePropertyId] = 'New template';
      const id = crypto.randomUUID();
      const newPage: Page = {
        id, databaseId, isTemplate: true,
        properties: props as Page['properties'], content: [],
        createdAt: now(), updatedAt: now(), createdBy: 'You', lastEditedBy: 'You',
      };
      set((state: DatabaseState) => ({ pages: { ...state.pages, [id]: newPage } }));
      return id;
    },

    createPageFromTemplate: (templateId) => {
      const template = get().pages[templateId];
      if (!template) return '';
      const id = crypto.randomUUID();
      const newPage: Page = {
        ...template,
        id,
        isTemplate: false,
        properties: { ...template.properties },
        content: structuredClone(template.content),
        createdAt: now(), updatedAt: now(), createdBy: 'You', lastEditedBy: 'You',
      };
      set((state: DatabaseState) => ({ pages: { ...state.pages, [id]: newPage } }));
      return id;
    },

    changeBlockType: (pageId, blockId, newType) => set((state: DatabaseState) => {
      const page = state.pages[pageId];
      if (!page?.content) return state;
      const content = page.content.map((b: Block) =>
        b.id === blockId ? { ...b, type: newType } : b,
      );
      return { pages: { ...state.pages, [pageId]: { ...page, content, updatedAt: now(), lastEditedBy: 'You' } } };
    }),

    insertBlock: (pageId, afterBlockId, block) => set((state: DatabaseState) => {
      const page = state.pages[pageId];
      if (!page) return state;
      const content = [...(page.content || [])];
      if (afterBlockId === null) {
        content.unshift(block);
      } else {
        const idx = content.findIndex((b: Block) => b.id === afterBlockId);
        content.splice(idx + 1, 0, block);
      }
      return { pages: { ...state.pages, [pageId]: { ...page, content, updatedAt: now(), lastEditedBy: 'You' } } };
    }),

    deleteBlock: (pageId, blockId) => set((state: DatabaseState) => {
      const page = state.pages[pageId];
      if (!page?.content) return state;
      const content = page.content.filter((b: Block) => b.id !== blockId);
      return { pages: { ...state.pages, [pageId]: { ...page, content, updatedAt: now(), lastEditedBy: 'You' } } };
    }),

    moveBlock: (pageId, blockId, targetIndex) => set((state: DatabaseState) => {
      const page = state.pages[pageId];
      if (!page?.content) return state;
      const content = [...page.content];
      const fromIdx = content.findIndex((b: Block) => b.id === blockId);
      if (fromIdx === -1) return state;
      const [moved] = content.splice(fromIdx, 1);
      content.splice(targetIndex, 0, moved);
      return { pages: { ...state.pages, [pageId]: { ...page, content, updatedAt: now(), lastEditedBy: 'You' } } };
    }),

    toggleBlockChecked: (pageId, blockId) => set((state: DatabaseState) => {
      const page = state.pages[pageId];
      if (!page?.content) return state;
      const content = page.content.map((b: Block) =>
        b.id === blockId ? { ...b, checked: !b.checked } : b,
      );
      return { pages: { ...state.pages, [pageId]: { ...page, content, updatedAt: now(), lastEditedBy: 'You' } } };
    }),

    toggleBlockCollapsed: (pageId, blockId) => set((state: DatabaseState) => {
      const page = state.pages[pageId];
      if (!page?.content) return state;
      const content = page.content.map((b: Block) =>
        b.id === blockId ? { ...b, collapsed: !b.collapsed } : b,
      );
      return { pages: { ...state.pages, [pageId]: { ...page, content, updatedAt: now(), lastEditedBy: 'You' } } };
    }),

    updateBlock: (pageId, blockId, updates) => set((state: DatabaseState) => {
      const page = state.pages[pageId];
      if (!page?.content) return state;
      const content = page.content.map((b: Block) =>
        b.id === blockId ? { ...b, ...updates } : b,
      );
      return { pages: { ...state.pages, [pageId]: { ...page, content, updatedAt: now(), lastEditedBy: 'You' } } };
    }),

    openPage: (pageId) => set({ openPageId: pageId }),
  };
}
