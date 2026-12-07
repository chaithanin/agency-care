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

/** The month we are in where the business is, as yyyy-mm. */
export function businessMonth(now: Date = new Date()): string {
  return businessToday(now).slice(0, 7);
}

/**
 * Today's business date as a UTC-midnight `Date`, for calendar arithmetic.
 *
 * Range presets have to add and subtract days and land on month and quarter ends, and doing that on
 * a device-local `Date` is what the `getTimezoneOffset()` trick was patching over. Anchoring to UTC
 * midnight makes `getUTC*`/`setUTC*` exact — there is no hour component left to be shifted across a
 * boundary — and `ymdOf` reads back the same day it was built from, in any zone.
 */
export function businessDateAnchor(now: Date = new Date()): Date {
  const [y, m, d] = businessToday(now).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** The yyyy-mm-dd of a `Date` built with `Date.UTC` (see `businessDateAnchor`). */
export const ymdOf = (d: Date): string => d.toISOString().slice(0, 10);

/**
 * `n` days after a yyyy-mm-dd (negative to go back). Calendar arithmetic, no zone involved.
 *
 * This is the one that was actually broken on screen, not merely imprecise. The Calendar page's
 * day arrows did:
 *
 *     const d = new Date(date + 'T00:00:00');   // LOCAL midnight
 *     d.setDate(d.getDate() + n);               // local getter, local setter
 *     setDate(d.toISOString().slice(0, 10));    // read back as UTC
 *
 * Local midnight in Bangkok is 17:00Z the day BEFORE, so the UTC read-back lands a day early and
 * cancels the shift. Measured on a device set to Asia/Bangkok, starting from 2026-11-05:
 * "Next day" gave 2026-11-05 — the arrow did nothing — and "Previous day" gave 2026-11-03,
 * skipping a day. Every user in Thailand, every day.
 *
 * Parsing with the `Z` and shifting with `setUTCDate` keeps the whole operation in one frame, so
 * the answer cannot depend on where the device is.
 */
export function shiftYmd(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || !Number.isFinite(n)) return ymd;
  d.setUTCDate(d.getUTCDate() + n);
  return ymdOf(d);
}

/**
 * First and last day of the month a yyyy-mm or yyyy-mm-dd falls in, `monthOffset` months away.
 *
 * Replaces `new Date(y, m, 1).toISOString()` / `new Date(y, m + 1, 0).toISOString()`, which builds
 * a local Date and reads it as UTC. On a device in Bangkok that pair returned **2026-10-31 to
 * 2026-11-29** for "this month": one day of the previous month included, and the 30th — the last
 * day of the month — left out. Measured, not reasoned.
 */
export function monthRange(ymd: string, monthOffset = 0): { from: string; to: string } {
  const [y, m] = ymd.split('-').map(Number);
  const from = new Date(Date.UTC(y, m - 1 + monthOffset, 1));
  const to = new Date(Date.UTC(y, m + monthOffset, 0));
  return { from: ymdOf(from), to: ymdOf(to) };
}

/**
 * Now, where the business is, shaped for an `<input type="datetime-local">` (`yyyy-mm-ddThh:mm`).
 *
 * The pattern this replaces was `new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 16)`
 * and — checked, not assumed — it produced the SAME STRING this does. `toISOString()` is always
 * UTC whatever the device is set to, so UTC plus seven hours really is Bangkok's wall clock. This
 * is a clearer spelling of a correct line, not a fix: the hand-rolled `+7` is only wrong on the day
 * Thailand's offset changes, and it says nothing about which zone it meant.
 *
 * `sv-SE` again for the ISO-shaped output, which this locale gives as `yyyy-mm-dd hh:mm:ss`.
 * `hourCycle: 'h23'` is stated rather than relied on, so midnight is `00:00` and never `24:00`,
 * which the input would refuse.
 */
export function businessNowInput(now: Date = new Date()): string {
  const [date, time] = now
    .toLocaleString('sv-SE', { timeZone: BUSINESS_TIME_ZONE, hourCycle: 'h23' })
    .split(' ');
  return `${date}T${time.slice(0, 5)}`;
}

/**
 * What somebody typed in a `datetime-local` box as a moment in time, read as Thai time whatever the
 * device is set to. The other way round is `businessNowInput(new Date(iso))`: never `iso.slice(0, 16)`,
 * which shows UTC and moves the time seven hours earlier each time the form is saved.
 */
export const fromBusinessInput = (value: string): string => new Date(`${value.slice(0, 16)}:00+07:00`).toISOString();
