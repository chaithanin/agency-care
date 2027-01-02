import { type PlanBrief, dayRangeLabel, planKindLabel } from './plan-created.rules';
import { clockTime, type TimeStep } from '../ring-hours/ring-hours.rules';

/**
 * The rings of a plan for the person it is for (owner, 2027-01-02: "If we assign them in task or plan
 * they will have ringing reminder also they phone need to ring"; "On assign + 30 min before + at the
 * time"). Pure: no Prisma, no Nest.
 *
 *   given      somebody else enters a plan for a seller: the seller is rung, one message per save
 *              (plan_assigned). Their own plans do not ring them.
 *   30 min     before the time set on a plan, the seller and the people going along (plan_time_reminder)
 *   its time   the same people, at the time
 *
 * A "plan" is an activity plan (`visit_plans`: Activity Plan, My Day, Add Visit, a bulk plan, the Agency
 * Matrix). Only a plan with a time of day has the two time reminders; one still to be started - not
 * checked in, not done, cancelled, postponed or moved - is reminded. Every ring keeps the person's ringing
 * hours (ring-hours.rules.ts).
 */

export const PLAN_ASSIGNED_KEY = 'plan_assigned';
export const PLAN_ASSIGNED_TYPE = 'plan_assigned';
export const PLAN_TIME_KEY = 'plan_time_reminder';
export const PLAN_REMIND_TYPE = 'plan_remind';
/** A plan still to be started. */
export const OPEN_PLAN_STATUSES = ['pending', 'waiting_confirmation', 'confirmed'] as const;

export interface AssignedBrief extends PlanBrief { planTime?: string | null }

/**
 *   one plan    🗓️ Nina planned for you: Trivedi Real Estate, 24 Dec at 10:30 (Call Agency)
 *   several     🗓️ Nina planned 12 visits for you, 15–19 Dec
 */
export function planAssignedMessage(input: { creatorName: string; plans: AssignedBrief[]; total?: number }): { title: string; body: string; link: string; tag: string } | null {
  const plans = input.plans;
  const n = Math.max(input.total ?? plans.length, 0);
  if (!n || !plans.length) return null;
  const creator = input.creatorName.trim() || 'Somebody';
  if (n === 1) {
    const p = plans[0];
    const time = clockTime(p.planTime);
    return {
      title: `🗓️ ${creator} planned for you: ${p.agencyName?.trim() || 'an agency'}, ${dayRangeLabel([p.planDate])}${time ? ` at ${time}` : ''} (${planKindLabel(p)})`,
      body: time ? 'You are reminded 30 minutes before and at the time.' : 'It is on your plans for that day.',
      link: p.id ? `/visits/${p.id}` : '/plans',
      tag: `plan-assigned-${p.id ?? dayRangeLabel([p.planDate])}`,
    };
  }
  const noun = plans.every((p) => /visit/i.test(planKindLabel(p))) ? 'visits' : 'activities';
  const agencies = [...new Set(plans.map((p) => p.agencyName?.trim()).filter((s): s is string => !!s))];
  const named = agencies.slice(0, 3);
  const more = agencies.length - named.length;
  return {
    title: `🗓️ ${creator} planned ${n} ${noun} for you, ${dayRangeLabel(plans.map((p) => p.planDate))}`,
    body: named.length ? `${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}.` : 'They are on your plans.',
    link: '/plans',
    tag: `plan-assigned-${plans.map((p) => p.id).find(Boolean) ?? `${creator}-${dayRangeLabel(plans.map((p) => p.planDate))}`}`,
  };
}

/** The words of the two time reminders of a plan. */
export function planTimeMessage(step: TimeStep, p: { kind: string; agencyName?: string | null; time: string; minutes: number }): { title: string; body: string } {
  const where = p.agencyName?.trim() || 'an agency';
  return step === 'soon'
    ? { title: `⏰ In ${p.minutes} minutes, at ${p.time} — ${p.kind}: ${where}`, body: 'A reminder 30 minutes before the time set on this plan.' }
    : { title: `⏰ It is ${p.time} — ${p.kind}: ${where}`, body: 'The time set on this plan has come.' };
}
