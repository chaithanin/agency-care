/**
 * The Dashboard's Seller Performance table, split by kind of activity (owner, 2026-11-30).
 *
 * The table showed two pairs, VISIT and CALLS, each "done / planned" for the range the dashboard
 * is set to. Those two words hid most of what a salesperson does:
 *
 *   CALLS  = plans whose workflowTemplate is exactly 'call_appointment' (the Call / Text workflow)
 *   VISIT  = EVERY other plan - a site visit, but also Visit Us, Bring Customer, LINE follow-ups,
 *            Call Follow-ups, legacy "call" plans, events and "other" all read as "Visit".
 *
 * The owner chose the columns: WE VISIT THEM | VISIT US | CALL | TEXT | BRING CUSTOMER. Each is
 * still "done / planned", over the same plans, with the same two rules as before:
 *
 *   planned = a VisitPlan in the range whose status is not cancelled / rescheduled / postponed
 *   done    = one of those that was made: checked in, the call or message recorded, reported, or
 *             finished (`isWorked`, common/activity-progress.ts). Until 2026-12-08 it had to be status
 *             'done' AND reported, so a call with its report saved was not counted until the Next
 *             Action step. Whether the report is written is the red mark on the row, not the count.
 *
 * Which column a plan goes in is the shared vocabulary, `activityKindOf` (common/activity-label.ts):
 *
 *   visit           -> WE VISIT THEM
 *   visit_us        -> VISIT US
 *   bring_customer  -> BRING CUSTOMER
 *   line            -> TEXT            (a LINE follow-up is a message)
 *   call            -> CALL or TEXT, by what was recorded - see `callOrText` below
 *   event, other    -> none of the five: counted as `other` and shown beside the row
 *
 * Two buckets exist so that nothing silently drops out of the table:
 *   `callTextUnmarked` - a Call / Text plan nobody has said was a call or a text. It is in NEITHER
 *                        the CALL nor the TEXT figure; guessing would put a fact on screen that no
 *                        one entered. The page says how many there are.
 *   `other`            - events and "other" plans, which have no column of their own.
 *
 * So, for every salesperson, the five columns + unmarked + other add up exactly to what VISIT +
 * CALLS counted before - test/dashboard/seller-activity-split.spec.ts holds that on a fixture.
 *
 * The phone call LOG (CallHistory) was never part of this table - it feeds only the "Total
 * Salespeople Activity Today" tile - and still is not.
 *
 * This module imports only the shared vocabulary, so a test can load it.
 */
import { activityKindOf } from '../common/activity-label';
import { OFF_PLAN_STATUSES, isWorked } from '../common/activity-progress';

/** The five columns, in the order the owner chose. */
export const SELLER_ACTIVITY_COLUMNS = ['weVisit', 'visitUs', 'call', 'text', 'bringCustomer'] as const;
export type SellerActivityColumn = (typeof SELLER_ACTIVITY_COLUMNS)[number];
export type SellerActivityBucket = SellerActivityColumn | 'callTextUnmarked' | 'other';
export const SELLER_ACTIVITY_BUCKETS: readonly SellerActivityBucket[] = [...SELLER_ACTIVITY_COLUMNS, 'callTextUnmarked', 'other'];

export type DonePlanned = { done: number; planned: number };
export type SellerActivitySplit = Record<SellerActivityBucket, DonePlanned>;

/** The plan fields the split reads. A query selecting fewer silently moves plans between columns. */
export type SplitPlan = {
  status: string;
  workflowTemplate?: string | null;
  actionType?: string | null;
  communicationType?: string | null;
  /**
   * The call-or-text chosen when the plan was made (VisitPlan.plannedCommunicationType, added
   * 2026-11-30; see common/call-or-text.ts). Selected by the dashboard query and used here for a
   * plan that has not recorded `communicationType` yet.
   */
  plannedCommunicationType?: string | null;
  report?: unknown;
  checkin?: unknown;
};

/** Statuses that take a plan out of "planned" altogether - unchanged from the old table. */
export const NOT_PLANNED_STATUSES = OFF_PLAN_STATUSES;

export const isPlannedPlan = (p: SplitPlan) => !NOT_PLANNED_STATUSES.includes(p.status);
export const isDonePlan = (p: SplitPlan) => isPlannedPlan(p) && isWorked(p);

const typeOf = (v?: string | null): 'call' | 'text' | null => {
  const t = String(v ?? '').trim().toLowerCase();
  return t === 'call' || t === 'text' ? t : null;
};

/**
 * A Call / Text kind of plan: a call, a text, or not known.
 *
 *  1. What the rep recorded doing (`communicationType`) wins - it is the fact.
 *  2. Else what was chosen when planning (`plannedCommunicationType`), when that field exists.
 *  3. Else a Call Follow-up (`call_followup`) is a call: the template is named "Call Follow-up" and
 *     its step is "call". That is the plan's own definition, not a guess.
 *  4. Anything else - a Call / Text plan not recorded yet, a legacy plan whose action is just
 *     "call" (the Matrix's C, which covers a phone call or a LINE message) - is unmarked.
 */
export function callOrText(p: SplitPlan): 'call' | 'text' | null {
  const recorded = typeOf(p.communicationType);
  if (recorded) return recorded;
  const planned = typeOf(p.plannedCommunicationType);
  if (planned) return planned;
  if ((p.workflowTemplate ?? '').trim().toLowerCase() === 'call_followup') return 'call';
  return null;
}

/** The one bucket a plan is counted in. */
export function sellerActivityBucket(p: SplitPlan): SellerActivityBucket {
  switch (activityKindOf(p)) {
    case 'visit': return 'weVisit';
    case 'visit_us': return 'visitUs';
    case 'bring_customer': return 'bringCustomer';
    case 'line': return 'text';
    case 'call': return callOrText(p) ?? 'callTextUnmarked';
    default: return 'other';
  }
}

export const emptySplit = (): SellerActivitySplit =>
  Object.fromEntries(SELLER_ACTIVITY_BUCKETS.map((b) => [b, { done: 0, planned: 0 }])) as SellerActivitySplit;

/** Adds one plan to a split. A plan that is not "planned" (cancelled etc.) is not counted at all. */
export function addToSplit(split: SellerActivitySplit, p: SplitPlan): void {
  if (!isPlannedPlan(p)) return;
  const b = split[sellerActivityBucket(p)];
  b.planned++;
  if (isDonePlan(p)) b.done++;
}

export function splitSellerActivity(plans: readonly SplitPlan[]): SellerActivitySplit {
  const split = emptySplit();
  for (const p of plans) addToSplit(split, p);
  return split;
}
