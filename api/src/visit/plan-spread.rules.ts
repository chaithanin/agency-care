/**
 * Laying several agencies out over several days — pure rules (owner, 2026-11-17: "add option to
 * choses few agency together in 1 time for agency plan, and you can control the plan to assign
 * every day the visit will have 3 or 4 agency or you can choses how many per day, - and you can
 * add and customizes every agency category for the plan, and add content of the plan as wrriten").
 *
 * ── What was there ──────────────────────────────────────────────────────────
 *
 * "Add Multiple Agencies" already created many plans in one go — all on ONE date, all with the
 * same purpose and the same note. Planning a week of visits meant opening it once per day and
 * picking that day's three or four agencies by hand each time.
 *
 * ── Why this is not the auto-scheduler coming back ──────────────────────────
 *
 * On 2026-07-14 the owner decided the system must NOT generate or schedule visit plans by itself,
 * and `generateMonth` / `generateFortnight` were made deliberate no-ops. That decision stands and
 * nothing here touches it. The difference is who chooses:
 *
 *     the scheduler that was switched off      this
 *     ─────────────────────────────────        ──────────────────────────────────
 *     picked the agencies itself               a person ticks the agencies
 *     picked the dates itself                  a person picks the first day and how many per day
 *     ran on a timer                           runs when a person presses Create
 *     nobody saw the result until it existed   the layout is shown, and editable, before it is saved
 *
 * It is arithmetic on a person's own choices: agency 1-3 on the first day, 4-6 on the next. No
 * Prisma and no clock in here — the service supplies the days the seller is off.
 */

import { checkCallOrText, CallOrText } from '../common/call-or-text';
import { attendeeCountError, normaliseAttendees } from './visit-attendees.rules';
import { NO_PLAN_CATEGORY, planCategoryProblem } from './plan-category.rules';

/** Past this a single request stops being a plan somebody reviewed and becomes an import. */
export const MAX_SPREAD_AGENCIES = 300;
export const MAX_PER_DAY = 50;
/** How far ahead the layout may run before it gives up, so a bad input cannot loop for years. */
const MAX_DAYS_SCANNED = 730;

export const PLAN_CATEGORIES = ['routine_visit', 'call_appointment'] as const;
export type PlanCategory = (typeof PLAN_CATEGORIES)[number];
export const PLAN_PRIORITIES = ['high', 'medium', 'low'] as const;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day, or null. '2026-02-30' is not one, however well-formed it looks. */
export function validDay(v: unknown): string | null {
  if (typeof v !== 'string' || !ISO_DAY.test(v)) return null;
  const d = new Date(`${v}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return null;
  return v;
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Saturday or Sunday. Asked of the day STRING: which weekday a calendar date is does not depend
 * on a time zone, and going through a local Date is how the 17th becomes a Sunday in one office
 * and a Monday in another.
 */
export function isWeekend(day: string): boolean {
  const dow = new Date(`${day}T00:00:00.000Z`).getUTCDay();
  return dow === 0 || dow === 6;
}

export interface SpreadInput {
  agencyIds: string[];
  startDay: string;
  /** How many a day. `null` means all of them on the first day - what a blank field has always meant. */
  perDay: number | null;
  skipWeekends?: boolean;
  /** Days the seller is off. A plan is never laid on one of these. */
  offDays?: ReadonlySet<string> | readonly string[];
}

export interface SpreadDay { day: string; agencyIds: string[] }
export interface SkippedDay { day: string; reason: 'weekend' | 'day_off' }
export interface SpreadResult {
  days: SpreadDay[];
  /** Days passed over, and why — shown to the person, so a gap in the week is explained. */
  skipped: SkippedDay[];
  total: number;
}

/**
 * Put the chosen agencies onto days, `perDay` at a time, in the order they were chosen.
 *
 * The order is kept on purpose. It is the only ordering the person expressed, and a layout that
 * reshuffled their list would have to be read line by line to be trusted.
 *
 * Throws on input no layout can be made from. Returning an empty result for a bad start day or a
 * zero per-day would read as "there is nothing to plan".
 */
export function spreadPlan(input: SpreadInput): SpreadResult {
  const start = validDay(input.startDay);
  if (!start) throw new Error('Choose the first day of the plan');
  if (input.perDay !== null && (!Number.isInteger(input.perDay) || input.perDay < 1)) {
    throw new Error('Agencies per day must be a whole number, 1 or more');
  }

  // The same agency ticked twice is one visit, not two on different days.
  const ids = [...new Set((input.agencyIds ?? []).filter((x): x is string => typeof x === 'string' && !!x.trim()))];
  if (ids.length > MAX_SPREAD_AGENCIES) throw new Error(`No more than ${MAX_SPREAD_AGENCIES} agencies in one plan`);

  // ── One day, or spread over several? ──
  //
  // The per-day limit exists to catch a slip while SPREADING: 500 typed for 5. It was first
  // applied to every request, and the dialog sends "the number selected" when the field is left
  // blank ("Blank = all on this date"). So sixty agencies with the field blank - which had always
  // created sixty plans on one date - was refused with "No more than 50 agencies in one day", and
  // the dialog could not get past Review.
  //
  // Everything on one day is not a spread and is not limited here: it is what the person asked
  // for by leaving the field blank, and the plan-size limit above still applies. That is said two
  // ways and both are honoured - `null`, and a number at or above how many there are (which is
  // what a page that has not been reloaded still sends).
  const oneDay = input.perDay === null || input.perDay >= ids.length;
  if (!oneDay && (input.perDay as number) > MAX_PER_DAY) throw new Error(`No more than ${MAX_PER_DAY} agencies in one day`);
  const perDay = oneDay ? Math.max(ids.length, 1) : (input.perDay as number);

  const off = input.offDays instanceof Set ? input.offDays : new Set(input.offDays ?? []);
  const days: SpreadDay[] = [];
  const skipped: SkippedDay[] = [];
  let cursor = 0;
  for (let i = 0; cursor < ids.length; i++) {
    if (i >= MAX_DAYS_SCANNED) throw new Error('This plan does not fit in the next two years — check the days off');
    const day = addDays(start, i);
    // A day off is reported as that even when it falls on a weekend the person asked to skip: it
    // is the more specific reason, and "weekend" would hide that the seller is away.
    if (off.has(day)) { skipped.push({ day, reason: 'day_off' }); continue; }
    if (input.skipWeekends && isWeekend(day)) { skipped.push({ day, reason: 'weekend' }); continue; }
    days.push({ day, agencyIds: ids.slice(cursor, cursor + perDay) });
    cursor += perDay;
  }
  return { days, skipped, total: ids.length };
}

export interface PlanItem {
  agencyId: string;
  planDate: string;
  workflowTemplate: PlanCategory;
  priority?: (typeof PLAN_PRIORITIES)[number];
  /** The content of the plan, as written. */
  note?: string;
  actionType?: string;
  /** Call or text: required on a Call / Text row (2026-11-30; refused without since 2026-12-15). */
  plannedCommunicationType?: CallOrText;
}

const text = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  return s ? s.slice(0, max) : undefined;
};

/**
 * The rows to create, from what the client sent after the person reviewed the layout.
 *
 * Every row is checked again here. The preview is a convenience; the save is where it counts, and
 * a client that edited a date into nonsense must be told so rather than have that row silently
 * dropped — a plan for eleven agencies that quietly creates ten is the worst outcome available.
 */
export function normalisePlanItems(value: unknown): { items: PlanItem[]; problems: string[] } {
  const problems: string[] = [];
  if (!Array.isArray(value)) return { items: [], problems: ['No plans were sent'] };
  if (value.length > MAX_SPREAD_AGENCIES) return { items: [], problems: [`No more than ${MAX_SPREAD_AGENCIES} plans in one request`] };
  const items: PlanItem[] = [];
  const seen = new Set<string>();
  value.forEach((raw, i) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const agencyId = text(r.agencyId, 64);
    const planDate = validDay(r.planDate);
    if (!agencyId) { problems.push(`Row ${i + 1}: no agency`); return; }
    if (!planDate) { problems.push(`Row ${i + 1}: "${String(r.planDate ?? '')}" is not a date`); return; }
    // One agency on one day once. Two rows for the same pair is a double-click, not two visits.
    const key = `${agencyId}|${planDate}`;
    if (seen.has(key)) return;
    seen.add(key);
    const cat = text(r.workflowTemplate, 40);
    const pri = text(r.priority, 10);
    const category = cat && (PLAN_CATEGORIES as readonly string[]).includes(cat) ? (cat as PlanCategory) : undefined;
    // Every row says what it is (owner, 2026-12-15; plan-category.rules.ts): a row with no category,
    // or one this list does not know, is refused - stored, it would print no category on the report.
    if (!category) { problems.push(`Row ${i + 1}: ${cat ? `"${cat}" is not a category` : NO_PLAN_CATEGORY}`); return; }
    // A bad call-or-text choice is REFUSED too: it is a value the person picked on this row, and
    // dropping it would save a plan that says less than they chose — the "eleven rows saved as ten"
    // failure this function exists to prevent. And a Call / Text row must say which of the two.
    const callOrText = checkCallOrText(r.plannedCommunicationType, category);
    if (callOrText.error) { problems.push(`Row ${i + 1}: ${callOrText.error}`); return; }
    const noCategory = planCategoryProblem({ workflowTemplate: category, plannedCommunicationType: callOrText.value });
    if (noCategory) { problems.push(`Row ${i + 1}: ${noCategory}`); return; }
    items.push({
      agencyId,
      planDate,
      workflowTemplate: category,
      ...(pri && (PLAN_PRIORITIES as readonly string[]).includes(pri) ? { priority: pri as PlanItem['priority'] } : {}),
      ...(text(r.note, 4000) ? { note: text(r.note, 4000) } : {}),
      ...(text(r.actionType, 60) ? { actionType: text(r.actionType, 60) } : {}),
      ...(callOrText.value ? { plannedCommunicationType: callOrText.value } : {}),
    });
  });
  return { items, problems };
}

// ─── What goes with every plan of one request (owner, 2026-12-12) ────────────────────────────
//
// "add sapce to add comments to guide the seller to tallk about something when we visit them" and
// "add another seller or user to here so both of them get this plan" - asked of the Create Visit
// Plans dialog on the Agencies page.

/** The longest guidance kept, the same limit as a row's own content. */
export const MAX_GUIDANCE = 4000;

/**
 * What the seller is asked to talk about, stored as the plan's `requestDetails` - the field the plan
 * list already shows as "Task Details" - and NOT as its `note`, which is the content the seller
 * edits while preparing the visit. Guidance kept there would be typed over by the first edit.
 */
export function planGuidance(value: unknown): string | undefined {
  return text(value, MAX_GUIDANCE);
}

/**
 * The other people who get these plans, as employee ids.
 *
 * They are recorded as ATTENDEES of each plan, not given plans of their own: a visit made by two
 * people is one visit that appears in both people's lists and reports (visit-attendees.rules.ts),
 * and two plans for one visit would double every count that adds plans up. The plan's own seller is
 * dropped from the list, and so are blanks and repeats. Anything that is not a list is a problem,
 * said as one, rather than an empty list that would quietly create plans for one person only.
 */
export function coVisitorIds(value: unknown, ownerEmployeeId: string): { ids: string[]; problem: string | null } {
  if (value === undefined || value === null) return { ids: [], problem: null };
  if (!Array.isArray(value)) return { ids: [], problem: 'The people going along were not sent as a list' };
  const rows = normaliseAttendees(
    value.filter((v): v is string => typeof v === 'string').map((employeeId) => ({ employeeId })),
    ownerEmployeeId,
  );
  const tooMany = attendeeCountError(rows);
  if (tooMany) return { ids: [], problem: tooMany };
  return { ids: rows.map((r) => r.employeeId), problem: null };
}
