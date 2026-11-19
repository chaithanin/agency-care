/**
 * Reading a `yyyy-mm-dd` out of a query string (2026-10-06).
 *
 * Six endpoints had written this themselves — training, expenses, bookings, scheduling, agency
 * onboarding and the seller-performance report — in five near-identical copies that differed only
 * in `isNaN` versus `Number.isNaN`. Five of them shared the same hole:
 *
 *   new Date('2026-02-30')  →  a perfectly valid Date of 2 March
 *
 * An isNaN check passes that, so a range asked for "to 30 Feb" silently came back two days wider
 * than requested. Wrong, and with nothing to show it was wrong. The check here is a ROUND TRIP: a
 * value that does not come back as the string that went in is refused.
 *
 * Both shapes the callers need are here, so nobody has to re-derive one from the other:
 *   `parseDayUTC` for the services that build a Prisma `where`
 *   `dayStringOr` for the controllers that pass a string on with a default
 *
 * Midnight UTC, deliberately and consistently: the callers compare against stored timestamps, and a
 * local-time parse would move the boundary by the server's offset.
 */

import { BadRequestException } from '@nestjs/common';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The day as a UTC Date, or undefined when the text is absent, malformed, or names a day that does
 * not exist. Refusing is the right answer: a half-open range still narrows, and a guessed boundary
 * is a wrong answer presented as a right one.
 */
export function parseDayUTC(value?: string | null): Date | undefined {
  if (!value || !ISO_DAY.test(value)) return undefined;
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return undefined;
  // The round trip. '2026-02-30' parses to 2 March, and '2026-02-29' in a non-leap year to 1 March;
  // neither is the day that was asked for.
  if (d.toISOString().slice(0, 10) !== value) return undefined;
  return d;
}

/** True when the text names a real day. */
export function isDayString(value?: string | null): boolean {
  return parseDayUTC(value) !== undefined;
}

/**
 * The day as the string it came in as, or `fallback` when it is not a real day.
 *
 * For controllers that hand a string onward. `?? ` is not enough on its own: an empty `from=` is a
 * string, so it passes a nullish check and becomes `new Date('')` — an Invalid Date reaching the
 * database, which is a 500 rather than a default.
 */
export function dayStringOr(value: string | undefined | null, fallback: string): string {
  return isDayString(value) ? (value as string) : fallback;
}

/**
 * The exclusive upper bound for a range that should INCLUDE its last day.
 *
 * `lte: <that day>` matches only timestamps at exactly midnight, so anything recorded later in the
 * day falls out of its own range — which reads as missing data. Every caller wants `lt: the next
 * midnight`, and every caller was writing `+ 86400000` by hand.
 */
export function endOfDayExclusive(value?: string | null): Date | undefined {
  const d = parseDayUTC(value);
  return d ? new Date(d.getTime() + 86_400_000) : undefined;
}

/**
 * The day a WRITE is going to be stored under, or a 400 naming the field (2026-11-03).
 *
 * `parseDayUTC` answers `undefined` for an unreal day, which suits a filter — a range that cannot be
 * read is simply not applied. A write has no such option: the row has to land on some day, and the
 * day it lands on is the one the reader will see. So the three places that store a day straight from
 * a request used `new Date(value + 'T00:00:00.000Z')` and got JavaScript's answer, which is not a
 * refusal but the NEXT real day:
 *
 *     new Date('2026-11-31T00:00:00.000Z')  →  1 December
 *     new Date('2026-02-30T00:00:00.000Z')  →  2 March
 *
 * On the Visit Matrix the day is part of `agencyId_employeeId_date_activityType`, so a tick sent for
 * 31 November was stored on 1 December and the cell the seller clicked stayed empty — no error
 * anywhere, and the work appears to have not been done.
 *
 * Worse, a handler can enforce a rule on the TEXT and then store a different day. `reschedulePlan`
 * refuses a move outside the current month by comparing `'2026-02-30'.slice(0, 7)`, which passes,
 * and then writes 2 March: the rule it just applied and the row it wrote disagree. Parsing first
 * removes that gap, because after this call the text and the stored day are the same day by
 * construction — which is also what makes the plain `<` and `slice(0, 7)` comparisons around it
 * safe, since a round-tripped `yyyy-mm-dd` sorts lexicographically exactly as it sorts in time.
 *
 * It takes `unknown` on purpose. These handlers are typed `Record<string, string>` but read
 * `@Body()`, which the global ValidationPipe skips, so at runtime the value can be a number or an
 * object — and `body.toDate.slice(...)` on one of those is a TypeError, which is a 500 blamed on the
 * server. Refusing here happens before any caller reaches for a string method.
 */
export function requireDayUTC(value: unknown, field = 'date'): Date {
  const day = typeof value === 'string' ? parseDayUTC(value) : undefined;
  if (!day) {
    throw new BadRequestException(`${field} must be a real calendar date in yyyy-mm-dd form.`);
  }
  return day;
}

/**
 * A `from`/`to` pair out of a query string, as the Prisma filter for a column (2026-10-31).
 *
 * Sixteen list and report endpoints had written this themselves, straight off an unvalidated
 * `@Query`, and every copy shared two holes. The first is loud and the second is not:
 *
 *   `?to=garbage`     → `new Date(...)` is an Invalid Date, and Prisma refuses it with a
 *                       PrismaClientValidationError BEFORE it reaches the database. There is no
 *                       exception filter in this app, so that surfaces as a bare **500**. A typo in
 *                       a date box answered "Internal Server Error" with nothing to act on.
 *   `?to=2026-02-30`  → parses to 2 MARCH. No error anywhere, and the range comes back two days
 *                       wider than the one that was asked for.
 *
 * So the range is refused rather than guessed, and the message says what shape is wanted —
 * `visit-records.service.ts` was the one site that already did this, and this is its rule made
 * shared. 400 and not a dropped filter: dropping `to` silently means "to forever", which is the
 * wider-than-asked answer again, this time with no bound at all.
 *
 * Half-open, `lt` the next midnight, for the reason `endOfDayExclusive` gives: `lte` on a
 * `23:59:59` boundary loses the final second of the last day, and `lte` on a bare midnight loses
 * the whole of it.
 *
 * Midnight UTC, because that is what the rest of this file commits to. Note that
 * `office-visit.service.ts` deliberately uses `+07:00` — a Bangkok day, which for a Thai business
 * is arguably the right one — so the two disagree by seven hours for anything logged between
 * midnight and 07:00. That is a question about what a day MEANS, not a bug in the parsing, and it
 * is left for the owner to decide rather than changed quietly underneath reported numbers.
 */
export function dayRangeFilter(
  from: string | null | undefined,
  to: string | null | undefined,
  label = 'The date range',
): { gte?: Date; lt?: Date } | undefined {
  if (!from && !to) return undefined;
  const gte = from ? parseDayUTC(from) : undefined;
  const lt = to ? endOfDayExclusive(to) : undefined;
  if ((from && !gte) || (to && !lt)) {
    throw new BadRequestException(`${label} must be real calendar dates in yyyy-mm-dd form.`);
  }
  /**
   * A range that runs backwards is refused, not answered (2026-11-05).
   *
   * Both dates can be real and the range still be impossible. `?from=2026-12-01&to=2026-01-01`
   * built `{ gte: 2026-12-01, lt: 2026-01-02 }` — measured, this is what the function returned —
   * and Prisma turns that into `col >= '2026-12-01' AND col < '2026-01-02'`, which no row can
   * satisfy. So the request came back 200 with an EMPTY list and nothing anywhere saying why.
   *
   * An empty answer is the most expensive wrong answer this app can give, because it reads as a
   * fact about the business: no visits that month, no leads that week, nobody owing anything. The
   * malformed-date case above is already a 400 for exactly this reason; an inverted range is the
   * same mistake one step later, and it was the one case that fell through.
   *
   * No swapping. Swapping answers a question the caller did not ask and hides the mistake in the
   * filter box they are about to use again. Nothing legitimately asks for a backwards range: both
   * bounds come off a query string at all 22 call sites, and the one place that used to build one
   * by defaulting a missing bound (the visit KPI dashboard) is fixed in the same change.
   */
  if (gte && lt && gte.getTime() >= lt.getTime()) {
    throw new BadRequestException(`${label} starts after it ends — ${from} is later than ${to}.`);
  }
  return { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
}

/**
 * A yyyy-mm period as a half-open UTC range: `[start, endExclusive)`.
 *
 * The KPI report built this as `new Date(year, month - 1, 1)` to `new Date(year, month, 0)` and
 * compared it with `lte`. Two things were wrong with that, in four places:
 *
 *   `new Date(year, month, 0)` is MIDNIGHT on the last day of the month. Against a date-only column
 *   like `planDate` that is harmless, but against a real timestamp — `doneAt` on a task,
 *   `createdAt` on an agency — `lte: midnight` excludes everything that happened after midnight on
 *   the last day. A task finished at 10am on 31 October did not count towards October, and the
 *   report simply showed a smaller number.
 *
 *   `new Date(year, month - 1, 1)` is LOCAL midnight. On a server east of UTC that is the previous
 *   month, so the range would quietly start a few hours early. Cloud Run runs UTC so this has never
 *   bitten, which is exactly why it would be missed after a move.
 *
 * Half-open is the shape that cannot be got wrong: `gte: start, lt: endExclusive` includes every
 * instant of the last day whatever the column's time of day, and needs no end-of-day arithmetic at
 * the call site.
 */
export function monthRangeUTC(period: string): { start: Date; endExclusive: Date } | undefined {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (!m) return undefined;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return undefined;
  return {
    start: new Date(Date.UTC(year, month - 1, 1)),
    endExclusive: new Date(Date.UTC(year, month, 1)),
  };
}

/** The business runs in Thailand; every "today" a person sees should be Thailand's today. */
export const BUSINESS_TIME_ZONE = 'Asia/Bangkok';

/**
 * Today's calendar date where the business is, as yyyy-mm-dd (2026-10-06).
 *
 * The codebase had three different notions of today, and between 00:00 and 07:00 Bangkok time two
 * of them returned YESTERDAY:
 *
 *   new Date().toISOString().slice(0, 10)                    UTC today
 *   new Date(now.getTime() + 7 * 3600 * 1000).toISOString()  a hand-rolled +7
 *   new Date().toLocaleDateString('sv-SE', { timeZone })     Bangkok today
 *
 * Two files in the commission feature disagreed with each other: an agency agreement was judged
 * expired against Bangkok's date while a commission's overdue status was judged against UTC's. Same
 * screen, same feature, different days, for seven hours out of every twenty-four.
 *
 * The IANA zone rather than a fixed offset: Thailand has no daylight saving today, so `+7` happens
 * to work, but encoding an offset means the next person copies an offset. `sv-SE` is the locale
 * trick for an ISO-shaped date — it formats as yyyy-mm-dd.
 */
export function bangkokToday(now: Date = new Date()): string {
  return now.toLocaleDateString('sv-SE', { timeZone: BUSINESS_TIME_ZONE });
}

/**
 * The zone's offset from UTC at a given instant, in milliseconds.
 *
 * Derived from the zone rather than written down: format the instant in that zone as a naive
 * `yyyy-mm-dd hh:mm:ss`, read it back as if it were UTC, and subtract. Asia/Bangkok has been a flat
 * +07:00 since 1952, so a literal would work today — but a literal is also how a zone that later
 * gains daylight saving breaks silently, and this costs nothing.
 */
export function zoneOffsetMs(at: Date, timeZone: string = BUSINESS_TIME_ZONE): number {
  const naive = at.toLocaleString('sv-SE', { timeZone }).replace(' ', 'T');
  return new Date(`${naive}Z`).getTime() - at.getTime();
}

/**
 * A business day as the two things a query needs, which are NOT the same value.
 *
 * `dateKey` is UTC midnight of the business date, for DATE-ONLY columns. `planDate`, `apptDate`,
 * `employeeHoliday.date` and the leave dates are stored at UTC midnight, so the thing to compare
 * them with is the date itself, not an instant.
 *
 * `start`/`endExclusive` are the real instants the business day spans — 17:00 UTC the previous day
 * to 17:00 UTC today — for TIMESTAMP columns: `checkinAt`, `createdAt`, `visitAt`.
 *
 * Using one for the other is how a dashboard ends up counting a different day from the one it is
 * labelled with. The Dashboard service had a method called `bkkDay()` whose body was pure UTC and
 * which fed both kinds of column from the same pair of values; the name is why nobody noticed.
 */
export function businessDay(now: Date = new Date()): {
  ymd: string; dateKey: Date; start: Date; endExclusive: Date;
} {
  const ymd = bangkokToday(now);
  const dateKey = new Date(`${ymd}T00:00:00.000Z`);
  const offset = zoneOffsetMs(new Date(`${ymd}T12:00:00.000Z`));
  const start = new Date(dateKey.getTime() - offset);
  return { ymd, dateKey, start, endExclusive: new Date(start.getTime() + 86_400_000) };
}

/**
 * The instant a business day BEGINS, for any date-only key — not just today (2026-11-11).
 *
 * `businessDay()` answers this for the current date and nothing else, so a report asking about a
 * chosen month or a chosen From–To range had no way to get the instants and used UTC midnight
 * instead. That is correct for a `@db.Date` column and wrong for a timestamp, and the two kinds sit
 * side by side in the same query object: `scheduling.service.ts` bounded `planDate` (date-only,
 * right) and `createdAt`/`visitAt`/`updatedAt` (timestamps, seven hours out) from one pair of
 * values.
 *
 * Takes the UTC-midnight key a range is already expressed in and returns the instant, so a
 * half-open `[gte, lt)` in date keys converts to a half-open range in instants by calling this on
 * each end — which is why there is one function here and not a day version plus a month version.
 *
 * The offset is read at NOON of that day, exactly as `businessDay()` does: midnight is the instant
 * a DST transition would land on, and Thailand not having one today is not a reason to write code
 * that would be wrong if it did.
 */
export function businessDayStart(dateKey: Date, timeZone: string = BUSINESS_TIME_ZONE): Date {
  // An Invalid Date passes through as one (2026-11-19). Some callers still hand over an unvalidated
  // `new Date(q.from)`; before they were converted, that reached Prisma and invalid-date.filter.ts
  // answered 400. A RangeError from `toISOString()` here would have turned it into a bare 500.
  if (Number.isNaN(dateKey.getTime())) return new Date(Number.NaN);
  const ymd = dateKey.toISOString().slice(0, 10);
  const offset = zoneOffsetMs(new Date(`${ymd}T12:00:00.000Z`), timeZone);
  return new Date(dateKey.getTime() - offset);
}

/**
 * A half-open range of date keys as the half-open range of INSTANTS it spans in the business zone.
 *
 * `{ gte, lt }` in, `{ gte, lt }` out, so a caller swaps one for the other at the point where it
 * knows which kind of column it is filtering, and the shape of the filter never changes.
 */
export function businessInstantRange(range: { gte: Date; lt: Date }): { gte: Date; lt: Date } {
  return { gte: businessDayStart(range.gte), lt: businessDayStart(range.lt) };
}

/**
 * Whatever bounds a `dayRangeFilter` result has, as Bangkok instants (owner, 2026-11-19).
 *
 * The owner decided that every day the system uses is a Bangkok day. `dayRangeFilter` stays the
 * one place a From–To pair is read and refused (malformed, unreal, backwards — all a 400 before any
 * query), and its UTC-midnight keys stay right for `@db.Date` columns. A TIMESTAMP column wraps the
 * result in this, at the line that knows which kind of column it is filtering:
 *
 *     createdAt: businessInstants(dayRangeFilter(q.from, q.to))
 *
 * A one-sided range stays one-sided and `undefined` stays `undefined`, so it drops into every call
 * site that already did `if (range) where.x = range`. Never wrap a range bound to a `@db.Date`
 * column: Prisma sends a Date to a date column as its UTC calendar day, so 17:00Z the evening
 * before would widen the range by a whole day.
 */
export function businessInstants(
  range: { gte?: Date; lt?: Date } | undefined,
): { gte?: Date; lt?: Date } | undefined {
  if (!range) return undefined;
  return {
    ...(range.gte ? { gte: businessDayStart(range.gte) } : {}),
    ...(range.lt ? { lt: businessDayStart(range.lt) } : {}),
  };
}
