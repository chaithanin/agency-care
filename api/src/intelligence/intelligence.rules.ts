/**
 * The Management Dashboard's decisions (owner, 2026-12-24: "All figures must be calculated from actual
 * system records ... Use consistent date ranges, status definitions and financial calculations across
 * all graphs"). Pure: the service reads, this file decides. Every rule here either reuses the one the
 * rest of the system already has, or says in words why it is new.
 *
 *   the work         the work ledger (work-ledger.rules.ts): each call, message and visit once
 *   a unit sold      a room Mango sold, or a won deal Mango does not have (intelligence.sold.ts);
 *                    a won deal dated by agency-master.rules `saleDateOf`
 *   a hold           deals/holding-bucket.rules.ts, what is on the board now
 *   a customer       a customer lead, counted once by the duplicate rule of the register form
 *   a task's state   task/task-overdue.rules.ts, the one overdue rule
 *
 * The contract (intelligence.contract.ts) holds the shapes and the word lists; this file the rules.
 */
import { BadRequestException } from '@nestjs/common';
import { buildMatchKey } from '../customer-lead/customer-lead.service';
import { isTaskOpen, isTaskOverdue, taskDaysOverdue } from '../task/task-overdue.rules';
import { WORK_KINDS, matchesWords, type WorkKind } from '../work-ledger/work-ledger.rules';
import {
  AGENCY_CLASSES, CHANNELS, CLASS_MEASURE, CUSTOMER_STATUSES, JOURNEY_STEPS, RESERVATION_STATUSES, SALE_STATUSES, TASK_STATES,
  type AgencyClass, type Channel, type CustomerStatus, type IntelFilters, type JourneyStep, type ReservationStatus,
  type SaleStatus, type TaskState,
} from './intelligence.contract';
import { normalizeSellerName } from '../deals/seller-link.rules';

// ─── the dates ──────────────────────────────────────────────────────────────────────────────────

/** The longest period one request may cover; a longer one is a 400 that says so. */
export const MAX_RANGE_DAYS = 400;

const DAY_MS = 86_400_000;
const utc = (day: string) => Date.parse(`${day.slice(0, 10)}T00:00:00.000Z`);

/** Whole days from `a` to `b` (yyyy-mm-dd), negative when `b` is earlier. */
export function daysBetween(a: string, b: string): number {
  return Math.round((utc(b) - utc(a)) / DAY_MS);
}

export function addDays(day: string, n: number): string {
  return new Date(utc(day) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Both days counted: 1 Dec to 1 Dec is one day. */
export function rangeDays(from: string, to: string): number {
  return daysBetween(from, to) + 1;
}

export function assertRangeLength(from: string, to: string): void {
  if (rangeDays(from, to) > MAX_RANGE_DAYS) {
    throw new BadRequestException(`The dates cover ${rangeDays(from, to)} days; choose ${MAX_RANGE_DAYS} days or fewer.`);
  }
}

/** The Monday of `today`'s week (Bangkok weeks start on Monday, as the date presets do). */
export function weekStartOf(today: string): string {
  const dow = new Date(utc(today)).getUTCDay(); // 0 = Sunday
  return addDays(today, -((dow + 6) % 7));
}

export const monthStartOf = (today: string) => `${today.slice(0, 7)}-01`;

/** The months a period touches, yyyy-mm, oldest first. */
export function monthsOf(from: string, to: string): string[] {
  const out: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const endY = Number(to.slice(0, 4));
  const endM = Number(to.slice(5, 7));
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthLabel = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1] ?? ym.slice(5, 7)} ${ym.slice(0, 4)}`;

// ─── the filters ────────────────────────────────────────────────────────────────────────────────

export interface ParsedFilters {
  from?: string;
  to?: string;
  agencyIds: string[];
  sellerIds: string[];
  teamIds: string[];
  projects: string[];
  buildings: string[];
  units: string[];
  customers: string[];
  activities: WorkKind[];
  channels: Channel[];
  customerStatuses: CustomerStatus[];
  reservationStatuses: ReservationStatus[];
  saleStatuses: SaleStatus[];
  q: string;
}

const listOf = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [v]).flatMap((x) => (typeof x === 'string' ? x.split(',') : [])).map((s) => s.trim()).filter(Boolean);

function oneOf<T extends string>(raw: unknown, allowed: readonly T[], what: string): T[] {
  const values = listOf(raw);
  const bad = values.filter((v) => !(allowed as readonly string[]).includes(v));
  if (bad.length) throw new BadRequestException(`${bad.join(', ')} ${bad.length > 1 ? 'are' : 'is'} not ${what}. Use: ${allowed.join(', ')}.`);
  return [...new Set(values)] as T[];
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/**
 * The query string as filters. Several values of one filter are comma-separated and widen it (OR);
 * different filters narrow together (AND). A value that is not one of a word list is a 400 naming
 * it - never a filter quietly dropped, which would answer a wider question than was asked.
 */
export function parseFilters(raw: Partial<Record<keyof IntelFilters, unknown>> | null | undefined): ParsedFilters {
  const r = raw ?? {};
  return {
    from: text(r.from),
    to: text(r.to),
    agencyIds: [...new Set(listOf(r.agencyId))],
    sellerIds: [...new Set(listOf(r.sellerId))],
    teamIds: [...new Set(listOf(r.teamId))],
    projects: [...new Set(listOf(r.project).map(lower))],
    buildings: [...new Set(listOf(r.building).map(lower))],
    units: [...new Set(listOf(r.unit).map(lower))],
    customers: [...new Set(listOf(r.customer).map(lower))],
    activities: oneOf(r.activity, WORK_KINDS, 'a kind of work'),
    channels: oneOf(r.channel, CHANNELS, 'a communication type'),
    customerStatuses: oneOf(r.customerStatus, CUSTOMER_STATUSES, 'a customer status'),
    reservationStatuses: oneOf(r.reservationStatus, RESERVATION_STATUSES, 'a holding status'),
    saleStatuses: oneOf(r.saleStatus, SALE_STATUSES, 'a sales status'),
    q: typeof r.q === 'string' ? r.q.trim() : '',
  };
}

/** What a filter is matched against. Every record type lists the ones its records carry. */
export type Dim =
  | 'agency' | 'seller' | 'team' | 'project' | 'building' | 'unit' | 'customer'
  | 'activity' | 'channel' | 'customerStatus' | 'reservationStatus' | 'saleStatus' | 'q';

export type FactType = 'comm' | 'visit' | 'visitedUs' | 'followUp' | 'customer' | 'hold' | 'sale' | 'mango' | 'task';

/**
 * Which filters can narrow which records: a filter whose field a record does not have leaves that
 * record as it is (a call names no project, so Project does not hide calls). `filterNotes` says so.
 */
export const DIMS_OF: Record<FactType, readonly Dim[]> = {
  comm: ['agency', 'seller', 'team', 'customer', 'activity', 'channel', 'q'],
  visit: ['agency', 'seller', 'team', 'customer', 'activity', 'q'],
  visitedUs: ['agency', 'seller', 'team', 'project', 'unit', 'customer', 'activity', 'q'],
  followUp: ['agency', 'seller', 'team', 'customer', 'activity', 'channel', 'q'],
  customer: ['agency', 'seller', 'team', 'project', 'customer', 'customerStatus', 'saleStatus', 'q'],
  hold: ['agency', 'seller', 'team', 'project', 'building', 'unit', 'customer', 'reservationStatus', 'saleStatus', 'q'],
  sale: ['agency', 'seller', 'team', 'project', 'building', 'unit', 'customer', 'saleStatus', 'q'],
  mango: ['agency', 'seller', 'team', 'project', 'building', 'unit', 'customer', 'saleStatus', 'q'],
  task: ['agency', 'seller', 'team', 'project', 'unit', 'customer', 'q'],
};

/** What every record carries for the filters. */
export interface Fact {
  agencyId: string | null;
  /** Employee ids of the people responsible. */
  people: string[];
  teams: string[];
  projects: string[];
  building: string | null;
  unit: string | null;
  customer: string | null;
  phone: string | null;
  kinds: string[];
  channel: Channel | null;
  customerStatus: CustomerStatus | null;
  reservationStatuses: ReservationStatus[];
  saleStatuses: SaleStatus[];
  /** Everything on the row, for the keyword. */
  texts: (string | null | undefined)[];
  /**
   * A room Mango sold that is credited to nobody: its seller name matches no account, or matches an
   * account with no staff profile, or Mango names no seller. Only set while `people` is empty. It
   * gives the sale its own "By salesperson" bar under Mango's name, so the bars add up to the units
   * sold (owner, 2026-12-29: Jason's and the Online team's sales were in the total but in no bar).
   */
  unlinkedSeller?: UnlinkedSeller | null;
}

export interface UnlinkedSeller {
  /** `unlinked:` and the normalized name: the bar's key, and what the Salesperson filter matches. */
  key: string;
  label: string;
}

/** The start of a salesperson key that is a name, not a person - never an employee id (those are uuids). */
export const UNLINKED_SELLER_PREFIX = 'unlinked:';

/**
 * The bar of a sale nobody is credited with. The key is the normalized name, the same as the Seller
 * mapping page's, so every spelling of one Mango name is one bar.
 */
export function unlinkedSellerOf(name: string | null | undefined, why: 'not_linked' | 'no_profile' | 'no_seller'): UnlinkedSeller {
  const shown = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (why === 'no_seller' || !shown) return { key: `${UNLINKED_SELLER_PREFIX}-`, label: 'No seller in Mango' };
  const key = `${UNLINKED_SELLER_PREFIX}${normalizeSellerName(shown) || shown.toLowerCase()}`;
  return { key, label: `${shown} · ${why === 'no_profile' ? 'no staff profile' : 'not linked'}` };
}

export const NO_FACT: Fact = {
  agencyId: null, people: [], teams: [], projects: [], building: null, unit: null, customer: null, phone: null, kinds: [],
  channel: null, customerStatus: null, reservationStatuses: [], saleStatuses: [], texts: [],
};

function lower(s: string): string {
  return s.trim().toLowerCase();
}
const digits = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '');

/** A customer named by part of the name, or by three or more digits of the phone. */
export function customerMatches(wanted: string, name: string | null | undefined, phone: string | null | undefined): boolean {
  if (name && name.toLowerCase().includes(wanted)) return true;
  const d = digits(wanted);
  return d.length >= 3 && d === wanted.replace(/[\s\-+()]/g, '') && digits(phone).includes(d);
}

/** Does this record stand under the filters that can narrow it? */
export function passes(f: Fact, p: ParsedFilters, dims: readonly Dim[]): boolean {
  const on = (d: Dim) => dims.includes(d);
  if (on('agency') && p.agencyIds.length && !(f.agencyId && p.agencyIds.includes(f.agencyId))) return false;
  if (on('seller') && p.sellerIds.length && !f.people.some((x) => p.sellerIds.includes(x))
    && !(f.unlinkedSeller && !f.people.length && p.sellerIds.includes(f.unlinkedSeller.key))) return false;
  if (on('team') && p.teamIds.length && !f.teams.some((x) => p.teamIds.includes(x))) return false;
  if (on('project') && p.projects.length && !f.projects.some((x) => p.projects.includes(lower(x)))) return false;
  if (on('building') && p.buildings.length && !(f.building && p.buildings.includes(lower(f.building)))) return false;
  if (on('unit') && p.units.length && !(f.unit && p.units.some((u) => f.unit!.toLowerCase().includes(u)))) return false;
  if (on('customer') && p.customers.length && !p.customers.some((c) => customerMatches(c, f.customer, f.phone))) return false;
  if (on('activity') && p.activities.length && !f.kinds.some((k) => (p.activities as string[]).includes(k))) return false;
  if (on('channel') && p.channels.length && !(f.channel && p.channels.includes(f.channel))) return false;
  if (on('customerStatus') && p.customerStatuses.length && !(f.customerStatus && p.customerStatuses.includes(f.customerStatus))) return false;
  if (on('reservationStatus') && p.reservationStatuses.length && !f.reservationStatuses.some((s) => p.reservationStatuses.includes(s))) return false;
  if (on('saleStatus') && p.saleStatuses.length && !f.saleStatuses.some((s) => p.saleStatuses.includes(s))) return false;
  if (on('q') && p.q && !matchesWords(p.q, f.texts)) return false;
  return true;
}

/** One sentence per filter in use, saying which figures it narrows. */
export const FILTER_NOTE: Record<Exclude<keyof IntelFilters, 'from' | 'to'>, string> = {
  agencyId: 'Agency narrows every figure that names an agency; a unit Mango sold names one when our records find it ("Agency from" on each row).',
  sellerId: 'Salesperson narrows every figure by the person on the record: the seller on an activity, the seller or closer of a customer or deal, the assignee of a task.',
  teamId: 'Team narrows every figure by the team of the person on the record.',
  project: 'Project narrows customers, enquiries, visits to us, holdings, reservations, sales, Mango sales and tasks; calls, messages, our visits and their follow-ups name no project and are not narrowed.',
  building: 'Building narrows holdings, reservations, sales and Mango sales only.',
  unit: 'Unit narrows visits to us (the unit shown), holdings, reservations, sales, Mango sales and tasks.',
  customer: 'Customer narrows every figure that names a customer, by part of the name or three or more digits of the phone.',
  activity: 'Activity narrows calls, messages, visits, visits to us and follow-ups (the kinds of work) only.',
  channel: 'Communication type narrows calls, messages and their follow-ups only.',
  customerStatus: 'Customer status narrows customers, enquiries and the journey only.',
  reservationStatus: 'Holding status narrows holdings and reservations only.',
  saleStatus: 'Sales status narrows sales and Mango sales ("Sold"), holdings and reservations ("Holding or reserved"), and customers by the deals they have.',
  q: 'The keyword narrows every list: every word must be somewhere on the record.',
};

export function filterNotes(p: ParsedFilters): string[] {
  const used: [keyof typeof FILTER_NOTE, boolean][] = [
    ['agencyId', p.agencyIds.length > 0], ['sellerId', p.sellerIds.length > 0], ['teamId', p.teamIds.length > 0],
    ['project', p.projects.length > 0], ['building', p.buildings.length > 0], ['unit', p.units.length > 0],
    ['customer', p.customers.length > 0], ['activity', p.activities.length > 0], ['channel', p.channels.length > 0],
    ['customerStatus', p.customerStatuses.length > 0], ['reservationStatus', p.reservationStatuses.length > 0],
    ['saleStatus', p.saleStatuses.length > 0], ['q', !!p.q],
  ];
  return used.filter(([, on]) => on).map(([k]) => FILTER_NOTE[k]);
}

// ─── how an agency was contacted ───────────────────────────────────────────────────────────────

/** The work kinds that are a contact by phone or message (work-ledger.rules.ts). */
export const CALL_KINDS: readonly WorkKind[] = ['call_agency', 'agency_called_us'];
export const TEXT_KINDS: readonly WorkKind[] = ['text_agency', 'agency_texted_us'];
export const COMM_KINDS: readonly WorkKind[] = [...CALL_KINDS, ...TEXT_KINDS, 'call_or_text'];
export const VISIT_KINDS: readonly WorkKind[] = ['visit_agency'];
export const VISITED_US_KINDS: readonly WorkKind[] = ['agency_visits_us'];

/** Which of the dashboard's activity lists a ledger item belongs to, or none. */
export function activityTypeOf(kinds: readonly string[]): 'comm' | 'visit' | 'visitedUs' | null {
  if (kinds.some((k) => (VISITED_US_KINDS as string[]).includes(k))) return 'visitedUs';
  if (kinds.some((k) => (VISIT_KINDS as string[]).includes(k))) return 'visit';
  if (kinds.some((k) => (COMM_KINDS as string[]).includes(k))) return 'comm';
  return null;
}

/** The platform a seller picks on a Call / Text activity (visit-workflow.service.ts CALL_PLATFORMS / TEXT_PLATFORMS). */
const PLATFORM_CHANNEL: Record<string, Channel> = {
  mobile: 'phone', sms: 'sms', line: 'line', whatsapp: 'whatsapp', wechat: 'wechat', viber: 'viber', messenger: 'messenger', others: 'other', other: 'other',
};

/**
 * The channel of one contact:
 *   - the platform the seller chose on the activity (Mobile is a phone call, Others is "other");
 *   - a call in the phone log is a phone call;
 *   - an L ticked on the Agency Matrix is LINE;
 *   - nothing stated: a call is a phone call, anything else "Not stated".
 */
export function channelOf(c: { source: string; kinds: readonly string[]; platform?: string | null; markType?: string | null }): Channel {
  const chosen = PLATFORM_CHANNEL[String(c.platform ?? '').trim().toLowerCase()];
  if (chosen) return chosen;
  if (c.source === 'phone') return 'phone';
  if (c.source === 'matrix' && c.markType === 'line') return 'line';
  if (c.kinds.some((k) => (CALL_KINDS as string[]).includes(k))) return 'phone';
  return 'unknown';
}

/** The bar of a visit with no purpose reported (visits.byPurpose), and the records key `purpose:Not stated`. */
export const PURPOSE_NOT_STATED = 'Not stated';
/** The purposes of a visit, as visits.byPurpose counts them and the key `purpose:<purpose>` lists them. */
export const purposesOf = (purpose: string | null | undefined): string[] => (purpose ? purpose.split(', ') : [PURPOSE_NOT_STATED]);

export const isCall = (kinds: readonly string[]) => kinds.some((k) => (CALL_KINDS as string[]).includes(k));
export const isText = (kinds: readonly string[]) => kinds.some((k) => (TEXT_KINDS as string[]).includes(k));

// ─── a task's state ────────────────────────────────────────────────────────────────────────────

export interface TaskFields { status?: string | null; dueDate?: string | Date | null; carryCount?: number | null }

/**
 * The five states management reads. Done and cancelled first; then the one overdue rule
 * (task-overdue.rules.ts: open and past its day, or rolled over); then work in hand - in progress,
 * waiting for somebody, or sent for approval - and the rest pending.
 */
export function taskStateOf(t: TaskFields, today: string): TaskState {
  if (t.status === 'done') return 'completed';
  if (t.status === 'cancelled') return 'cancelled';
  if (isTaskOverdue(t, today)) return 'overdue';
  if (t.status === 'in_progress' || t.status === 'waiting' || t.status === 'submitted') return 'in_progress';
  return 'pending';
}

export const taskDaysLate = (t: TaskFields, today: string) => taskDaysOverdue(t, today);

/**
 * A follow-up's state: done when it was reported or called off, or its task is closed; overdue by the
 * one overdue rule on its task, or on its own due day when it has no task; open otherwise.
 */
export function followUpStateOf(
  fu: { closedAt?: Date | string | null; dueDay?: string | null },
  task: TaskFields | null | undefined,
  today: string,
): 'open' | 'done' | 'overdue' {
  if (fu.closedAt) return 'done';
  if (task && !isTaskOpen(task.status)) return 'done';
  const t: TaskFields = task ?? { status: 'pending', dueDate: fu.dueDay ?? null, carryCount: 0 };
  return isTaskOverdue(t, today) ? 'overdue' : 'open';
}

/** Tasks completed of those due: completed / (completed + pending + overdue); null when none. */
export function completionRate(c: { completed: number; pending: number; overdue: number }): number | null {
  const all = c.completed + c.pending + c.overdue;
  return all ? Math.round((c.completed / all) * 1000) / 1000 : null;
}

// ─── customers, each once ──────────────────────────────────────────────────────────────────────

export interface LeadIdentity {
  id: string;
  name?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  mobile?: string | null;
}

/**
 * Who a customer is, by the register form's duplicate rule (customer-lead.service.ts `buildMatchKey`:
 * first name + last name + the last four digits of the phone, all three). A lead with only a full
 * name is matched by that name and the four digits. A lead without a name or four digits is a
 * customer of its own: it is never joined on less.
 */
export function identityKey(l: LeadIdentity): string {
  const phone = l.phone || l.mobile || '';
  const last4 = digits(phone).length >= 4;
  const first = (l.firstName ?? '').trim();
  const name = (l.name ?? '').trim();
  if (!last4 || (!first && !name)) return `lead:${l.id}`;
  return first ? buildMatchKey(first, l.lastName, phone) : buildMatchKey(name, '', phone);
}

/** Groups of leads that are one customer, each group oldest registration first. */
export function customersOnce<T extends LeadIdentity & { registeredAt: string }>(leads: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const l of leads) {
    const k = identityKey(l);
    const g = groups.get(k);
    if (g) g.push(l);
    else groups.set(k, [l]);
  }
  return [...groups.values()].map((g) => [...g].sort((a, b) => a.registeredAt.localeCompare(b.registeredAt) || a.id.localeCompare(b.id)));
}

/** Lost or closed on the customer itself. */
export const LOST_STATUSES = ['closed', 'ended', 'lost'];

/**
 * A customer's status: bought (a lead marked customer, or a won deal on any of its leads); else lost
 * when every lead of it is closed, ended or lost; else a prospect when any lead is one; else a lead.
 */
export function customerStatusOf(leads: readonly { primaryType?: string | null; status?: string | null }[], hasWonDeal: boolean): CustomerStatus {
  if (hasWonDeal || leads.some((l) => l.primaryType === 'customer')) return 'customer';
  if (leads.length && leads.every((l) => LOST_STATUSES.includes(String(l.status ?? '')))) return 'lost';
  if (leads.some((l) => l.primaryType === 'prospect')) return 'prospect';
  return 'lead';
}

/** A deal's sales status on the board. */
export function saleStatusOf(stage: { isWon?: boolean; isLost?: boolean } | null | undefined, onHold: boolean): SaleStatus {
  if (stage?.isWon) return 'won';
  if (stage?.isLost) return 'lost';
  return onHold ? 'holding' : 'open';
}

// ─── the journey ───────────────────────────────────────────────────────────────────────────────

export interface JourneyEvidence {
  introduced: boolean;
  /** A seller or closer is on the customer. */
  assigned: boolean;
  project: boolean;
  contacted: boolean;
  showroom: boolean;
  viewing: boolean;
  followUp: boolean;
  reservation: boolean;
  holding: boolean;
  sold: boolean;
  lost: boolean;
}

/**
 * The steps a customer reached. A step counts the customers who reached it or any later one, so the
 * funnel never rises (a customer who bought had been contacted, whether or not the call was logged);
 * Lost stands apart. A customer that bought is never lost.
 */
export function journeyOf(e: JourneyEvidence): JourneyStep[] {
  const order: [JourneyStep, boolean][] = [
    ['introduced', e.introduced], ['registered', e.assigned], ['project', e.project], ['contacted', e.contacted],
    ['showroom', e.showroom], ['viewing', e.viewing], ['follow_up', e.followUp], ['reservation', e.reservation],
    ['holding', e.holding], ['sold', e.sold],
  ];
  let furthest = -1;
  order.forEach(([, hit], i) => { if (hit) furthest = i; });
  const out: JourneyStep[] = order.slice(0, furthest + 1).map(([s]) => s);
  if (e.lost && !e.sold) out.push('lost');
  return out;
}

/** The furthest step, for the row. */
export function furthestStep(steps: readonly JourneyStep[]): JourneyStep | null {
  const real = steps.filter((s) => s !== 'lost');
  return steps.includes('lost') ? 'lost' : real[real.length - 1] ?? null;
}

export const JOURNEY_BASIS =
  'The customers agencies introduced in the period, each once. A step counts the customers who reached it or any later step. '
  + 'Registered: a seller or closer of ours is on the customer. Project: a project of interest is recorded, or a deal names one. '
  + 'First communication: the customer was contacted (first or last contact recorded, or a call in the phone log). '
  + 'Showroom: an office visit or an attended appointment. Unit viewing: a viewing date on a deal, a unit shown on an office visit, '
  + 'or a project visit. Followed up: a task about the customer, a next follow-up date, or a follow-up status on the customer or a deal. '
  + 'Reservation: a deal with a booking date, reserved now, or moved to a booked stage. Holding: a deal on hold now or moved onto hold. '
  + 'Completed sale: bought. Lost: closed, ended or lost and never bought.';

export const isJourneyStep = (v: unknown): v is JourneyStep => typeof v === 'string' && (JOURNEY_STEPS as readonly string[]).includes(v);

// ─── the agency score ──────────────────────────────────────────────────────────────────────────

export const AGENCY_SCORE_WEIGHTS = { sales: 0.4, customers: 0.25, conversion: 0.15, meetings: 0.1, communications: 0.1 } as const;

export const AGENCY_SCORE_BASIS =
  'Score 0-100 over the period: completed sales (units on won deals) 40%, customers introduced 25%, conversion (customers '
  + 'introduced in the period who bought) 15%, meetings (our visits to the agency and its visits to us) 10%, calls and messages 10%. '
  + 'Each is measured against the best agency in the list, so the best on a measure gets its full weight; an agency that introduced '
  + 'nobody has no conversion. Rank: score, then sales value, then customers, then name.';

export interface ScoreInput {
  agencyId: string;
  name: string;
  sales: number;
  salesValue: number;
  customers: number;
  conversion: number | null;
  meetings: number;
  communications: number;
}

/** The score of each agency, against the best in the list. */
export function agencyScores<T extends ScoreInput>(rows: readonly T[]): Map<string, number> {
  const max = (pick: (r: T) => number) => Math.max(0, ...rows.map(pick));
  const best = {
    sales: max((r) => r.sales), customers: max((r) => r.customers), conversion: max((r) => r.conversion ?? 0),
    meetings: max((r) => r.meetings), communications: max((r) => r.communications),
  };
  const part = (v: number, top: number) => (top > 0 ? v / top : 0);
  const out = new Map<string, number>();
  for (const r of rows) {
    const w = AGENCY_SCORE_WEIGHTS;
    const s = w.sales * part(r.sales, best.sales) + w.customers * part(r.customers, best.customers)
      + w.conversion * part(r.conversion ?? 0, best.conversion) + w.meetings * part(r.meetings, best.meetings)
      + w.communications * part(r.communications, best.communications);
    out.set(r.agencyId, Math.round(s * 100));
  }
  return out;
}

/** Rank 1 is the best: score, then sales value, then customers, then name. */
export function rankOrder<T extends ScoreInput & { score: number }>(a: T, b: T): number {
  return b.score - a.score || b.salesValue - a.salesValue || b.customers - a.customers || a.name.localeCompare(b.name);
}

/** The thresholds of the agency classes, in one place, with the words the page shows. */
export const CLASS_RULES = {
  topN: 10,
  stoppedMinDays: 30,
  stoppedMaxDays: 365,
  recentCustomerDays: 90,
  newAgencyDays: 90,
  newMinCustomers: 1,
  newMinMeetings: 2,
  manyCustomers: 3,
} as const;

export const AGENCY_CLASS_BASIS: Record<AgencyClass, string> = {
  top: `The ${CLASS_RULES.topN} highest scores (above 0).`,
  most_customers: `The ${CLASS_RULES.topN} agencies that introduced the most customers in the period.`,
  highest_value: `The ${CLASS_RULES.topN} agencies with the highest sales value in the period.`,
  enquiries_no_sales: `Introduced ${CLASS_RULES.manyCustomers} or more customers in the period and sold nothing in it.`,
  stopped: `Active and assigned to a seller, and the last call, message or visit was ${CLASS_RULES.stoppedMinDays} to ${CLASS_RULES.stoppedMaxDays} days before the end of the period.`,
  no_customers_recently: `Introduced customers before, but none in the ${CLASS_RULES.recentCustomerDays} days up to the end of the period.`,
  new_potential: `Added in the ${CLASS_RULES.newAgencyDays} days up to the end of the period, with at least ${CLASS_RULES.newMinCustomers} customer or ${CLASS_RULES.newMinMeetings} meetings in the period.`,
};

export interface ClassInput extends ScoreInput {
  score: number;
  active: boolean;
  assigned: boolean;
  /** Last call, message or visit, any time up to the end of the period. */
  lastContact: string | null;
  /** Last customer registered to it, any time up to the end of the period. */
  lastCustomer: string | null;
  /** When it was added. */
  createdAt: string | null;
}

/** The classes of every agency in the list. */
export function agencyClasses<T extends ClassInput>(rows: readonly T[], periodEnd: string): Map<string, AgencyClass[]> {
  const out = new Map<string, AgencyClass[]>(rows.map((r) => [r.agencyId, []]));
  const top = (pick: (r: T) => number, cls: AgencyClass) => {
    [...rows].filter((r) => pick(r) > 0).sort((a, b) => pick(b) - pick(a) || rankOrder(a, b)).slice(0, CLASS_RULES.topN)
      .forEach((r) => out.get(r.agencyId)!.push(cls));
  };
  // picked by the same figure their lists are ordered by (CLASS_MEASURE, classList)
  for (const cls of ['top', 'most_customers', 'highest_value'] as const) {
    const f = CLASS_MEASURE[cls]!;
    top((r) => r[f], cls);
  }
  for (const r of rows) {
    const mine = out.get(r.agencyId)!;
    if (r.customers >= CLASS_RULES.manyCustomers && r.sales === 0) mine.push('enquiries_no_sales');
    if (r.active && r.assigned && r.lastContact) {
      const gap = daysBetween(r.lastContact, periodEnd);
      if (gap >= CLASS_RULES.stoppedMinDays && gap <= CLASS_RULES.stoppedMaxDays) mine.push('stopped');
    }
    if (r.lastCustomer && daysBetween(r.lastCustomer, periodEnd) > CLASS_RULES.recentCustomerDays) mine.push('no_customers_recently');
    if (r.createdAt) {
      const age = daysBetween(r.createdAt, periodEnd);
      if (age >= 0 && age <= CLASS_RULES.newAgencyDays && (r.customers >= CLASS_RULES.newMinCustomers || r.meetings >= CLASS_RULES.newMinMeetings)) {
        mine.push('new_potential');
      }
    }
    mine.sort((a, b) => AGENCY_CLASSES.indexOf(a) - AGENCY_CLASSES.indexOf(b));
  }
  return out;
}

/** An assigned, active agency with no call, message or visit in the 30 days up to the end of the period (never, too). */
export function noRecentContact(r: Pick<ClassInput, 'active' | 'assigned' | 'lastContact'>, periodEnd: string): boolean {
  return r.active && r.assigned && (!r.lastContact || daysBetween(r.lastContact, periodEnd) >= CLASS_RULES.stoppedMinDays);
}

export const isAgencyClass = (v: unknown): v is AgencyClass => typeof v === 'string' && (AGENCY_CLASSES as readonly string[]).includes(v);
export const isTaskState = (v: unknown): v is TaskState => typeof v === 'string' && (TASK_STATES as readonly string[]).includes(v);
export const isChannel = (v: unknown): v is Channel => typeof v === 'string' && (CHANNELS as readonly string[]).includes(v);
export const isCustomerStatus = (v: unknown): v is CustomerStatus => typeof v === 'string' && (CUSTOMER_STATUSES as readonly string[]).includes(v);
export const isReservationStatus = (v: unknown): v is ReservationStatus => typeof v === 'string' && (RESERVATION_STATUSES as readonly string[]).includes(v);

// ─── holds ─────────────────────────────────────────────────────────────────────────────────────

/** A hold whose date is within this many days from today is "expiring soon". */
export const EXPIRING_DAYS = 7;

/** The holding statuses of one hold: its side, and expired when its hold date has passed. */
export function holdStatuses(side: 'holding' | 'reservation' | 'unsorted', expiry: string | null, today: string): ReservationStatus[] {
  return expiry && expiry < today ? [side, 'expired'] : [side];
}

export function isExpiringSoon(expiry: string | null, today: string): boolean {
  return !!expiry && expiry >= today && daysBetween(today, expiry) <= EXPIRING_DAYS;
}

// ─── the bases, in words ───────────────────────────────────────────────────────────────────────

/** One sentence the page shows once: what is left out of every figure. */
export const LEGACY_BASIS =
  'Imported legacy records (Venio and Excel imports) are left out of every figure here - customers and deals alike - as the '
  + 'customer list and the deal board leave them out. Agency Report & Score counts them, so a period with imported deals can read '
  + 'higher there.';

/**
 * The dashboard's note on its agency table. Only the Management Dashboard has that table, so the
 * charts on Agency Report & Score leave the note out (owner, 2026-12-26: the notes there did not fit
 * the page).
 */
export const agencyTableNote = (shown: number, all: number) => `The agency table here shows the first ${shown} by rank; open it to see all ${all}.`;
export const isAgencyTableNote = (note: string) => note.startsWith('The agency table here shows the first ');

export const SALES_BASIS =
  'Units sold are every room Mango sold in the period (by book date, cancelled ones left out) plus every won deal on the deal board '
  + 'that Mango does not have - each unit once (owner, 2026-12-27). A won deal Mango has counts as Mango\'s room on Mango\'s book date, '
  + 'whatever the period; one Mango has only as cancelled is not counted. A won deal is dated by the day it was sold: the day "Create Sold '
  + 'Deal" was done, else the contract date, else the booking date, else the day it was marked won; it counts its number of units, and its '
  + 'value is the selling price less the discount (a rental adds no sales value). A Mango room is worth its net price. Average price = '
  + 'sales value / units (rentals left out). Mango names no agency: a room\'s agency is our deal\'s on the same room, else the room\'s in '
  + 'Booking, else that of our customer with the same name (their record, deal or office visit), else the agent in the Mango sales report '
  + 'uploaded on Agency Sales - "Agency from" on each row says which. The agent is the agency\'s salesperson the deal or the office visit names.';
