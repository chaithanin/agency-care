/**
 * What day it is, for a business that runs in Thailand (2026-10-06).
 *
 * The browser had five different answers to this, and they contradicted each other on screen:
 *
 *   new Date().toISOString().slice(0, 10)                        UTC today
 *   new Date(Date.now() + 7 * 3600 * 1000).toISOString()         a hand-rolled +7
 *   new Date(d - d.getTimezoneOffset() * 60000).toISOString()    whatever zone the laptop is in
 *   new Date().toLocaleDateString('sv-SE')                       the same, via the locale
 *   new Date().toLocaleDateString('sv-SE', { timeZone })         Bangkok today
 *
 * The Calendar page used the first for its "today" highlight and the third for its Today button, so
 * before 07:00 in Thailand the highlighted day and the day the button jumped to were different. A
 * form that prefills "today" filled in yesterday for anyone opening it early.
 *
 * The browser's own zone is not the answer either. A manager opening the app from another country
 * should see the same working day as the office, because the data, the reports and the cron jobs are
 * all about Thailand's day. So this takes the zone from the business, not from the device, and
 * matches `bangkokToday()` on the server exactly.
 *
 * `sv-SE` is the locale trick for an ISO-shaped date: it formats as yyyy-mm-dd.
 */

export const BUSINESS_TIME_ZONE = 'Asia/Bangkok';

/** Today where the business is, as yyyy-mm-dd. */
export function businessToday(now: Date = new Date()): string {
  return now.toLocaleDateString('sv-SE', { timeZone: BUSINESS_TIME_ZONE });
}

/** Any date as its yyyy-mm-dd in the business's zone. */
export function businessYmd(d: Date | string | number): string {
  return new Date(d).toLocaleDateString('sv-SE', { timeZone: BUSINESS_TIME_ZONE });
}

/**
 * `n` days before today, in the business's zone.
 *
 * Counted by shifting the DATE rather than subtracting milliseconds, so it cannot drift across a
 * zone boundary: `Date.now() - n * 86_400_000` then read in UTC gives the wrong day for the first
 * seven hours of every Thai day, which is the same fault one layer down.
 */
export function businessDaysAgo(n: number, now: Date = new Date()): string {
  const [y, m, d] = businessToday(now).split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d - n));
  return shifted.toISOString().slice(0, 10);
}
