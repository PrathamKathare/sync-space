'use client';
import { create } from 'zustand';
import type { PresenceUser } from '@syncspace/shared';

interface PresenceState {
  workspace: Record<string, PresenceUser[]>;
  docs: Record<string, PresenceUser[]>;
  setWorkspace: (id: string, users: PresenceUser[]) => void;
  setDoc: (id: string, users: PresenceUser[]) => void;
}

/** Stable empty value: selectors must not return a fresh [] each call (infinite re-render). */
const EMPTY: PresenceUser[] = [];

export const usePresence = create<PresenceState>((set) => ({
  workspace: {},
  docs: {},
  setWorkspace: (id, users) => set((s) => ({ workspace: { ...s.workspace, [id]: users } })),
  setDoc: (id, users) => set((s) => ({ docs: { ...s.docs, [id]: users } })),
}));

export const useWorkspacePresence = (id: string): PresenceUser[] =>
  usePresence((s) => s.workspace[id] ?? EMPTY);
export const useDocPresence = (id: string): PresenceUser[] => usePresence((s) => s.docs[id] ?? EMPTY);
