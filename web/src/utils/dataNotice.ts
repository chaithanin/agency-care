import { businessToday } from './today';

/**
 * When the daily data-property warning stands in front of the app (owner, 2026-12-10).
 *
 * The SERVER is the record and decides the day (api/src/data-notice): `GET /data-notice/today`
 * says whether the person at the keyboard has accepted the warning on today's Asia/Bangkok day,
 * and `POST /data-notice/accept` records it. This file is the browser's side of that, kept pure so
 * each case can be tested on its own (api/test/web/data-notice-gate.spec.ts).
 *
 * ── Decisions worth stating ───────────────────────────────────────────────────
 *
 * **localStorage is a memory, not the record.** It holds the last day this browser saw the
 * account accept, so a reload can show the app at once while the server is asked. If the server
 * then says "not accepted" (another day, a cleared record, an edited value), the warning comes up
 * anyway.
 *
 * **Nobody is locked out by a fault.** The warning always asks first. If the record cannot be
 * written after the button is pressed (no network, a server fault), the person still gets in: they
 * have read and accepted it. The browser remembers that this acceptance is not on the server yet
 * and sends it again at the next check, without asking a second time on the same day.
 *
 * **Asking again at midnight uses the server's clock.** The server says how long is left of its
 * day as a duration; the browser waits that long. A phone's own clock being wrong cannot move it.
 * A sleeping phone or a hidden tab does not run timers, so coming back to the tab checks too.
 */

/** Which wording was shown. Change it when the words in DataNoticeGate.tsx change. */
export const NOTICE_VERSION = 'data-property-v3-2026-12-12';

/** What the server answers (api/src/data-notice/data-notice.rules.ts, DataNoticeStatus). */
export interface NoticeStatus {
  date: string;
  accepted: boolean;
  acceptedAt: string | null;
  msUntilNextDay: number;
}

/** What this browser remembers for one account. */
export interface NoticeMemory {
  /** The business day it was accepted for. */
  date: string;
  /** Is that acceptance on the server? False: the record failed and must be sent again. */
  synced: boolean;
}

export type Store = {
  get: (key: string) => string | null;
  set: (key: string, value: string) => void;
};

/** localStorage, wrapped: a private window or blocked site data makes every access throw. */
export const browserStore: Store = {
  get: (key) => {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set: (key, value) => {
    try { localStorage.setItem(key, value); } catch { /* no memory: the server is asked every load */ }
  },
};

const KEY_PREFIX = 'agency-data-notice:';

/** Per account: offices share browsers, and one person's acceptance is not another's. */
export function noticeKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

export function readMemory(userId: string, store: Store = browserStore): NoticeMemory | null {
  try {
    const v = JSON.parse(store.get(noticeKey(userId)) ?? 'null') as Partial<NoticeMemory> | null;
    if (!v || typeof v.date !== 'string' || !YMD.test(v.date)) return null;
    return { date: v.date, synced: v.synced === true };
  } catch {
    return null;
  }
}

/**
 * Write only what changed: other tabs listen for this key, and an unchanged value written again
 * must not start a round of checks between them.
 */
export function remember(userId: string, memory: NoticeMemory, store: Store = browserStore): void {
  const value = JSON.stringify({ date: memory.date, synced: memory.synced });
  if (store.get(noticeKey(userId)) !== value) store.set(noticeKey(userId), value);
}

/**
 * May the app show at once, before the server has answered? Only when this browser saw this
 * account accept on what is, by the business calendar, today. The server is still asked.
 */
export function openAtOnce(userId: string, now: Date = new Date(), store: Store = browserStore): boolean {
  return readMemory(userId, store)?.date === businessToday(now);
}

/**
 * What to do with the server's answer.
 *
 *   open — accepted today: show the app.
 *   sync — not on the server, but this browser saw the person accept on that very day and the
 *          record failed: send it again quietly and show the app. Never shown twice in one day.
 *   ask  — show the warning.
 *
 * `status` null means the server could not be asked. Then only the memory of today decides, and
 * without it the warning is shown: it costs one press, and a fault must not skip it.
 */
export function decide(
  status: NoticeStatus | null,
  memory: NoticeMemory | null,
  now: Date = new Date(),
): 'open' | 'sync' | 'ask' {
  if (status) {
    if (status.accepted) return 'open';
    if (memory && !memory.synced && memory.date === status.date) return 'sync';
    return 'ask';
  }
  return memory?.date === businessToday(now) ? 'open' : 'ask';
}

/** setTimeout cannot wait longer than this (about 24.8 days); a larger value fires at once. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * How long to wait before asking again: until the server's next day, plus a few seconds so the
 * question lands after midnight rather than on it, and so not every open tab asks at once.
 */
export function recheckDelay(msUntilNextDay: number, jitterMs: number = Math.random() * 30_000): number {
  const ms = Number.isFinite(msUntilNextDay) ? Math.max(0, msUntilNextDay) : 0;
  return Math.min(MAX_TIMEOUT_MS, Math.max(1_000, ms + 5_000 + Math.max(0, jitterMs)));
}

/**
 * Coming back to a tab: may the server's day have ended since it last answered? Measured as time
 * ELAPSED on this device since that answer, so a device clock that is simply set wrong does not
 * matter (only one changed in between could).
 */
export function dayMayHaveTurned(lastCheck: { atMs: number; msUntilNextDay: number } | null, nowMs: number): boolean {
  if (!lastCheck) return true;
  return nowMs - lastCheck.atMs >= lastCheck.msUntilNextDay;
}
