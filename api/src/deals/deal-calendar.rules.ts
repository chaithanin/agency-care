/**
 * The pipeline board as a month (owner, 2026-12-09, 57.jpg: "Calendar view in the Online Pipeline:
 * customer plans, follow-ups and activities"). Pure: the rows are read in deal-calendar.service.ts.
 *
 * Three kinds, each its own colour on the page:
 *   plan        the customer's appointments - the gallery appointments booked for them and the
 *               appointments on their record (the deal dialog's "Appointments") - and the Next Plan
 *               written on a visit report
 *   follow_up   the deal's Next follow-up, and the open tasks on the deal ("Related tasks") and on the
 *               customer's record ("Tasks")
 *   activity    what was done that day: the deal's history, entry for entry as its dialog tells it
 *               (deal-activity.ts), so the calendar and the dialog never count it two ways
 *
 * Every day is a Bangkok day. A date-only column (an appointment's day, a task's due date, a Next
 * Plan) is the day it holds; a moment (a follow-up, something done) is the Bangkok day it fell on.
 *
 * A customer with two deals on the board - a lost one and the new one - would show each note and call
 * twice. What belongs to the customer is shown once, under their main deal (the open one, else the one
 * the board shows first); what belongs to a deal stays on that deal.
 */
import { BUSINESS_TIME_ZONE, businessInstantRange, monthRangeUTC } from '../common/day-range';
import { shortWritten } from '../common/written-report';
import { dayAndTime, dueAtOf } from '../seller-follow-up/seller-follow-up.rules';
import { displayStatus } from '../appointment/gallery-stats.rules';
import { MEETING_MODE_LABELS, type MeetingMode } from '../appointment/gallery.rules';
import { isTaskOverdue } from '../task/task-overdue.rules';
import { cardFollowUp, planOpen } from './card-follow-up.rules';
import { type ActivityEntry, type ActivityType, foldBareEdits, plainKey } from './deal-activity.rules';

export const CALENDAR_KINDS = ['plan', 'follow_up', 'activity'] as const;
export type CalendarKind = (typeof CALENDAR_KINDS)[number];

/** How much one month reads, and answers with. Past either, the answer says so (`cut`). */
export const CALENDAR_CAP = {
  /** Rows of each source in a month: appointments, tasks, visits, notes, calls, changes. */
  perSource: 5000,
  /** Items in the answer: every plan and follow-up first, then what was done from the 1st on. */
  items: 4000,
} as const;

export interface CalendarItem {
  /** Unique in the month. */
  id: string;
  kind: CalendarKind;
  /** What it is, in a word or two: 'Appointment', 'Next plan', 'Follow-up', 'Task', 'Report'. */
  label: string;
  title: string;
  /** YYYY-MM-DD, Bangkok. */
  day: string;
  /** HH:mm, Bangkok; null for a day without a time. */
  time: string | null;
  /** The moment, for ordering; null for a day without a time. */
  at: Date | null;
  /** The deal its press opens. */
  dealId: string;
  customerName: string;
  /** Whose it is: the seller of an appointment or a follow-up, the person a task is for, who did it. */
  who: { userId: string | null; name: string } | null;
  overdue: boolean;
  status: string | null;
}

/** A deal of the board, as the calendar reads it. */
export interface CalendarDeal {
  id: string;
  leadId: string | null;
  customerName: string | null;
  dealName?: string | null;
  bookingNo?: string | null;
  saleId: string | null;
  nextFollowUpAt: Date | null;
  /** Won, lost or sold: owes nobody a follow-up. */
  closed: boolean;
}

export type Who = CalendarItem['who'];

// ── The month ───────────────────────────────────────────────────────────────

export interface CalendarMonth {
  month: string;
  /** UTC-midnight keys, for date-only columns. */
  days: { gte: Date; lt: Date };
  /** The instants the month spans in Bangkok, for timestamps. */
  instants: { gte: Date; lt: Date };
}

/** A month asked for as YYYY-MM, or null: a year this business cannot have, or not a month. */
export function calendarMonth(raw: unknown): CalendarMonth | null {
  const month = typeof raw === 'string' ? raw.trim() : '';
  if (!/^20\d\d-\d\d$/.test(month)) return null;
  const m = monthRangeUTC(month);
  if (!m) return null;
  const days = { gte: m.start, lt: m.endExclusive };
  return { month, days, instants: businessInstantRange(days) };
}

/** The Bangkok day a moment fell on. */
export const bangkokDay = (at: Date) => at.toLocaleDateString('sv-SE', { timeZone: BUSINESS_TIME_ZONE });
/** The day a date-only column holds, which no time zone moves. */
export const dateOnlyDay = (d: Date) => d.toISOString().slice(0, 10);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

// ── Whose deal ──────────────────────────────────────────────────────────────

/** Each customer's main deal on the board: the first open one in the board's order, else the first. */
export function mainDeals(deals: { id: string; leadId: string | null; closed: boolean }[]): Map<string, string> {
  const open = new Map<string, string>();
  const first = new Map<string, string>();
  for (const d of deals) {
    if (!d.leadId) continue;
    if (!first.has(d.leadId)) first.set(d.leadId, d.id);
    if (!d.closed && !open.has(d.leadId)) open.set(d.leadId, d.id);
  }
  return new Map([...first].map(([lead, id]) => [lead, open.get(lead) ?? id]));
}

/**
 * The deal a row is shown under: the deal it was written on when that deal is on the board, else its
 * customer's main deal; null when neither is on the board.
 */
export function ownerDeal(
  row: { bookingId?: string | null; leadId?: string | null },
  onBoard: ReadonlySet<string>,
  main: ReadonlyMap<string, string>,
): string | null {
  if (row.bookingId && onBoard.has(row.bookingId)) return row.bookingId;
  return row.leadId ? main.get(row.leadId) ?? null : null;
}

/** Rows grouped under the deal each belongs to; a row that belongs to none is left out. */
export function groupByDeal<T>(rows: readonly T[], ownerOf: (row: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const id = ownerOf(r);
    if (!id) continue;
    const list = out.get(id);
    if (list) list.push(r);
    else out.set(id, [r]);
  }
  return out;
}

const customerOf = (d: CalendarDeal) => d.customerName?.trim() || d.dealName?.trim() || d.bookingNo || 'No name';
const base = (d: CalendarDeal) => ({ dealId: d.id, customerName: customerOf(d) });

// ── Plans ───────────────────────────────────────────────────────────────────

const APPOINTMENT_STATUS: Record<string, string> = { upcoming: 'Upcoming', late: 'Late', postponed: 'Postponed', arrived: 'Arrived', no_show: 'No-show', cancelled: 'Cancelled' };

/** A gallery appointment booked for the customer. "Late": its time has passed and nobody marked the arrival. */
export function appointmentItem(
  a: { id: string; apptDate: Date; startTime: Date; status: string; postponeCount: number; meetingMode: string | null; projectName?: string | null },
  d: CalendarDeal, who: Who, now: Date,
): CalendarItem {
  const shown = displayStatus(a, now);
  const mode = MEETING_MODE_LABELS[a.meetingMode as MeetingMode] ?? 'Appointment';
  return {
    id: `appt-${a.id}`, kind: 'plan', label: 'Appointment',
    title: a.projectName?.trim() ? `${mode}: ${a.projectName.trim()}` : mode,
    day: dateOnlyDay(a.apptDate), time: dayAndTime(a.startTime).time, at: a.startTime,
    ...base(d), who, overdue: shown === 'late', status: APPOINTMENT_STATUS[shown] ?? null,
  };
}

const PLAN_STATUS: Record<string, string> = { planned: 'Planned', in_progress: 'In progress', done: 'Done', cancelled: 'Cancelled' };

/**
 * The Next Plan written on a visit report. Late as on the card (card-follow-up.rules.ts): while it is
 * open, past its time, and on the deal's latest visit - a later visit is the follow-through of the plan
 * before it - and never on a deal that is closed.
 */
export function visitPlanItem(
  v: { id: string; nextVisitDate: Date; nextVisitTime: string | null; nextPlanStatus: string | null; nextAction: string | null },
  d: CalendarDeal, who: Who, latest: boolean, now: Date,
): CalendarItem {
  const time = HHMM.test(v.nextVisitTime ?? '') ? v.nextVisitTime! : null;
  // a plan with a day and no time is owed by the end of that day, not from its first minute
  const due = dueAtOf(v.nextVisitDate, time ?? '23:59');
  return {
    id: `plan-${v.id}`, kind: 'plan', label: 'Next plan',
    title: shortWritten(v.nextAction?.trim() || null, 120) ?? 'Next plan of a visit',
    day: dateOnlyDay(v.nextVisitDate), time, at: time ? due : null,
    ...base(d), who,
    overdue: latest && !d.closed && planOpen(v.nextPlanStatus) && due.getTime() < now.getTime(),
    status: PLAN_STATUS[v.nextPlanStatus ?? ''] ?? 'Planned',
  };
}

/** Is this the latest visit of the deal - on the deal itself when it has any, else on its customer - as the card reads it? */
export function isLatestVisit(v: { visitAt: Date }, d: CalendarDeal, lastOnDeal: ReadonlyMap<string, Date>, lastOnLead: ReadonlyMap<string, Date>): boolean {
  const last = lastOnDeal.get(d.id) ?? (d.leadId ? lastOnLead.get(d.leadId) : undefined);
  return !!last && v.visitAt.getTime() >= last.getTime();
}

/** The words a customer record was written with, as the deal dialog reads them. */
const recordTitle = (data: unknown, fallback: string) => {
  const x = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const t = [x.title, x.subject, x.name, x.note, x.detail, x.message].find((v) => typeof v === 'string' && v.trim()) as string | undefined;
  return shortWritten(t?.trim() ?? null, 120) ?? fallback;
};

/** An appointment on the customer's record ("Appointments" in the deal dialog). Its day only: it keeps no time. */
export function customerEventItem(r: { id: string; dueDate: Date; data: unknown; status: string | null }, d: CalendarDeal, who: Who): CalendarItem {
  return {
    id: `event-${r.id}`, kind: 'plan', label: 'Appointment', title: recordTitle(r.data, 'Appointment'),
    day: bangkokDay(r.dueDate), time: null, at: null, ...base(d), who, overdue: false, status: r.status ? plainKey(r.status) : null,
  };
}

// ── Follow-ups ──────────────────────────────────────────────────────────────

/** The deal's own Next follow-up, late from the moment it was set for, as on its card. */
export function dealFollowUpItem(d: CalendarDeal, who: Who, now: Date): CalendarItem | null {
  const at = d.nextFollowUpAt;
  if (!at || Number.isNaN(at.getTime())) return null;
  const late = cardFollowUp([{ at, source: 'deal' }], now, d.closed);
  const { date, time } = dayAndTime(at);
  return {
    id: `follow-${d.id}`, kind: 'follow_up', label: 'Follow-up', title: 'Next follow-up',
    day: date, time, at, ...base(d), who, overdue: !!late?.overdue, status: late?.overdue ? 'Overdue' : null,
  };
}

/**
 * The deal's follow-up task (`syncFollowUpTask`: one open `auto` task, kept on the Next follow-up's day)
 * IS its Next follow-up. Shown once, as the follow-up: the nightly roll-over moves the task to today,
 * while the follow-up keeps the day it was owed.
 */
export const mirrorsFollowUp = (t: { type: string }, d: Pick<CalendarDeal, 'nextFollowUpAt'>) => t.type === 'auto' && !!d.nextFollowUpAt;

/** An open task on the deal ("Related tasks"). Late by the task rule everyone else uses (task-overdue.rules.ts). */
export function dealTaskItem(
  t: { id: string; title: string; dueDate: Date; dueTime: string | null; status: string; carryCount: number | null },
  d: CalendarDeal, who: Who, today: string,
): CalendarItem {
  const time = HHMM.test(t.dueTime ?? '') ? t.dueTime! : null;
  const overdue = isTaskOverdue(t, today);
  return {
    id: `task-${t.id}`, kind: 'follow_up', label: 'Task', title: shortWritten(t.title.trim(), 120) || 'Task',
    day: dateOnlyDay(t.dueDate), time, at: time ? dueAtOf(t.dueDate, time) : null,
    ...base(d), who, overdue, status: overdue ? 'Overdue' : plainKey(t.status),
  };
}

const CLOSED_RECORD = new Set(['done', 'cancelled']);
/** A task on the customer's record is open until it is done or cancelled; one with no status is open. */
export const customerTaskOpen = (status: string | null | undefined) => !CLOSED_RECORD.has(String(status ?? '').toLowerCase());

/** An open task on the customer's record ("Tasks" under the customer in the deal dialog). Late after its day. */
export function customerTaskItem(r: { id: string; dueDate: Date; data: unknown; status: string | null }, d: CalendarDeal, who: Who, today: string): CalendarItem {
  const day = bangkokDay(r.dueDate);
  const overdue = day < today;
  return {
    id: `ctask-${r.id}`, kind: 'follow_up', label: 'Customer task', title: recordTitle(r.data, 'Task'),
    day, time: null, at: null, ...base(d), who, overdue, status: overdue ? 'Overdue' : r.status ? plainKey(r.status) : null,
  };
}

// ── Activities ──────────────────────────────────────────────────────────────

const ACTIVITY_LABEL: Record<ActivityType, string> = { report: 'Report', stage: 'Stage', change: 'Change', record: 'Record', edits: 'Edit' };

/**
 * What was done on a deal in the month: its history entries that fall in it, a Bangkok day at a time.
 * The edits that do not say what they changed are folded as the dialog folds them, within each day.
 */
export function activityItems(d: CalendarDeal, entries: readonly ActivityEntry[], within: { gte: Date; lt: Date }): CalendarItem[] {
  const byDay = new Map<string, ActivityEntry[]>();
  for (const e of entries) {
    const t = e.at.getTime();
    if (t < within.gte.getTime() || t >= within.lt.getTime()) continue;
    const day = bangkokDay(e.at);
    byDay.set(day, [...(byDay.get(day) ?? []), e]);
  }
  return [...byDay].flatMap(([day, list]) => foldBareEdits(list).map((e): CalendarItem => ({
    id: `${d.id}:${e.id}`, kind: 'activity', label: ACTIVITY_LABEL[e.type] ?? 'Activity', title: e.title,
    day, time: dayAndTime(e.at).time, at: e.at, ...base(d),
    who: e.byName ? { userId: e.byId, name: e.byName } : null, overdue: false, status: null,
  })));
}

// ── The month, in order ─────────────────────────────────────────────────────

const KIND_ORDER: Record<CalendarKind, number> = { plan: 0, follow_up: 1, activity: 2 };

/** By day; within a day plans, then follow-ups, then what was done; by time, those without one first. */
export function byDayAndKind(a: CalendarItem, b: CalendarItem): number {
  return a.day.localeCompare(b.day)
    || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
    || (a.at ? a.at.getTime() : -Infinity) - (b.at ? b.at.getTime() : -Infinity)
    || a.customerName.localeCompare(b.customerName)
    || a.id.localeCompare(b.id);
}

/**
 * At most `cap` items. Plans and follow-ups - what is still owed - are kept first; what was done is
 * kept from the start of the month on, so a cut month is whole up to a day rather than thin all over.
 */
export function capItems(items: readonly CalendarItem[], cap: number): { items: CalendarItem[]; cut: boolean } {
  if (items.length <= cap) return { items: [...items].sort(byDayAndKind), cut: false };
  const owed = items.filter((i) => i.kind !== 'activity').sort(byDayAndKind);
  const done = items.filter((i) => i.kind === 'activity').sort(byDayAndKind);
  const kept = [...owed.slice(0, cap), ...done.slice(0, Math.max(0, cap - owed.length))];
  return { items: kept.sort(byDayAndKind), cut: true };
}

/** How many of each kind, for the filter chips. */
export function countByKind(items: readonly Pick<CalendarItem, 'kind'>[]): Record<CalendarKind, number> {
  const out: Record<CalendarKind, number> = { plan: 0, follow_up: 0, activity: 0 };
  for (const i of items) out[i.kind] += 1;
  return out;
}
