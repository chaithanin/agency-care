import { ValidationOptions, ValidateBy, buildMessage } from 'class-validator';
import { isDayString } from './day-range';

/**
 * A date a caller sends must be a day that exists — `@IsDateString` does not check that.
 *
 * `@IsDateString()` and `@IsISO8601()` both delegate to validator.js's `isISO8601`, which checks
 * the SHAPE and not the calendar unless it is asked to. So `2026-02-30` passes, `new Date` turns it
 * into 2 March, and the value is stored as a day nobody chose. On a promotion that is a campaign
 * running on the wrong dates; on a task due date it is a deadline quietly moved.
 *
 * This is the same defect #252 fixed on the read side — `?to=2026-02-30` silently widened a range
 * by two days — arriving through a DTO instead of a query string. It reuses the same calendar check,
 * `isDayString` from common/day-range.ts, so the write side and the read side now agree on what a
 * day is.
 *
 * ── What it accepts ──────────────────────────────────────────────────────────
 *
 * A string that STARTS with a real `yyyy-mm-dd`, optionally followed by a time and offset that
 * `Date` can read:
 *
 *     2026-10-31                     ok
 *     2026-10-31T08:00:00Z           ok
 *     2026-10-31T08:00:00+07:00      ok
 *     2026-02-30                     REJECTED - February has 28 days in 2026
 *     2026-02-30T00:00:00Z           REJECTED - same day, same answer
 *     2026-13-01, 2026-10-32         REJECTED
 *     '', '   ', garbage             REJECTED
 *
 * The day part is checked on its own rather than by round-tripping the parsed `Date`, because with
 * an offset the parsed instant's UTC day legitimately differs from the day in the text —
 * `2026-10-31T23:00:00+07:00` is 31 October to the sender and 31 October is what must be validated.
 *
 * It is strictly narrower than what it replaces, so the only requests it newly refuses are
 * impossible days and ISO forms this product has never sent (ordinal days, week dates, a bare
 * `20261031`). That narrowing is the point; `@IsDateString` is the thing that gave false confidence.
 */
export function isRealDateString(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const s = value.trim();
  const day = /^(\d{4}-\d{2}-\d{2})(?:[T ].*)?$/.exec(s)?.[1];
  if (!day || !isDayString(day)) return false;
  // The remainder — a time, a zone — only has to be something `Date` can read.
  return Number.isFinite(new Date(s).getTime());
}

export const IS_REAL_DATE = 'isRealDate';

/** Drop-in replacement for `@IsDateString()` / `@IsISO8601()` that also checks the calendar. */
export function IsRealDate(validationOptions?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: IS_REAL_DATE,
      validator: {
        validate: (value): boolean => isRealDateString(value),
        defaultMessage: buildMessage(
          (each) => `${each}$property must be a real calendar date (yyyy-mm-dd, or an ISO timestamp)`,
          validationOptions,
        ),
      },
    },
    validationOptions,
  );
}
