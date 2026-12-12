import { bangkokToday, businessDayStart, parseDayUTC, zoneOffsetMs } from '../common/day-range';
import { actionForType } from '../common/report-types';
import { isOffPlan } from '../common/activity-progress';
import { GENERAL_FOLLOW_UP, isNextAction, nextActionLabel } from '../common/next-actions';

/**
 * The follow-up a report must end with (owner, 2026-12-08: "the seller must choose a follow-up date next
 * day, otherwise it will not let them complete the report ... the task and plan will be there ... if he
 * does not make another report it will show like pending").
 *
 * One report has one follow-up (`SellerFollowUp`, unique on the record reported on). Saving the report
 * makes the next activity and its task; saving it again moves them. Pure: no Prisma, no Nest.
 */

/** `Task.sourceType` of the task a follow-up makes. It only says where the task came from (PLAIN_SOURCES). */
export const FOLLOW_UP_SOURCE = 'seller_follow_up';

export type FollowUpOrigin = 'visit_plan' | 'office_visit';

/** What the form sends. `unknown`, because the workflow endpoints take a plain body. */
export interface FollowUpAsk { type?: unknown; date?: unknown; time?: unknown }
export interface FollowUpChoice { type: string; date: string; time: string }

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Did the form send a follow-up at all? Half of one is an answer too, and is refused as incomplete. */
export const isAsked = (ask?: FollowUpAsk | null): boolean => !!ask && [ask.type, ask.date, ask.time].some((v) => !!text(v));

export const choiceOf = (ask: FollowUpAsk): FollowUpChoice => ({ type: text(ask.type), date: text(ask.date).slice(0, 10), time: text(ask.time) });

/** What is asked of this record: an office visit has only a date and a time, so the next step is filled in. */
export const askOn = (origin: FollowUpOrigin, ask?: FollowUpAsk | null): FollowUpAsk =>
  (origin === 'office_visit' && isAsked(ask) ? { ...ask, type: GENERAL_FOLLOW_UP } : ask ?? {});

/** What is wrong with the follow-up, in words the seller can act on, or null. */
export function followUpProblem(origin: FollowUpOrigin, ask: FollowUpAsk | null | undefined, now: Date = new Date()): string | null {
  const c = choiceOf(origin === 'office_visit' ? { ...ask, type: GENERAL_FOLLOW_UP } : ask ?? {});
  const missing = [...(c.type ? [] : ['the next step']), ...(c.date ? [] : ['the date']), ...(c.time ? [] : ['the time'])];
  if (missing.length) return `Set the follow-up to finish the report. Still missing: ${missing.join(', ')}.`;
  if (origin !== 'office_visit' && !isNextAction(c.type)) return 'Choose the next step of the follow-up from the list.';
  return whenProblem(c.date, c.time, now, 'tomorrow');
}

/**
 * The date and time of a follow-up: a real day, a time of day, and not too early. The one date rule,
 * shared by the visit report (`tomorrow`: from the next Bangkok day) and by every task or report made
 * for a deal or a customer (`now`: this minute or later, Bangkok time; owner, 2026-12-09, 53.jpg).
 */
export function whenProblem(date: string, time: string, now: Date, earliest: 'tomorrow' | 'now'): string | null {
  if (!parseDayUTC(date)) return 'The follow-up date is not a real day.';
  if (!TIME.test(time)) return 'The follow-up time must be a time of day, such as 14:30.';
  if (earliest === 'tomorrow' && date <= bangkokToday(now)) return 'The follow-up date must be later than today.';
  if (earliest === 'now' && dueAtOf(date, time).getTime() < Math.floor(now.getTime() / 60_000) * 60_000) {
    return 'The follow-up must be now or later (Bangkok time), not in the past.';
  }
  return null;
}

/** A Bangkok day and time of day as the instant it names. */
export function dueAtOf(date: string | Date, time: string): Date {
  const key = date instanceof Date ? date : parseDayUTC(date)!;
  const [h, m] = time.split(':').map(Number);
  return new Date(businessDayStart(key).getTime() + (h * 60 + m) * 60_000);
}

/** The same instant, back as the Bangkok day and time the seller chose. */
export function dayAndTime(at: Date): { date: string; time: string } {
  const local = new Date(at.getTime() + zoneOffsetMs(at)).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

/**
 * The kind of activity each next step makes. Visiting, bringing a customer and training are visits;
 * everything else is done by calling or writing to the agency.
 */
export function followUpPlanShape(action: string): { workflowTemplate: string; actionType: string; plannedCommunicationType: 'call' | 'text' | null } {
  const visit: Record<string, { template: string; action: string }> = {
    visit_again: { template: 'routine_visit', action: actionForType('routine_visit', '') ?? 'visit' },
    bring_customer: { template: 'bring_customer', action: 'bring_customer' },
    training: { template: 'training', action: 'training' },
  };
  const own = Object.prototype.hasOwnProperty.call(visit, action) ? visit[action] : null;
  if (own) return { workflowTemplate: own.template, actionType: own.action, plannedCommunicationType: null };
  return {
    workflowTemplate: 'call_appointment',
    actionType: actionForType('call_appointment', '') ?? 'call',
    plannedCommunicationType: ['send_promotion', 'send_price'].includes(action) ? 'text' : 'call',
  };
}

/** "Call Again — Siam Property" */
export const followUpTitle = (action: string, who: string) => `${nextActionLabel(action)} — ${who}`.slice(0, 200);

export interface FollowUpPlanLike {
  status?: string | null;
  planDate?: Date;
  planTime?: string | null;
  report?: unknown;
  checkin?: unknown;
  communicationType?: string | null;
}

/**
 * May the follow-up activity still be moved?
 *   free     nothing has happened on it: a new date moves it
 *   worked   checked in, called, reported or finished: it is history, and its own report sets what is next
 *   gone     cancelled, postponed, replaced or deleted: a new date makes a new activity
 */
export function planStanding(plan: FollowUpPlanLike | null | undefined): 'free' | 'worked' | 'gone' {
  if (!plan || isOffPlan(plan)) return 'gone';
  return plan.status === 'done' || plan.report || plan.checkin || plan.communicationType ? 'worked' : 'free';
}

/** When it is due: the activity's own day and time, because it can be moved from its page or the Matrix. */
export function dueOf(row: { dueAt: Date }, plan?: FollowUpPlanLike | null): Date {
  if (!plan?.planDate) return row.dueAt;
  return dueAtOf(plan.planDate, plan.planTime && TIME.test(plan.planTime) ? plan.planTime : dayAndTime(row.dueAt).time);
}

export type FollowUpState = 'waiting' | 'pending' | 'done' | 'postponed' | 'cancelled';

/**
 * Where a follow-up stands. With an activity only its REPORT ends it: closing the task, or ticking the
 * activity done without writing anything, leaves it "Pending follow-up" (owner, 2026-12-08). A follow-up
 * with no activity (a visitor with no agency) is ended by its task, and one with neither by answering it.
 */
export function followUpState(
  row: { dueAt: Date; planId?: string | null; taskId?: string | null; answeredAt?: Date | null },
  plan: FollowUpPlanLike | null,
  task: { status: string } | null,
  now: Date = new Date(),
): FollowUpState {
  const open = (due: Date): FollowUpState => (due.getTime() <= now.getTime() ? 'pending' : 'waiting');
  if (row.planId) {
    if (plan?.status === 'postponed') return 'postponed';
    if (!plan || isOffPlan(plan)) return 'cancelled';
    return plan.report ? 'done' : open(dueOf(row, plan));
  }
  if (row.taskId) {
    if (!task || task.status === 'cancelled') return 'cancelled';
    return task.status === 'done' ? 'done' : open(row.dueAt);
  }
  return row.answeredAt ? 'done' : open(row.dueAt);
}

/** Is the form only sending back what is already set? Then nothing is written, however old the date is. */
export function sameFollowUp(choice: FollowUpChoice, row: { action?: string | null; dueAt: Date }, plan?: FollowUpPlanLike | null): boolean {
  const now = dayAndTime(dueOf(row, plan));
  return choice.type === (row.action ?? '') && choice.date === now.date && choice.time === now.time;
}

/**
 * What an activity's own change means for its follow-up: reported or called off ends it, postponed
 * without a date keeps it open and quiet, a new day or time moves the task and the ring with it.
 */
export function afterPlanChange(row: { dueAt: Date }, plan: FollowUpPlanLike | null): { do: 'done' | 'cancelled' | 'quiet' | 'same' } | { do: 'move'; dueAt: Date } {
  if (plan?.status === 'postponed') return { do: 'quiet' };
  if (!plan || isOffPlan(plan)) return { do: 'cancelled' };
  if (plan.report) return { do: 'done' };
  if (plan.status === 'done') return { do: 'quiet' }; // ticked off with no report: no more ringing, still pending
  const due = dueOf(row, plan);
  return due.getTime() === row.dueAt.getTime() ? { do: 'same' } : { do: 'move', dueAt: due };
}
