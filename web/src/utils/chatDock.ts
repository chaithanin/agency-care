/**
 * The floating chat dock, as data (owner, 2026-11-18: pop a conversation out of /chat as a balloon
 * on the screen, computers only).
 *
 * Everything here is plain functions over plain values - no React, no axios, no `window` - so the
 * rules that can be wrong quietly are tested rather than reasoned about:
 *
 *  - which conversations are popped out, which are a window and which are a balloon;
 *  - the cap: at most MAX_OPEN windows, and a fourth collapses the OLDEST one to a balloon;
 *  - what is remembered in the browser (conversation ids and the minimised flag - never a message);
 *  - marking a conversation read at most once per message, whoever asks (the /chat page or a
 *    floating window), and never moving the read cursor backwards.
 */

/** One popped-out conversation. `minimized` = shown as a round balloon instead of a window. */
export type DockEntry = { id: string; minimized: boolean };
/** Newest first: index 0 is the conversation touched most recently. */
export type DockState = { entries: DockEntry[] };

export const EMPTY_DOCK: DockState = { entries: [] };
/** Windows open side by side at most. A fourth collapses the oldest one to a balloon. */
export const MAX_OPEN = 3;
/** Everything popped out, windows and balloons together. Past this the oldest balloon goes. */
export const MAX_ENTRIES = 8;
/** localStorage key prefix; the signed-in user's id is appended so two people on one PC don't mix. */
export const STORAGE_PREFIX = 'chatDock.v1:';

/** A conversation id as the API issues them. Anything else read back from storage is dropped. */
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const isConversationId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);

/** Apply both caps. Order is kept; only flags change and the oldest balloons drop off. */
function enforceCaps(entries: DockEntry[]): DockEntry[] {
  let open = 0;
  const capped = entries.map((e) => {
    if (e.minimized) return e;
    open += 1;
    return open > MAX_OPEN ? { ...e, minimized: true } : e;
  });
  // Too many in total: remove the oldest balloons (from the end), never an open window.
  while (capped.length > MAX_ENTRIES) {
    let idx = -1;
    for (let i = capped.length - 1; i >= 0; i -= 1) if (capped[i].minimized) { idx = i; break; }
    if (idx < 0) break;
    capped.splice(idx, 1);
  }
  return capped;
}

/** Pop a conversation out (or reopen its balloon): it becomes the newest open window. */
export function openChat(state: DockState, id: string): DockState {
  if (!isConversationId(id)) return state;
  const first = state.entries[0];
  if (first && first.id === id && !first.minimized) return state;
  const rest = state.entries.filter((e) => e.id !== id);
  return { entries: enforceCaps([{ id, minimized: false }, ...rest]) };
}

/** Shrink a window to its balloon. It keeps its place in the order. */
export function minimizeChat(state: DockState, id: string): DockState {
  const hit = state.entries.find((e) => e.id === id);
  if (!hit || hit.minimized) return state;
  return { entries: state.entries.map((e) => (e.id === id ? { ...e, minimized: true } : e)) };
}

/** Take a conversation off the screen altogether. */
export function closeChat(state: DockState, id: string): DockState {
  if (!state.entries.some((e) => e.id === id)) return state;
  return { entries: state.entries.filter((e) => e.id !== id) };
}

/**
 * Drop conversations the person is no longer in (they left the group, it was archived).
 *
 * Only when the list is COMPLETE: the API returns the hundred most recent conversations, so a
 * conversation missing from a full page may simply be older - it still opens, and dropping it
 * would close a window for no reason.
 */
export function pruneMissing(state: DockState, knownIds: Iterable<string>, listIsComplete: boolean): DockState {
  if (!listIsComplete) return state;
  const known = new Set(knownIds);
  const kept = state.entries.filter((e) => known.has(e.id));
  return kept.length === state.entries.length ? state : { entries: kept };
}

/**
 * What is drawn: the newest open conversations as windows (as many as fit the screen, never more
 * than MAX_OPEN), everything else as balloons. A narrow screen collapses windows to balloons on
 * screen only - the state still says they are open, so they come back when the window widens.
 */
export function dockLayout(state: DockState, maxWindows: number): { windows: DockEntry[]; balloons: DockEntry[] } {
  const room = Math.max(0, Math.min(MAX_OPEN, Math.floor(maxWindows)));
  const windows: DockEntry[] = [];
  const balloons: DockEntry[] = [];
  for (const e of state.entries) {
    if (!e.minimized && windows.length < room) windows.push(e);
    else balloons.push(e);
  }
  return { windows, balloons };
}

/** Pixels kept free at the right edge: a page's own 56px action button at 24px, plus a margin. */
export const DOCK_RIGHT_MARGIN = 96;
export const WINDOW_WIDTH = 320;
export const WINDOW_GAP = 12;
/** The balloon column beside the windows, plus room for the menu on the left of the page. */
const RESERVED = DOCK_RIGHT_MARGIN + 72 + 200;

/** How many windows fit side by side on a screen this wide (at least one, at most MAX_OPEN). */
export function maxWindowsForWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return 1;
  const n = Math.floor((width - RESERVED) / (WINDOW_WIDTH + WINDOW_GAP));
  return Math.max(1, Math.min(MAX_OPEN, n));
}

// ── Remembering it in the browser ─────────────────────────────────────────────────────────────

/** Serialised form: ids and the minimised flag only. Nothing anybody wrote is ever stored. */
type Stored = { v: 1; e: [string, 0 | 1][] };

export function serializeDock(state: DockState): string {
  const out: Stored = { v: 1, e: state.entries.map((x) => [x.id, x.minimized ? 1 : 0]) };
  return JSON.stringify(out);
}

/** Read back whatever is there. Garbage, an old shape or a tampered value gives an empty dock. */
export function parseDock(raw: string | null | undefined): DockState {
  if (!raw) return EMPTY_DOCK;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return EMPTY_DOCK; }
  if (!data || typeof data !== 'object' || (data as Stored).v !== 1 || !Array.isArray((data as Stored).e)) return EMPTY_DOCK;
  const seen = new Set<string>();
  const entries: DockEntry[] = [];
  for (const item of (data as Stored).e) {
    if (!Array.isArray(item)) continue;
    const [id, m] = item as unknown[];
    if (!isConversationId(id) || seen.has(id)) continue;
    seen.add(id);
    entries.push({ id, minimized: m === 1 });
  }
  return { entries: enforceCaps(entries) };
}

/** The slice of `Storage` used here, so a test can pass a Map-backed fake. */
export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Load this person's dock. A missing, blocked or throwing storage is an empty dock, not an error. */
export function loadDock(store: KeyValueStore | null, userId: string): DockState {
  if (!store || !userId) return EMPTY_DOCK;
  try { return parseDock(store.getItem(STORAGE_PREFIX + userId)); } catch { return EMPTY_DOCK; }
}

/** Save it. Failing to save (private window, quota) only means it is not remembered. */
export function saveDock(store: KeyValueStore | null, userId: string, state: DockState): void {
  if (!store || !userId) return;
  try {
    if (state.entries.length === 0) store.removeItem(STORAGE_PREFIX + userId);
    else store.setItem(STORAGE_PREFIX + userId, serializeDock(state));
  } catch { /* not remembered - the dock still works */ }
}

// ── Marking read, once ────────────────────────────────────────────────────────────────────────

/**
 * One read cursor per conversation, shared by everything in this tab that marks read.
 *
 * The /chat page and a floating window can both be showing the same conversation, and each reloads
 * whenever the socket says chat changed - and marking read is itself a "chat changed". Posting the
 * same cursor again therefore reloads both, which posts again: the request is skipped when this tab
 * already marked that message (or a newer one) read.
 *
 * It never moves backwards: a list filtered by a search ends on an OLDER message, and marking that
 * one read after a newer one would bring back unread messages the person has already seen.
 */
export function createReadMarker(post: (conversationId: string, lastMessageId: string | undefined) => Promise<unknown>) {
  const marked = new Map<string, { id: string; at: number }>();
  return {
    /** Resolves true when a request was sent, false when it was not needed. Rejects as `post` does. */
    async mark(conversationId: string, lastMessageId?: string, lastCreatedAt?: string | null): Promise<boolean> {
      const prev = marked.get(conversationId);
      const at = lastCreatedAt ? Date.parse(lastCreatedAt) : NaN;
      if (prev) {
        if (!lastMessageId) return false; // nothing to show, and it was marked before
        if (prev.id === lastMessageId) return false;
        if (Number.isFinite(at) && Number.isFinite(prev.at) && at <= prev.at) return false;
      }
      const next = { id: lastMessageId ?? '', at: Number.isFinite(at) ? at : NaN };
      marked.set(conversationId, next);
      try {
        await post(conversationId, lastMessageId);
        return true;
      } catch (e) {
        // Not marked after all: let the next attempt try again.
        if (marked.get(conversationId) === next) {
          if (prev) marked.set(conversationId, prev); else marked.delete(conversationId);
        }
        throw e;
      }
    },
    /** Forget what was marked (sign-out), so the next person in this tab starts clean. */
    reset() { marked.clear(); },
  };
}

// ── Small display rules shared by the window and the balloon ──────────────────────────────────

export type DockPerson = { id: string; name: string; photoUrl?: string | null };
export type DockConversation = { id: string; type: string; title?: string | null; members: DockPerson[]; unreadCount?: number };

/** The other person in a direct conversation - whose name and face it carries. */
export const dockPeer = (c: DockConversation | null | undefined, myId: string | undefined): DockPerson | null =>
  !c || c.type === 'GROUP' ? null : (c.members ?? []).find((m) => m.id !== myId) ?? null;

/** The same title the /chat page shows for a conversation. */
export function dockTitle(c: DockConversation | null | undefined, myId: string | undefined): string {
  if (!c) return 'Chat';
  if (c.type === 'GROUP') return c.title || 'Group chat';
  return dockPeer(c, myId)?.name ?? 'Direct message';
}
