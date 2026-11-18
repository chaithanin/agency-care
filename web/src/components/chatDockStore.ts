import { useSyncExternalStore } from 'react';
import { useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import {
  closeChat, EMPTY_DOCK, loadDock, minimizeChat, openChat, pruneMissing, saveDock,
  type DockState, type KeyValueStore,
} from '../utils/chatDock';
import { resetReadMarks } from '../api/chat';

/**
 * The one shared copy of the floating chat dock's state.
 *
 * The dock is mounted once, in the Layout; the "Pop out" buttons live on the /chat page. Both read
 * and write this module, so a conversation popped out on /chat is the same one the dock draws, and
 * it stays on screen while the person moves to another page. The rules themselves are in
 * utils/chatDock.ts; this file only holds the value, tells React when it changed, and remembers it
 * in this browser for the signed-in person.
 */

let state: DockState = EMPTY_DOCK;
let owner: string | null = null;
const listeners = new Set<() => void>();

function storage(): KeyValueStore | null {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

function commit(next: DockState) {
  if (next === state) return;
  state = next;
  if (owner) saveDock(storage(), owner, state);
  listeners.forEach((l) => l());
}

/** Whose dock this is. Called by the dock with the signed-in user's id (null when signed out). */
export function bindChatDockOwner(userId: string | null) {
  if (owner === userId) return;
  owner = userId;
  resetReadMarks();
  state = userId ? loadDock(storage(), userId) : EMPTY_DOCK;
  listeners.forEach((l) => l());
}

export const chatDock = {
  /** Pop a conversation out, or bring its balloon back as a window. */
  open: (id: string) => commit(openChat(state, id)),
  minimize: (id: string) => commit(minimizeChat(state, id)),
  close: (id: string) => commit(closeChat(state, id)),
  prune: (knownIds: Iterable<string>, complete: boolean) => commit(pruneMissing(state, knownIds, complete)),
};

function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
const snapshot = () => state;

/** The dock's current state, re-rendering when it changes. */
export function useChatDockState(): DockState {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * Computers only. The same breakpoint the Layout uses for its permanent menu (`up('md')`): below
 * it the dock renders nothing and the /chat page shows no "Pop out" buttons.
 */
export function useChatDockAvailable(): boolean {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.up('md'));
}
