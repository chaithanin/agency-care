import { BadRequestException } from '@nestjs/common';
import { bangkokToday, zoneOffsetMs } from '../common/day-range';
import type { ReportBucket } from '../common/report-status-stage';
import { appointmentKind } from '../online-sale/online-summary.rules';
import { RING, ringTime } from '../seller-follow-up/follow-up-ring.rules';
import { dayAndTime, dueAtOf } from '../seller-follow-up/seller-follow-up.rules';

export { JOURNEY_ORIGIN, JOURNEY_SWITCH } from './viewing-journey.keys';

/**
 * The after-viewing journey (owner, 2026-12-15, #32 Pipelines): a customer who viewed a project is
 * followed up 1 hour, 1 day, 2 days and 1 week after the viewing, and then every month, each step with a
 * due time, an overdue state, a reminder and a ring. Pure: no Prisma, no Nest.
 *
 *   a viewing          an office visit that is a project visit or a site visit - `appointmentKind`, the one
 *                      line the Online Sale summary already states for it - with a customer (its own, or
 *                      its deal's). Arriving for a gallery appointment writes such a visit too, so a
 *                      viewing is counted once whichever way it was recorded.
 *   one journey        per viewing (unique on the visit). A newer viewing of the same customer ends the
 *                      older journey ("replaced"), so a seller is never rung twice for one customer.
 *   working hours      every due time is moved into 08:00-20:00 Bangkok (`ringTime`), the hours the
 *                      follow-up ring keeps: a step that would fall at night waits for 08:00.
 *   the ring           a step does not ring by itself. A day before it is due it gets a task (My Day,
 *                      Tasks, the overdue reminders) and a `seller_follow_ups` row, and the follow-up
 *                      ring rings it at its time - the same call screen, Answer and Later, bell and push.
 *   late               a step whose time passed more than 12 hours before it could be set (the switch was
 *                      off, the server down) is marked missed and never rung, as the ring itself does.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const FIXED_STEPS = [
  { kind: '1h', label: '1 hour', ms: HOUR },
  { kind: '1d', label: '1 day', ms: DAY },
  { kind: '2d', label: '2 days', ms: 2 * DAY },
  { kind: '1w', label: '1 week', ms: 7 * DAY },
] as const;

/** `seq` of the first monthly step; month n is `FIXED_STEPS.length + n`. */
export const FIRST_MONTH_SEQ = FIXED_STEPS.length + 1;

export const JOURNEY = {
  /** Monthly steps after the first week. The owner may change it; nothing else depends on the number. */
  maxMonths: 12,
  /** A viewing recorded up to this many days after it took place still starts its journey. */
  startWindowDays: 3,
  /** A step gets its task and its ring this long before it is due, so it is on My Day the day before. */
  activateAheadHours: 24,
  /** Later than this when it could first be set, a step is missed rather than rung - the ring's own limit. */
  tooLateHours: RING.tooLateHours,
} as const;

export const stepKind = (seq: number): string =>
  (seq < FIRST_MONTH_SEQ ? FIXED_STEPS[seq - 1].kind : `${seq - FIXED_STEPS.length}m`);

export function stepLabel(seq: number): string {
  if (seq < FIRST_MONTH_SEQ) return FIXED_STEPS[seq - 1].label;
  const n = seq - FIXED_STEPS.length;
  return n === 1 ? '1 month' : `${n} months`;
}

/** `months` calendar months later on the Bangkok wall clock; the 31st becomes the last day of a shorter month. */
export function addBangkokMonths(at: Date, months: number): Date {
  const local = new Date(at.getTime() + zoneOffsetMs(at));
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth() + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const wall = new Date(Date.UTC(y, m, Math.min(local.getUTCDate(), last), local.getUTCHours(), local.getUTCMinutes(), local.getUTCSeconds(), local.getUTCMilliseconds()));
  return new Date(wall.getTime() - zoneOffsetMs(wall));
}

/** When step `seq` of a viewing at `viewedAt` is due: inside 08:00-20:00 Bangkok, like every ring. */
export function stepDueAt(viewedAt: Date, seq: number): Date {
  const raw = seq < FIRST_MONTH_SEQ
    ? new Date(viewedAt.getTime() + FIXED_STEPS[seq - 1].ms)
    : addBangkokMonths(viewedAt, seq - FIXED_STEPS.length);
  return ringTime(raw);
}

export interface PlannedStep { seq: number; kind: string; dueAt: Date }

/** The steps a journey starts with: the four fixed ones and the first month. Later months come one at a time. */
export function firstSteps(viewedAt: Date): PlannedStep[] {
  return Array.from({ length: FIRST_MONTH_SEQ }, (_, i) => ({ seq: i + 1, kind: stepKind(i + 1), dueAt: stepDueAt(viewedAt, i + 1) }));
}

/** The month after this step, or null: fixed steps add none, and the journey stops after `maxMonths`. */
export function nextMonthSeq(seq: number): number | null {
  if (seq < FIRST_MONTH_SEQ) return null;
  return seq - FIXED_STEPS.length < JOURNEY.maxMonths ? seq + 1 : null;
}

// ── the viewing ─────────────────────────────────────────────────────────────────────────────

/** An office visit that is a viewing. Same two marks as the Online Sale summary's `appointmentKind`. */
export const isViewing = (v: { meetingMode?: string | null; visitType?: string | null; deletedAt?: Date | null }): boolean =>
  !v.deletedAt && appointmentKind(v) === 'viewing';

/** The same, as the `where` of the read: the job reads only these, then asks `isViewing` of each. */
export const VIEWING_VISIT_WHERE = {
  deletedAt: null,
  OR: [{ meetingMode: 'project_visit' }, { visitType: 'site_visit' }],
};

export interface VisitForJourney {
  id: string;
  visitAt: Date;
  leadId: string | null;
  bookingId: string | null;
  agencyId: string | null;
  customerName: string;
  saleId: string | null;
  saleIds?: string[] | null;
  followUpResponsibleId?: string | null;
  meetingMode?: string | null;
  visitType?: string | null;
  deletedAt?: Date | null;
}

export type SellerCandidate = { userId: string } | { employeeId: string };

/**
 * Who follows the customer up, best first: the person the visit report named for the follow-up, the
 * customer's own seller (the one who sees the customer), the seller on the visit, the deal's seller. The
 * first one still on the staff list with a login is it.
 */
export function sellerCandidates(
  visit: Pick<VisitForJourney, 'saleId' | 'saleIds' | 'followUpResponsibleId'>,
  lead: { ownerIds?: string[] | null } | null,
  deal: { saleId?: string | null } | null,
): SellerCandidate[] {
  const out: SellerCandidate[] = [];
  const user = (id?: string | null) => { if (id && !out.some((c) => 'userId' in c && c.userId === id)) out.push({ userId: id }); };
  user(visit.followUpResponsibleId);
  for (const e of lead?.ownerIds ?? []) if (e && !out.some((c) => 'employeeId' in c && c.employeeId === e)) out.push({ employeeId: e });
  user(visit.saleId);
  for (const u of visit.saleIds ?? []) user(u);
  user(deal?.saleId);
  return out;
}

// ── setting a step up ───────────────────────────────────────────────────────────────────────

export type Activation = 'later' | 'now' | 'missed';

/** Is it time to give a step its task and ring? `missed`: it came too late to ring, as the ring decides. */
export function activation(dueAt: Date, now: Date): Activation {
  if (dueAt.getTime() - now.getTime() > JOURNEY.activateAheadHours * HOUR) return 'later';
  if (now.getTime() - dueAt.getTime() > JOURNEY.tooLateHours * HOUR) return 'missed';
  return 'now';
}

/** "Viewing follow-up (1 day) — Somchai Jaidee" */
export const stepTaskTitle = (seq: number, customer: string) => `Viewing follow-up (${stepLabel(seq)}) — ${customer}`.slice(0, 200);

export function stepTaskDescription(seq: number, customer: string, viewedAt: Date): string {
  const { date, time } = dayAndTime(viewedAt);
  return `Follow up ${customer} ${stepLabel(seq)} after the viewing on ${date} at ${time}. `
    + 'Write what came of it under Sales › Pipelines & Journeys, or close this task when it is done.';
}

// ── where a step stands ─────────────────────────────────────────────────────────────────────

export type StepState = 'upcoming' | 'due_today' | 'overdue' | 'done' | 'missed' | 'cancelled';

export interface StepFacts { dueAt: Date; doneAt?: Date | null; outcome?: string | null }
export interface StepTask { status: string; dueDate?: Date | null; dueTime?: string | null; doneAt?: Date | null }

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** When it is due now: its task's day and time, because the task can be moved like any follow-up task. */
export function effectiveDue(step: StepFacts, task?: StepTask | null): Date {
  if (!task?.dueDate) return step.dueAt;
  return dueAtOf(task.dueDate, task.dueTime && TIME.test(task.dueTime) ? task.dueTime : dayAndTime(step.dueAt).time);
}

/**
 * Where a step stands. Its own outcome first; then its task, because closing the task on the Tasks page is
 * also doing the step; then its time: past it is overdue, the same Bangkok day is due today.
 */
export function stepState(step: StepFacts, task: StepTask | null | undefined, now: Date): StepState {
  if (step.doneAt) return step.outcome === 'missed' ? 'missed' : step.outcome === 'journey_ended' ? 'cancelled' : 'done';
  if (task?.status === 'done') return 'done';
  if (task?.status === 'cancelled') return 'cancelled';
  const due = effectiveDue(step, task);
  if (due.getTime() <= now.getTime()) return 'overdue';
  return bangkokToday(due) === bangkokToday(now) ? 'due_today' : 'upcoming';
}

/** When it was done, by its own outcome or by its task. */
export const doneAtOf = (step: StepFacts, task?: StepTask | null): Date | null => step.doneAt ?? task?.doneAt ?? null;

/** Done by the end of the Bangkok day it was due. */
export const doneOnTime = (due: Date, doneAt: Date): boolean => bangkokToday(doneAt) <= bangkokToday(due);

/** A step the seller may still write an outcome on: open, and its task and ring have been made. */
export const isOpenStep = (state: StepState) => state === 'overdue' || state === 'due_today' || state === 'upcoming';

// ── what came of it ─────────────────────────────────────────────────────────────────────────

export const STEP_OUTCOMES = {
  reached: 'Talked to the customer',
  no_answer: 'No answer',
  interested: 'Still interested',
  not_interested: 'Not interested',
  new_viewing: 'Booked another viewing',
  reserved: 'Reserved a unit',
  other: 'Other',
} as const;

export const END_OUTCOMES = {
  bought: 'Bought',
  not_interested: 'Not interested',
  lost_contact: 'Could not reach the customer',
  other: 'Other',
} as const;

/** Written by the system, never chosen on the page. */
export const SYSTEM_OUTCOMES = {
  missed: 'Missed: its time had passed before it could be set',
  journey_ended: 'The journey ended',
  replaced: 'A newer viewing started a new journey',
  customer_closed: 'The customer was closed',
} as const;

export const outcomeLabel = (v?: string | null): string =>
  (v ? ({ ...STEP_OUTCOMES, ...END_OUTCOMES, ...SYSTEM_OUTCOMES } as Record<string, string>)[v] ?? v.replace(/_/g, ' ') : '');

export const NOTE_MAX = 1000;

/** The outcome and note a person sent, or a 400 that says what to choose. */
export function parseAnswer<T extends Record<string, string>>(body: unknown, list: T): { outcome: keyof T & string; note: string | null } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const outcome = typeof b.outcome === 'string' ? b.outcome.trim() : '';
  if (!Object.prototype.hasOwnProperty.call(list, outcome)) {
    throw new BadRequestException(`Choose what came of it: ${Object.values(list).join(', ')}.`);
  }
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, NOTE_MAX) : '';
  if (outcome === 'other' && !note) throw new BadRequestException('Write what happened when you choose Other.');
  return { outcome, note: note || null };
}

/** The customer was closed (closed, ended, lost): the journey stops instead of ringing on. */
export { isClosedLeadStatus } from '../customer-lead/lead-status';

// ── the reports ─────────────────────────────────────────────────────────────────────────────

export interface SellerJourneyStats {
  viewings: number;
  openJourneys: number;
  stepsDue: number;
  doneOnTime: number;
  doneLate: number;
  missed: number;
  overdueNow: number;
}

export const emptyStats = (): SellerJourneyStats => ({ viewings: 0, openJourneys: 0, stepsDue: 0, doneOnTime: 0, doneLate: 0, missed: 0, overdueNow: 0 });

export interface StatJourney { id: string; userId: string | null; viewedAt: Date; status: string }
export interface StatStep { journeyId: string; userId: string | null; state: StepState; due: Date; doneAt: Date | null }

/**
 * The journey side of the per-seller pipeline, keyed by the seller's login ('' = nobody). Viewings and
 * steps count when they fall in the range; open journeys and overdue steps are counted as they are now.
 * A step belongs to the seller it was set for.
 */
export function journeyStatsBySeller(
  journeys: StatJourney[], steps: StatStep[], range: { gte: Date; lt: Date },
): Map<string, SellerJourneyStats> {
  const out = new Map<string, SellerJourneyStats>();
  const row = (id: string | null) => { const k = id ?? ''; if (!out.has(k)) out.set(k, emptyStats()); return out.get(k)!; };
  const inRange = (d: Date) => d.getTime() >= range.gte.getTime() && d.getTime() < range.lt.getTime();
  const owner = new Map(journeys.map((j) => [j.id, j.userId]));
  for (const j of journeys) {
    if (inRange(j.viewedAt)) row(j.userId).viewings++;
    if (j.status === 'open') row(j.userId).openJourneys++;
  }
  for (const s of steps) {
    const r = row(s.userId ?? owner.get(s.journeyId) ?? null);
    if (s.state === 'overdue') r.overdueNow++;
    if (!inRange(s.due) || s.state === 'cancelled') continue;
    r.stepsDue++;
    if (s.state === 'missed') r.missed++;
    if (s.state === 'done' && s.doneAt) {
      if (doneOnTime(s.due, s.doneAt)) r.doneOnTime++;
      else r.doneLate++;
    }
  }
  return out;
}

/** The report columns of a deal still being worked (common/report-status-stage.ts): not sold, cancelled or missed. */
export const OPEN_PIPELINE_BUCKETS: readonly ReportBucket[] = ['open', 'followUp1', 'followUp2', 'followUp3', 'followUp4', 'holding', 'reservation'];

export interface AgencyCustomerRow {
  agencyId: string | null;
  customers: number;
  active: number;
  viewed: number;
  inJourney: number;
  inPipeline: number;
  sold: number;
}

/**
 * Customers per agency: the customers registered under each agency (`customer_leads.agency_id`), and how
 * far they have got - viewed a project, in an open journey, with a deal still in the pipeline, sold. The
 * customers with no agency are one row at the end (`agencyId` null). Most customers first.
 */
export function customersByAgency(input: {
  leads: { id: string; agencyId: string | null; status?: string | null }[];
  journeys: { leadId: string; status: string }[];
  deals: { leadId: string | null; bucket: ReportBucket | null }[];
  isClosed: (status?: string | null) => boolean;
  openBuckets?: readonly ReportBucket[];
}): AgencyCustomerRow[] {
  const open = new Set<ReportBucket>(input.openBuckets ?? OPEN_PIPELINE_BUCKETS);
  const viewed = new Set(input.journeys.map((j) => j.leadId));
  const journeying = new Set(input.journeys.filter((j) => j.status === 'open').map((j) => j.leadId));
  const piped = new Set(input.deals.filter((d) => d.leadId && d.bucket && open.has(d.bucket)).map((d) => d.leadId!));
  const sold = new Set(input.deals.filter((d) => d.leadId && d.bucket === 'closedDeals').map((d) => d.leadId!));
  const rows = new Map<string, AgencyCustomerRow>();
  for (const l of input.leads) {
    const k = l.agencyId ?? '';
    const r = rows.get(k) ?? { agencyId: l.agencyId ?? null, customers: 0, active: 0, viewed: 0, inJourney: 0, inPipeline: 0, sold: 0 };
    r.customers++;
    if (!input.isClosed(l.status)) r.active++;
    if (viewed.has(l.id)) r.viewed++;
    if (journeying.has(l.id)) r.inJourney++;
    if (piped.has(l.id)) r.inPipeline++;
    if (sold.has(l.id)) r.sold++;
    rows.set(k, r);
  }
  return [...rows.values()].sort((a, b) => Number(!a.agencyId) - Number(!b.agencyId) || b.customers - a.customers);
}
