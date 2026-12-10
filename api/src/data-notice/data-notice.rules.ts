/**
 * The daily data-property warning (owner, 2026-12-10).
 *
 * Every account sees a warning that the data in the system belongs to the company, once per
 * calendar day, and cannot use the web app until it is accepted. Each acceptance is kept in
 * `data_notice_acceptances`. The words themselves live in the web (web/src/components/
 * DataNoticeGate.tsx): the API stores which version of them was shown, never the text.
 *
 * The rules here are pure so every way of getting them wrong can be tested without a database.
 *
 * ── Decisions worth stating ───────────────────────────────────────────────────
 *
 * **The day is decided here, in Asia/Bangkok** (`businessDay()`), not by the browser. A laptop with
 * a wrong clock or a phone set to another zone gets the same day as the office. The answer also
 * carries how long is left of that day, as a DURATION, so the browser can ask again at midnight
 * without trusting its own clock.
 *
 * **The person who accepts is the person at the keyboard.** In "view as" (impersonation) the token
 * names the account being looked at, but the administrator is the one reading the warning. Their
 * acceptance is recorded under their own id, never under the account they are viewing, which never
 * accepted anything. An administrator who already accepted today is not asked again for "view as".
 *
 * **Only the first acceptance of a day is kept.** A second press (another tab, a double tap, a
 * retry after a lost answer) changes nothing: the record says when the person FIRST accepted and
 * from where.
 *
 * **Nothing else in the API is blocked.** The fence is the web app's screen. Blocking requests on
 * the server would lock out the mobile app (agency-mobile), the LINE pages and every background
 * job that runs as a user, none of which show this warning.
 */

import { businessDay } from '../common/day-range';

/** What the browser is told about today. */
export interface DataNoticeStatus {
  /** The business day this answer is about, yyyy-mm-dd in Asia/Bangkok. */
  date: string;
  /** Has the person at the keyboard accepted the warning on this day? */
  accepted: boolean;
  /** When they first accepted it today (ISO), or null. */
  acceptedAt: string | null;
  /** Milliseconds until the next business day begins: when to ask again. */
  msUntilNextDay: number;
}

/** The part of the request user these rules read. */
export interface NoticeActor {
  id: string;
  isImpersonated?: boolean;
  impersonatorId?: string;
}

/**
 * Whose acceptance this is: the administrator's own in "view as", otherwise the account's.
 *
 * An impersonation token without an impersonator id cannot happen today (auth.service always puts
 * one in), but if it ever did, the account's own id is the only id there is.
 */
export function actorId(user: NoticeActor): string {
  return user.isImpersonated && user.impersonatorId ? user.impersonatorId : user.id;
}

/** The business day at `now`: its key for the DATE column, and how long is left of it. */
export function noticeDay(now: Date = new Date()): { date: string; dateKey: Date; msUntilNextDay: number } {
  const day = businessDay(now);
  return {
    date: day.ymd,
    dateKey: day.dateKey,
    msUntilNextDay: Math.max(0, day.endExclusive.getTime() - now.getTime()),
  };
}

/**
 * The client address as recorded, or null when it is not known.
 *
 * `req.ip` (with `trust proxy` set in main.ts, the same value the login audit records). An IPv4
 * address that Node reports in its IPv6-mapped form (`::ffff:1.2.3.4`) is kept as the plain IPv4
 * address people recognise. Anything longer than an IPv6 address can be is not an address.
 */
export function cleanIp(ip: string | null | undefined): string | null {
  const s = (ip ?? '').trim();
  if (!s) return null;
  const v4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(s);
  const out = v4 ? v4[1] : s;
  return out.length <= 45 ? out : null;
}

/** The browser's own description, cut to a length a column and a reader can hold. */
export function cleanUserAgent(ua: string | string[] | null | undefined): string | null {
  const s = (Array.isArray(ua) ? ua[0] : ua ?? '').trim();
  return s ? s.slice(0, 300) : null;
}

/** The version of the words the browser says it showed, if it said one. */
export function cleanVersion(v: string | null | undefined): string | null {
  const s = (v ?? '').trim();
  return s ? s.slice(0, 64) : null;
}

/** The answer for one person on one day, from the row (if any) that records their acceptance. */
export function statusOf(
  day: { date: string; msUntilNextDay: number },
  row: { acceptedAt: Date } | null | undefined,
): DataNoticeStatus {
  return {
    date: day.date,
    accepted: !!row,
    acceptedAt: row ? row.acceptedAt.toISOString() : null,
    msUntilNextDay: day.msUntilNextDay,
  };
}
