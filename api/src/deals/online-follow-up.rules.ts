import { bangkokToday, parseDayUTC } from '../common/day-range';
import { dueAtOf, followUpProblem } from '../seller-follow-up/seller-follow-up.rules';

/**
 * The follow-up of an online customer (owner, 2026-12-09, 53.jpg, Online Pipeline):
 *
 *   - online customers are followed up 3 days in a row, with photos or videos sent, an appointment set
 *     and the investment benefits explained;
 *   - customers in Pattaya or Bangkok need an appointment;
 *   - the customer's location and nationality are required in the report, or it cannot be saved.
 *
 * The plan starts on the Bangkok day an online-pipeline deal gets its seller (day 1), and runs that day
 * and the next two. A day is done when a follow-up report (a General Note of the customer) is written
 * on it. The three ticks are saved with the report. Pure: no Prisma, no Nest.
 *
 * Where it is kept, without a new column: the start is a row of the deal's own History
 * (`audit_logs`, metadata.action = PLAN_ACTION), the same table that already says when a lead got its
 * seller (online-sale/lead-journey.ts); the ticks are `data.followUpReport` of the note.
 */

export const PLAN_DAYS = 3;
/** metadata.action of the History row that starts a plan. */
export const PLAN_ACTION = 'online_follow_up_plan';
/** metadata.action of the History row a report writes. */
export const REPORT_ACTION = 'follow_up_report';
/** The key of a General Note's data that holds the report's ticks. Only the report route writes it. */
export const REPORT_KEY = 'followUpReport';

export const CHECKLIST = [
  { key: 'photosVideos', label: 'Photos / videos sent' },
  { key: 'appointmentSet', label: 'Appointment set' },
  { key: 'benefitsExplained', label: 'Investment benefits explained' },
] as const;
export type TickKey = (typeof CHECKLIST)[number]['key'];
export type Ticks = Record<TickKey, boolean>;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** A Bangkok day moved by whole days. */
export function shiftDay(ymd: string, days: number): string {
  const d = parseDayUTC(ymd);
  if (!d) return ymd;
  return new Date(d.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

// ─── the plan ───────────────────────────────────────────────────────────────────────────────────

export type DayState = 'done' | 'due' | 'missed' | 'upcoming';
export interface PlanDay { day: number; date: string; state: DayState }

export const lastPlanDay = (start: string) => shiftDay(start, PLAN_DAYS - 1);

/** Is `today` one of the plan's days? */
export const inPlan = (start: string | null | undefined, today: string): boolean => !!start && today >= start && today <= lastPlanDay(start);

/** Which day of the plan today is, 1 to 3, or null outside it. */
export function dayOfPlan(start: string | null | undefined, today: string): number | null {
  if (!start || !inPlan(start, today)) return null;
  return Math.round((parseDayUTC(today)!.getTime() - parseDayUTC(start)!.getTime()) / 86_400_000) + 1;
}

/** The three days and where each stands. `reportDays`: the Bangkok days a report was written. */
export function planDays(start: string, today: string, reportDays: Iterable<string>): PlanDay[] {
  const done = new Set(reportDays);
  return Array.from({ length: PLAN_DAYS }, (_, i) => {
    const date = shiftDay(start, i);
    const state: DayState = done.has(date) ? 'done' : date < today ? 'missed' : date === today ? 'due' : 'upcoming';
    return { day: i + 1, date, state };
  });
}

/**
 * The day a report written today must set the next follow-up for, while the plan still has a day to
 * come: tomorrow, so the three days stay in a row. Null when the plan has no next day (day 3, or over).
 */
export function planNextDay(start: string | null | undefined, today: string): string | null {
  if (!start || !inPlan(start, today)) return null;
  const tomorrow = shiftDay(today, 1);
  return tomorrow <= lastPlanDay(start) ? tomorrow : null;
}

/** The start a History row holds, or null for a row that is not a plan's. */
export function planStartOf(metadata: unknown): { start: string; sellerId: string | null } | null {
  const m = obj(metadata);
  if (m.action !== PLAN_ACTION || typeof m.start !== 'string' || !parseDayUTC(m.start)) return null;
  return { start: m.start, sellerId: typeof m.sellerId === 'string' ? m.sellerId : null };
}

/**
 * When the deal's Next follow-up moves for a new plan: to day 1, unless it is already on it. Not before
 * 09:00 Bangkok, so a seller given the customer at 06:00 is not handed a task already late (and so the
 * task's date, which is kept as a calendar day, is day 1 itself).
 */
export function planFollowUpAt(current: Date | null, now: Date): Date | null {
  const today = bangkokToday(now);
  if (current && bangkokToday(current) === today) return null;
  const nine = dueAtOf(today, '09:00');
  const nextMinute = new Date(Math.ceil(now.getTime() / 60_000) * 60_000);
  return nextMinute > nine ? nextMinute : nine;
}

// ─── the ticks ──────────────────────────────────────────────────────────────────────────────────

export const NO_TICKS: Ticks = { photosVideos: false, appointmentSet: false, benefitsExplained: false };

/** The ticks a form or a stored report says, as booleans: only `true` is a tick. */
export function ticksOf(raw: unknown): Ticks {
  const r = obj(raw);
  return { photosVideos: r.photosVideos === true, appointmentSet: r.appointmentSet === true, benefitsExplained: r.benefitsExplained === true };
}

/** What the plan has done so far: a tick on any of its reports counts. */
export function ticksSoFar(reports: unknown[]): Ticks {
  const out = { ...NO_TICKS };
  for (const r of reports) {
    const t = ticksOf(r);
    for (const k of Object.keys(out) as TickKey[]) out[k] = out[k] || t[k];
  }
  return out;
}

/** The report a General Note holds for this deal, or null (an ordinary note, or another deal's). */
export function reportOf(data: unknown, dealId: string): Record<string, unknown> | null {
  const r = obj(obj(data)[REPORT_KEY]);
  return r.dealId === dealId ? r : null;
}

/** A note from a client never carries a report: only the report route writes one. */
export function withoutReport<T>(data: T): T {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !(REPORT_KEY in (data as object))) return data;
  const { [REPORT_KEY]: _dropped, ...rest } = data as Record<string, unknown>;
  return rest as T;
}

/** Editing a note's words keeps the report it was saved with. */
export function keepReport(next: unknown, stored: unknown): unknown {
  const kept = obj(stored)[REPORT_KEY];
  const clean = withoutReport(next);
  if (kept === undefined || !clean || typeof clean !== 'object' || Array.isArray(clean)) return clean;
  return { ...(clean as Record<string, unknown>), [REPORT_KEY]: kept };
}

// ─── where the customer is, and who they are ────────────────────────────────────────────────────

/** Typed to get past a form, not an answer. */
const BLANKISH = /^(?:-+|\.+|\?+|n\/?a|none|null|undefined|unknown|nil|tbd|no)$/i;

/** The text, or null when nothing real was written. */
export function answered(v: unknown): string | null {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return t && !BLANKISH.test(t) ? t.slice(0, 200) : null;
}

/**
 * Where the customer is, from what is already recorded: the newest Address record of the customer,
 * then the city and country from Zoho (zoho-import.rules.ts `placeShown`). Null when neither says.
 */
export function locationOf(addressesNewestFirst: { data: unknown }[], zoho: { city?: string | null; country?: string | null } | null): string | null {
  for (const a of addressesNewestFirst) {
    const d = obj(a.data);
    const parts = [d.locationName, d.address, d.subdistrict, d.district, d.province].map(answered).filter((x): x is string => !!x);
    if (parts.length) return [...new Set(parts)].join(', ');
  }
  const z = [answered(zoho?.city), answered(zoho?.country)].filter((x): x is string => !!x);
  return z.length ? z.join(', ') : null;
}

/**
 * Pattaya or Bangkok, as staff type it: in English, the short forms, and in Thai. A match is data
 * the customer gave, never words the system shows.
 */
const PATTAYA_OR_BANGKOK = /pattaya|bangkok|\bbkk\b|krung\s*thep|พัทยา|กรุงเทพ|กทม/i;

/** Customers in Pattaya or Bangkok need an appointment (53.jpg). */
export const needsAppointmentAt = (location: string | null | undefined): boolean => PATTAYA_OR_BANGKOK.test(location ?? '');

// ─── the report ─────────────────────────────────────────────────────────────────────────────────

export interface ReportAsk {
  note: string;
  next: { date: string; time: string };
  ticks: Ticks;
  /** Recorded on the customer, or typed on the report where nothing was recorded. */
  location: string | null;
  nationality: string | null;
  noAppointmentReason: string | null;
}

export interface ReportFacts {
  /** The plan's day 1, or null: a deal that predates the rule, or no seller yet. */
  planStart: string | null;
  /** An open appointment of the customer (pending or confirmed) from today on. */
  hasUpcomingAppointment: boolean;
}

/** The body of POST /deal-follow-up/:dealId/report, read without trusting it. */
export function reportAskOf(body: unknown): ReportAsk {
  const b = obj(body);
  const next = obj(b.nextFollowUp);
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return {
    note: text(b.note).slice(0, 4000),
    next: { date: text(next.date).slice(0, 10), time: text(next.time) },
    ticks: ticksOf(b.ticks),
    location: answered(b.location),
    nationality: answered(b.nationality),
    noAppointmentReason: answered(b.noAppointmentReason),
  };
}

/** Everything that stops the report, in words the seller can act on. Empty: it can be saved. */
export function reportProblems(ask: ReportAsk, facts: ReportFacts, now: Date = new Date()): string[] {
  const out: string[] = [];
  if (!ask.note) out.push('Write what was said with the customer.');
  const missing = [...(ask.location ? [] : ['location']), ...(ask.nationality ? [] : ['nationality'])];
  if (missing.length) out.push(`Add the customer's ${missing.join(' and ')}: the report cannot be saved without them.`);

  const when = followUpProblem('office_visit', ask.next, now);
  if (when) out.push(when);
  const today = bangkokToday(now);
  const must = planNextDay(facts.planStart, today);
  if (!when && must && ask.next.date !== must) {
    out.push(`Day ${(dayOfPlan(facts.planStart, today) ?? 0) + 1} of the 3-day follow-up is tomorrow (${must}): set the next follow-up for that day.`);
  }

  if (ask.ticks.appointmentSet && !facts.hasUpcomingAppointment) {
    out.push('"Appointment set" is ticked, but the customer has no appointment booked from today on. Book it first, or untick it.');
  }
  if (needsAppointmentAt(ask.location) && !facts.hasUpcomingAppointment && !ask.noAppointmentReason) {
    out.push('The customer is in Pattaya or Bangkok and needs an appointment: book one and tick "Appointment set", or write why there is none.');
  }
  return out;
}

/** What a report stores in the note's data under REPORT_KEY. */
export function storedReport(dealId: string, ask: ReportAsk, planDay: number | null, nextAt: Date) {
  return {
    dealId,
    ...ask.ticks,
    ...(ask.noAppointmentReason ? { noAppointmentReason: ask.noAppointmentReason } : {}),
    ...(planDay ? { planDay } : {}),
    nextFollowUpAt: nextAt.toISOString(),
  };
}

/** "Day 2 of 3 · photos / videos sent, investment benefits explained", for the deal's History. */
export function reportLine(ticks: Ticks, planDay: number | null): string {
  const done = CHECKLIST.filter((c) => ticks[c.key]).map((c) => c.label.toLowerCase());
  return [planDay ? `Day ${planDay} of ${PLAN_DAYS}` : null, done.length ? done.join(', ') : 'nothing ticked'].filter(Boolean).join(' · ');
}
