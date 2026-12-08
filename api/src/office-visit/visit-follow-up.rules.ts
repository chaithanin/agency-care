import { normaliseNextPlanStatus } from './next-plan.rules';

/**
 * The follow-up of an office visit report (owner, 2026-12-08, on the "Next appointment" of a visit: "must
 * choose a follow-up date ... otherwise it will not let them complete the report"). The date and time are
 * the visit's Next Plan; what happens with them is the same as for an activity (seller-follow-up.rules.ts).
 *
 *   required   this save finishes the report: no date and time, no finished report
 *   keep       a finished report is edited: a follow-up that exists moves, and one may be added
 *   call_off   the report now says there is no follow-up (Old Customer "No", or Next Plan "Cancelled")
 *   none       not finished yet, or finished before this rule with no time set: nothing is asked
 *
 * "Follow-up Required: No" of an old customer's report is the one exception, and it existed before.
 */
export function visitFollowUpStep(v: {
  completedBefore: boolean;
  completed: boolean;
  /** Old Customer report: the answer to "Follow-up Required". */
  followUpRequired?: boolean | null;
  nextPlanStatus?: unknown;
  time?: string | null;
  hasFollowUp: boolean;
}): 'required' | 'keep' | 'call_off' | 'none' {
  const off = v.followUpRequired === false || (v.hasFollowUp && normaliseNextPlanStatus(v.nextPlanStatus) === 'cancelled');
  if (off) return v.hasFollowUp ? 'call_off' : 'none';
  if (!v.completed) return 'none';
  if (!v.completedBefore) return 'required';
  return v.hasFollowUp || v.time ? 'keep' : 'none';
}

/** The day of a stored date or of what the form sent, or '' when there is none. */
export const dayText = (v: unknown): string =>
  v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10)) : typeof v === 'string' ? v.trim().slice(0, 10) : '';

/** "HH:MM", or null: anything else is not a time and is not stored as one. */
export const timeText = (v: unknown): string | null => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim()) ? v.trim() : null);
