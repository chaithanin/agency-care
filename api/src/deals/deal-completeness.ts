import { isBudgetBand } from '../common/budget-bands';

/**
 * What "all the information" on a deal means (owner, 2026-10-26): "force seller to fill all
 * information in the deals", with an hourly reminder while anything is still blank.
 *
 * ONE list, here. The board's "Missing info" filter, the badge on the card and the hourly nudge all
 * read it, so a seller cannot be chased for a field the filter does not show or shown a field the
 * nudge does not count. Before this, "missing info" meant two fields on the customer and nothing
 * else, while the phrase on screen said "missing info".
 *
 * Deliberately NOT required:
 *
 *  - **agency** — a walk-in or an online customer has none, and demanding one would push sellers to
 *    invent one, which is worse than a blank.
 *  - **closer** — not every deal has one, and the board is not the place to force that choice.
 *  - **objection / probability note** — judgement, written when there is something to write. A
 *    required free-text box gets filled with a full stop.
 *  - **budget range** (owner, 2026-10-30) — dropped from the list after it was measured rather than
 *    argued about. It was blank on 498 of 532 incomplete deals, so it looked like the field to fix;
 *    but freeing a deal needs every one of its blanks filled, and budget was the ONLY blank on 61.
 *    Against that, nothing in this application reads it: no report, no chart, no filter — only the
 *    deal card shows it. Nationality, which frees 4 on its own, was KEPT for exactly that reason:
 *    the Closed Deals report filters on it. The field is still on the form and still saved; the
 *    system has stopped insisting on it before it starts reminding people.
 *
 * The money field depends on the kind of deal: a sale has a selling price, a rental has a monthly
 * rent and a term. Asking a rental for a selling price is how a list of "incomplete" deals fills up
 * with deals that are complete.
 */

export interface DealForCompleteness {
  dealType?: string | null;
  customerPhone?: string | null;
  leadId?: string | null;
  saleId?: string | null;
  interestedProjects?: string[];
  quotaCategory?: string | null;
  unitCount?: number | null;
  sellingPrice?: number | null;
  rentMonthly?: number | null;
  rentMonths?: number | null;
  nextFollowUpAt?: Date | string | null;
}

export interface LeadForCompleteness {
  nationality?: string | null;
  qualBudget?: string | null;
}

export interface MissingField {
  key: string;
  label: string;
  /** Where the field lives, so the UI can say which form to open. */
  on: 'deal' | 'customer';
}

const filled = (v: unknown): boolean =>
  v !== null && v !== undefined && String(v).trim() !== '';

/**
 * Every field still blank, in the order a seller would fill them. An empty array means complete.
 *
 * A deal with no linked customer is missing the customer fields too — it cannot be complete by
 * having nowhere to put them, which is the loophole a `lead ? ... : skip` check leaves open.
 */
export function missingDealFields(
  deal: DealForCompleteness,
  lead: LeadForCompleteness | null | undefined,
): MissingField[] {
  const out: MissingField[] = [];
  const need = (ok: boolean, key: string, label: string, on: 'deal' | 'customer' = 'deal') => {
    if (!ok) out.push({ key, label, on });
  };

  need(!!deal.leadId, 'customer', 'Customer not linked');
  need(filled(deal.customerPhone), 'customerPhone', 'Customer phone');
  need(!!deal.saleId, 'saleId', 'Salesperson');
  need((deal.interestedProjects ?? []).length > 0, 'interestedProjects', 'Interested project');
  need(filled(deal.quotaCategory), 'quotaCategory', 'Quota / ownership type');
  need((deal.unitCount ?? 0) > 0, 'unitCount', 'Number of units');

  // the money field follows the kind of deal; asking a rental for a selling price makes a complete
  // deal look incomplete forever
  if (deal.dealType === 'rental') {
    need((deal.rentMonthly ?? 0) > 0, 'rentMonthly', 'Monthly rent');
    need((deal.rentMonths ?? 0) > 0, 'rentMonths', 'Rental term (months)');
  } else {
    need((deal.sellingPrice ?? 0) > 0, 'sellingPrice', 'Selling price');
  }

  need(!!deal.nextFollowUpAt, 'nextFollowUp', 'Next follow-up date');

  // On the customer, not the deal — the two existing checks, kept so this does not become a second
  // definition of the same thing.
  need(filled(lead?.nationality), 'nationality', 'Nationality', 'customer');

  return out;
}

/** The filter values the board offers. `any` is the one the reminder uses. */
export type MissingFilter = 'any' | 'nationality' | 'deal' | 'customer';

export function matchesMissingFilter(missing: MissingField[], filter: string): boolean {
  if (!missing.length) return false;
  switch (filter) {
    case 'nationality': return missing.some((m) => m.key === 'nationality');
    case 'deal': return missing.some((m) => m.on === 'deal');
    case 'customer': return missing.some((m) => m.on === 'customer');
    default: return true; // 'any'
  }
}

/**
 * When the nudge runs — ONCE a day (owner, 2026-10-30), at 09:10 Bangkok.
 *
 * It used to run every hour between 09:00 and 18:00, which is ten messages a day to a seller who
 * has not finished typing. That window existed to keep it out of the night, and the reasoning was
 * right as far as it went: a notification somebody silences at 03:00 is one they silence for good.
 *
 * What the window could not fix is that ten a day is the same mistake in daylight. On 9 November
 * every seller with an incomplete deal crosses the grace period together, and the measurement that
 * settled this was blunt: relaxing the required fields frees 196 of 532 deals, which still leaves
 * every one of those sellers holding at least one — so each would have been buzzed ten times a day
 * regardless. The cadence was the problem, not the field list.
 *
 * One a day is still a reminder. The hour is kept inside working hours for the same reason the
 * window was, and it is now carried by the schedule itself rather than by a guard the schedule
 * makes redundant.
 */
export const NUDGE_HOUR = 9;
export const NUDGE_MINUTE = 10;

/** The cron the reminder is registered with. Here so the schedule and the docs cannot drift. */
export const NUDGE_CRON = `${NUDGE_MINUTE} ${NUDGE_HOUR} * * *`;

/**
 * How long a deal may sit incomplete before anybody is reminded about it (owner, 2026-10-26).
 *
 * Three days, measured from when the deal STARTED being incomplete — `Booking.incompleteSince`,
 * which the hourly job maintains. Measuring from `createdAt` instead would be simpler and wrong:
 * every legacy deal was created months ago, so the whole backlog would be past its deadline on the
 * first run and every seller would be buzzed at once, which is the thing the grace period exists to
 * prevent. Because the job stamps the column itself, its first run gives the existing backlog three
 * days starting from that run.
 */
export const INCOMPLETE_GRACE_DAYS_DEFAULT = 14;

/**
 * Extended from 3 to 14 days on the owner's instruction, 2026-10-27 ("ยืด"), and made tunable
 * without a deploy at the same time.
 *
 * **Extending postpones the wave; it does not remove it.** All 541 open deals were stamped by the
 * job's first run, so they leave the grace period together whatever the number is — 3 days put that
 * on 29 October, 14 days puts it on 9 November. Every seller with an incomplete deal still gets
 * hourly reminders from 09:00 to 18:00 on the same day. What the longer window buys is time to fix
 * the data, which is the only thing that actually prevents the wave.
 *
 * `DEAL_GRACE_DAYS` is read at call time rather than at import, so a running instance picks up a
 * new value on its next hourly run without a restart. Be precise about what that buys, though:
 * this project deploys with `--set-env-vars`, which REPLACES the whole set, so a value set by hand
 * with `gcloud run services update` works immediately and is then silently dropped by the next
 * deploy — the way `GCS_PRIVATE_BUCKET` went missing once. The durable place is `deploy.ps1`.
 *
 * A value below 1 or above 365, or anything unparseable, falls back to the default rather than
 * switching the reminder off by typo.
 */
export function graceDays(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.DEAL_GRACE_DAYS);
  if (!Number.isFinite(raw) || raw < 1 || raw > 365) return INCOMPLETE_GRACE_DAYS_DEFAULT;
  return Math.floor(raw);
}

/** @deprecated Read `graceDays()` instead — this is the default, not necessarily what is in force. */
export const INCOMPLETE_GRACE_DAYS = INCOMPLETE_GRACE_DAYS_DEFAULT;

/**
 * Is this deal's incompleteness old enough to chase?
 *
 * A deal with no stamp has not been seen by the job yet — it is stamped on this run and chased on a
 * later one, never on the run that first noticed it. That is deliberate: a deal created two minutes
 * ago is incomplete because nobody has finished typing, and reminding somebody about that is how
 * the reminder gets muted.
 */
export function nudgeDue(
  incompleteSince: Date | string | null | undefined,
  now: Date,
  days: number = graceDays(),
): boolean {
  if (!incompleteSince) return false;
  const since = new Date(incompleteSince).getTime();
  if (Number.isNaN(since)) return false;
  return now.getTime() - since >= days * 86_400_000;
}

/** How long it has been incomplete, in whole days, for the message. */
export function incompleteDays(incompleteSince: Date | string, now: Date): number {
  return Math.floor((now.getTime() - new Date(incompleteSince).getTime()) / 86_400_000);
}

/** One line naming what is still blank, short enough to read on a phone. */
export function nudgeBody(dealName: string, missing: MissingField[]): string {
  const names = missing.map((m) => m.label);
  const shown = names.slice(0, 3).join(', ');
  const more = names.length > 3 ? `, and ${names.length - 3} more` : '';
  return `${dealName} — still missing: ${shown}${more}`;
}
