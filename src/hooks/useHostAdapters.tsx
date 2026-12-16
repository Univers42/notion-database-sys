// ─── useHostAdapters — optional host-app integrations for cell editors ───────
// The component stays host-agnostic: the embedding app MAY provide workspace
// collaborators (person cells), an invite entry point, and a file-upload
// endpoint. Every editor degrades gracefully when a seam is absent.

import { createContext, useContext } from 'react';
import { useHasReadOnlySource } from '../store/useDatabaseStore';
import type { ComponentType } from 'react';
import type React from 'react';
import type { FileAttachment } from '../types/database';

export interface CollaboratorEntry {
  id: string;
  name: string;
}

/** The host's AI-filled values: read on render, never written back. */
export interface AutofillAdapter {
  /** Read-only AI-filled values, keyed by record id. Never persisted. */
  read(databaseId: string, propertyId: string): Promise<Record<string, string | null>>;
}

export interface HostAdapters {
  /** Read-only AI-filled select labels, keyed by record id. Never persisted. */
  autofill?: AutofillAdapter;
  /** People authorized on this workspace — proposed by person cells. */
  collaborators?: CollaboratorEntry[];
  /** Opens the host's invite/connect flow ("+ Invite" in the person editor). */
  onInvitePerson?: (query: string) => void;
  /** Persists a file and returns its attachment; absent → small files inline as data URLs. */
  uploadFile?: (file: File) => Promise<FileAttachment>;
  /**
   * The host's locked diagram renderer; absent → the kit shows the source
   * only, it never renders Mermaid itself.
   */
  MermaidDiagram?: ComponentType<{ chart: string; codeTheme?: 'dark' | 'light' }>;
  /**
   * Hands what a dashboard widget shows (its title, its records as text) to
   * the host's assistant. Absent → no "Ask AI" button.
   */
  onAskAI?: (request: { title: string; text: string }) => void;
  /** Host's template application for a gallery card; absent → open the record. */
  onUseTemplate?: (pageId: string) => void;
  /**
   * The host refuses new records here (your own tasks or people, read from
   * the account): every "New" control is hidden. Absent → records can be added.
   */
  readOnlyRecords?: boolean;
  /**
   * The host's profile photo: resolves a stored bridge path to the bridge's origin and draws
   * `fallback` when there is no photo or it fails. Absent → the kit draws the URL as given.
   */
  ProfilePhoto?: ComponentType<{
    src: string | null | undefined;
    fallback: React.ReactNode;
    alt?: string;
    className?: string;
  }>;
  /**
   * How the host treats a URL someone else wrote (an embed, a linked file). Absent → no page
   * of someone else's is framed, and a picture, a video or a sound is loaded from wherever
   * it is.
   */
  foreignUrls?: ForeignUrls;
}

export interface ForeignUrls {
  /** The name a frame of someone else's page must be born with (the host filters what such a
   *  frame may reach by it); null where the host frames none. */
  frameName: string | null;
  /** Whether a picture, a video or a sound at this URL may be asked for here. */
  mayLoad: (url: string) => boolean;
}

const NO_FOREIGN_FRAMES: ForeignUrls = { frameName: null, mayLoad: () => true };

const HostAdaptersContext = createContext<HostAdapters>({});

export const HostAdaptersProvider = HostAdaptersContext.Provider;

export function useHostAdapters(): HostAdapters {
  return useContext(HostAdaptersContext);
}

export function useForeignUrls(): ForeignUrls {
  return useContext(HostAdaptersContext).foreignUrls ?? NO_FOREIGN_FRAMES;
}

export function useCanCreateRecords(): boolean {
  const hostReadOnly = useContext(HostAdaptersContext).readOnlyRecords;
  const sourceReadOnly = useHasReadOnlySource();
  return !hostReadOnly && !sourceReadOnly;
}
