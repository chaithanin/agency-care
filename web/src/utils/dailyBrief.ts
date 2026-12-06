import { businessToday } from './today';

/**
 * Show the notification summary once on the first visit of the business day (2026-10-10).
 *
 * `PushBanner` already shows unread notifications at entrance, but it shows them on every page
 * load, so it is easy to stop seeing. The popup is the once-a-day version of the same list: it
 * interrupts once, and then the banner carries the rest of the day.
 *
 * ── Decisions worth stating ───────────────────────────────────────────────────
 *
 * **The day is the BUSINESS day**, from `businessToday()`, not the browser's midnight. A manager
 * opening the app from another country belongs to Thailand's working day — the same reasoning, and
 * the same helper, the Calendar and the server's `bangkokToday()` already use. Keyed on the
 * browser's own midnight, somebody abroad would get the popup in the middle of the Thai afternoon.
 *
 * **The key carries the USER id.** Offices share browsers. Keyed on the date alone, the first
 * person to sign in each morning would suppress the popup for everyone after them on that machine.
 *
 * **If storage cannot be read, do NOT show it.** This is the opposite default from most features
 * and it is deliberate: without a memory the popup would reappear on every single navigation, which
 * is far worse than never appearing. `chunkReload` made the same call for the same reason — a
 * feature that cannot remember must fail towards silence, not towards repetition.
 *
 * **Dismissing does not mark anything read.** The popup is a summary, not an acknowledgement.
 * Marking the list read on dismiss would empty the banner and drop the bell count, discarding the
 * user's own record of what they have not dealt with yet. Reading is still per item, in the banner.
 */

const KEY_PREFIX = 'agency-daily-brief:';

export type Store = {
  get: (key: string) => string | null;
  set: (key: string, value: string) => void;
};

/** The real one, wrapped: a private window or blocked site data makes every access throw. */
export const browserStore: Store = {
  get: (key) => {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set: (key, value) => {
    try { localStorage.setItem(key, value); } catch { /* ignore */ }
  },
};

export function briefKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

/** Has this account already seen the brief for this business day? */
export function alreadyShown(userId: string, today: string, store: Store = browserStore): boolean {
  return store.get(briefKey(userId)) === today;
}

/**
 * Should the brief open now — and if so, record that it has been shown.
 *
 * The write happens here rather than when the dialog closes, so a reload or a navigation taken
 * while the popup is open cannot bring it back. It is written and then READ BACK: storage that
 * accepts a write and returns nothing (an exhausted quota, a locked-down window) would otherwise
 * leave the popup appearing on every page load, so a value that does not survive counts as no
 * memory at all and the brief stays shut.
 */
export function openBriefForToday(
  userId: string | null | undefined,
  hasSomethingToShow: boolean,
  now: Date = new Date(),
  store: Store = browserStore,
): boolean {
  if (!userId) return false;          // not signed in yet — the brief belongs to an account
  if (!hasSomethingToShow) return false; // nothing unread: never interrupt to say so
  const today = businessToday(now);
  if (alreadyShown(userId, today, store)) return false;

  store.set(briefKey(userId), today);
  if (store.get(briefKey(userId)) !== today) return false; // no durable memory → stay silent
  return true;
}

/**
 * Everything in the brief opens something (owner, 2026-12-06: "if we click on the data the data
 * should open for us, and if we go back it take us to here").
 *
 * A row used to be clickable only when its group held exactly one notification, so most of the
 * popup - "New lead created ×6", "task(s) more than a day late ×5" - was grey text that did nothing.
 */

/** Where a notification with no link of its own is shown: the full list, so it is never a dead end. */
export const NOTIFICATIONS_PAGE = '/notifications';

export function itemTarget(item: { link?: string | null }): string {
  return item.link?.trim() || NOTIFICATIONS_PAGE;
}

/**
 * A group opens straight onto its page when there is only one place to go - one notification, or
 * several that all point at the same page (the overdue reminders all go to the overdue list).
 * `null` means its notifications go to different places, so the row unfolds to list each one.
 */
export function groupTarget(items: { link?: string | null }[]): string | null {
  if (!items.length) return NOTIFICATIONS_PAGE;
  const targets = new Set(items.map(itemTarget));
  return targets.size === 1 ? [...targets][0] : null;
}

/**
 * Back from something opened in the brief comes back to the brief.
 *
 * What is remembered is the history entry the popup sat on (react-router's `location.key`, which
 * Back restores) and its address. Session storage, not local: it belongs to this tab, so another tab
 * does not pop the brief open. The address is checked as well as the key because a fresh page load
 * has no key of its own ("default"), and that alone must not reopen it. Forgotten when the brief is
 * closed, so Back after "Got it" just goes back.
 */
const RETURN_KEY = 'agency-daily-brief-return';

export const sessionStore: Store = {
  get: (key) => {
    try { return sessionStorage.getItem(key); } catch { return null; }
  },
  set: (key, value) => {
    try { sessionStorage.setItem(key, value); } catch { /* ignore */ }
  },
};

export interface HistoryEntry { key: string; path: string }

export function rememberBriefReturn(entry: HistoryEntry, store: Store = sessionStore): void {
  store.set(RETURN_KEY, JSON.stringify(entry));
}

export function isBriefReturn(entry: HistoryEntry, store: Store = sessionStore): boolean {
  try {
    const saved = JSON.parse(store.get(RETURN_KEY) || 'null') as Partial<HistoryEntry> | null;
    return !!saved && saved.key === entry.key && saved.path === entry.path;
  } catch {
    return false;
  }
}

export function forgetBriefReturn(store: Store = sessionStore): void {
  store.set(RETURN_KEY, '');
}
