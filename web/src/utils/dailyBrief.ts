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
