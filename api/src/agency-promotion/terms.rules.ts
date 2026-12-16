/**
 * Standard Terms: their valid dates and who received them (owner's feedback of 15 Dec 2026, #17;
 * the valid dates and the received/read record approved by the owner the same day).
 *
 * Pure rules, so they can be tested without a database. The screen's own copy of the date rules is
 * web/src/utils/termsValidity.ts; a test holds the two to the same answers.
 */
import { EXTERNAL_ROLES } from '../common/deal-visibility';

/**
 * A valid-from / valid-to as the API was sent it: left out = leave it as it is (`undefined`),
 * null or '' = clear it (`null`), `yyyy-mm-dd` = that day at midnight UTC, the way `@db.Date`
 * columns are kept everywhere else in this module.
 */
export function termsDay(v: unknown): Date | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const s = String(v).trim().slice(0, 10);
  const d = new Date(`${s}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The one thing a pair of dates can get wrong. Either side may be open. */
export function termsValidityError(from: Date | null | undefined, to: Date | null | undefined): string | null {
  if (from && to && to.getTime() < from.getTime()) return 'The valid-to date cannot be before the valid-from date';
  return null;
}

const dayKey = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

/**
 * Where a set of terms stands on `today` (a `yyyy-mm-dd`, the business day): not yet valid,
 * valid, or past its valid-to. No dates at all is `open` - valid, with nothing to count down to.
 */
export type TermsCondition = 'open' | 'in_effect' | 'not_yet' | 'expired';

export function termsCondition(
  t: { validFrom?: Date | string | null; validTo?: Date | string | null },
  today: string,
): TermsCondition {
  if (t.validFrom && dayKey(t.validFrom) > today) return 'not_yet';
  if (t.validTo && dayKey(t.validTo) < today) return 'expired';
  return t.validFrom || t.validTo ? 'in_effect' : 'open';
}

/** An agency's own login rather than a member of staff - the same list `assertInternal` refuses. */
export function isExternalReader(role: string | null | undefined): boolean {
  return !!role && EXTERNAL_ROLES.includes(role);
}

/**
 * The read record for one opening. One row per person per set (a unique index on the pair): the
 * first opening creates it, every later one moves `lastReadAt` and counts, and never adds a row.
 * The name and role are kept as they were the first time, like the promotion's own audit trail.
 */
export function termsReadUpsert(
  termsTemplateId: string,
  reader: { id: string; name?: string | null; role?: string | null },
  now: Date,
) {
  return {
    where: { termsTemplateId_userId: { termsTemplateId, userId: reader.id } },
    create: {
      termsTemplateId,
      userId: reader.id,
      userName: reader.name ?? null,
      role: reader.role ?? null,
      external: isExternalReader(reader.role),
      firstReadAt: now,
      lastReadAt: now,
    },
    update: { lastReadAt: now, readCount: { increment: 1 } },
  };
}
