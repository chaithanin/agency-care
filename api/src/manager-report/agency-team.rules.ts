import { broughtACustomer } from '../common/agency-brought';
import { isFieldVisitPosition, isSellingPosition } from '../common/positions';
import { broughtAppointments, type BroughtAppointment } from '../agency/customers-brought.rules';
import { customerIdentity, isCustomerVisit, type SnapshotVisit } from '../report/period-snapshot.rules';
import {
  NO_REASON, appointmentKind, appointmentState, bucketOf, type AppointmentKind, type Grouping, type Suggestion,
} from '../online-sale/online-summary.rules';
import { sumOf, type WorkItem, type WorkKind } from '../work-ledger/work-ledger.rules';

/**
 * The Manager Report's "Agency sales team" report (owner, 2026-12-09, B15, on screenshot 77 of CRM 360:
 * "add a report to the Management report for the agency sales team: all sellers' activity statistics
 * with graphs, plus the same summary-report content as item 17" - item 17 is the Online Pipeline's
 * Summary report, online-sale/online-summary.rules.ts). It adds customers per agency, repeat viewings,
 * why deals are not closed, sold / agencies / visits / calls per seller and in total, and the customers
 * agencies brought with and without an appointment.
 *
 * Nothing here counts anything a new way. Every figure is one the app already counts:
 *
 *   visits, calls, texts, sold   the work ledger (work-ledger.rules.ts), as KPI, the Seller Report and the
 *                                Manager Report's own sellers' table count them; sold is Mango's rooms by
 *                                book date (the deal board only while Mango is not connected)
 *   customers who came           office visits that are Have Customer or Old Customer, a person once
 *                                (report/period-snapshot.rules.ts `isCustomerVisit`, `customerIdentity`)
 *   brought by an agency         "Did the agency bring a customer?" answered yes (common/agency-brought.ts)
 *   with an appointment          the office visit an appointment's "Customer arrived" made
 *                                (`OfficeVisit.appointmentId`), and an attended appointment of the old form
 *                                that brought a customer and made no visit of its own
 *                                (agency/relationship.rules.ts, customers-brought.rules.ts `broughtAppointments`)
 *   viewing, appointments        the Summary report's own rules (`appointmentKind`, `appointmentState`)
 *   not closed                   a deal moved to Missed or to a lost stage in the period, and still there
 *
 * What is new here is only the grouping: by seller, by agency, and by day, week or month. Pure functions;
 * agency-team.service.ts reads the database.
 */

// ─── the team ───────────────────────────────────────────────────────────────────────────────────

/** `?team=` on the Manager Report's list of work: everybody on the agency sales team. */
export const AGENCY_TEAM = 'agency';

/**
 * On the agency sales team: the month's target list (target-list.rules.ts), as the Manager Report's
 * sellers' table has it, less Online Sale - they sell online and visit no agency (common/positions.ts,
 * SELLING_POSITIONS without FIELD_VISIT_POSITIONS). Somebody a manager put on the list is on the team.
 */
export function onAgencyTeam(position: string | null | undefined): boolean {
  return !isSellingPosition(position) || isFieldVisitPosition(position);
}

/** What each part of the page counts, in the words the page shows under it. */
export const AGENCY_TEAM_BASIS = {
  team:
    "The agency sales team: everybody on the month's target list (Set targets), as in the sellers' table of the Manager Report, "
    + 'less Online Sale. The total counts each record once, so it can be less than the sellers added up: a visit two sellers made '
    + 'together is in both their rows. "Not on the team" is what names nobody on it.',
  work:
    'Visits, calls, texts and rooms sold are the work ledger\'s, as KPI and the Seller Report count them: we visited = visits to an '
    + "agency's office that were made; they visited us = office visits by an agency, Agency Visits Us reports and showroom "
    + 'appointments that took place; calls = calls to an agency reported or in the phone log; texts = messages to an agency, and a '
    + 'Call / Text nobody split. Agencies worked with = agencies named by any of it. Agencies assigned = active agencies assigned now.',
  customers:
    'Customers who came = office visits that are Have Customer or Old Customer, one person once (their lead, or their name and '
    + 'number), as the Reports page counts customers. An attended appointment of the old form that brought a customer and made no '
    + 'office visit is counted too, once. A visit is credited to everybody it was assigned to.',
  brought:
    'Brought by an agency = "Did the agency bring a customer?" answered yes, as CRM 360 counts it. With an appointment = the visit '
    + '"Customer arrived" made from an appointment, or the old-form appointment; without = recorded at the office with no '
    + 'appointment. A customer who came both ways is in both columns and once in the total.',
  repeat:
    'Came more than once = a customer of the period with two or more visits: in the period, or in it and before it. Earlier visits '
    + 'are found by the lead, or by the number when the visit has no lead. A viewing is a Project Visit or a site visit.',
  agencies:
    'Each agency named by the team\'s work, customers or deals in the period. New customers registered = customer leads registered '
    + "to the agency in the period that a seller of the team owns. Customers brought = the agency's answer was yes.",
  appointments:
    "The team's appointments dated in the period (the seller or a co-seller is on the team), by the Summary report's rule: a "
    + 'Project Visit is a viewing, a meeting at the Marina office or online is a sales appointment, the old form is other. Held = '
    + 'checked in or completed.',
  notClosed:
    'Deals of the team (seller or closer) moved to Missed or to Cancelled in the period and still there; a deal reopened since is '
    + 'not counted. Why: the lost reason on the deal, else the reason given when it was moved, else its objection. Objections: '
    + 'what is written on the team\'s deals that moved on the board in the period.',
  sold:
    'Rooms sold in Mango in the period, by book date, cancellations not counted, at the net price: the figure of the Manager '
    + "Report's Units sold. While Mango is not connected, the deals closed on the board.",
} as const;

// ─── the work: the ledger's kinds ───────────────────────────────────────────────────────────────

export interface WorkFigures {
  /** We visited the agency (`visit_agency`). */
  visitAgency: number;
  /** The agency came to us (`agency_visits_us`). */
  agencyVisitsUs: number;
  /** Calls to an agency (`call_agency`): the figure the call target is measured with. */
  calls: number;
  /** Messages to an agency (`text_agency`). */
  texts: number;
  /** A Call / Text where nobody chose which (`call_or_text`). */
  callOrText: number;
  /** Rooms sold (`sold`), and their net price. */
  sold: number;
  soldValue: number;
  /** Records the seller writes a report on (a plan, an appointment, a Matrix tick), and those without one. */
  reportable: number;
  reportsMissing: number;
  /** Agencies named by any record of the period. */
  agencies: number;
}

/** What the ledger's records add up to, kind by kind, each record once. */
export function workFigures(items: readonly WorkItem[]): WorkFigures {
  const s = sumOf(items);
  return {
    visitAgency: s.counts.visit_agency,
    agencyVisitsUs: s.counts.agency_visits_us,
    calls: s.counts.call_agency,
    texts: s.counts.text_agency,
    callOrText: s.counts.call_or_text,
    sold: s.counts.sold,
    soldValue: s.soldValue,
    reportable: items.filter((i) => i.reportState !== null).length,
    reportsMissing: s.reportsMissing,
    agencies: new Set(items.map((i) => i.agencyId).filter(Boolean)).size,
  };
}

/** The kinds behind each column, for the list a number opens (`?kind=`). */
export const FIGURE_KINDS: Record<'visitAgency' | 'agencyVisitsUs' | 'calls' | 'texts' | 'callOrText' | 'sold', WorkKind[]> = {
  visitAgency: ['visit_agency'],
  agencyVisitsUs: ['agency_visits_us'],
  calls: ['call_agency'],
  texts: ['text_agency'],
  callOrText: ['call_or_text'],
  sold: ['sold'],
};

// ─── customers who came ─────────────────────────────────────────────────────────────────────────

export interface ArrivalVisit extends SnapshotVisit {
  id: string;
  visitAt: Date;
  appointmentId?: string | null;
  meetingMode?: string | null;
  saleId?: string | null;
  saleIds?: string[] | null;
  interestedProjects?: string[] | null;
}

export interface ArrivalAppointment extends BroughtAppointment {
  agencyId?: string | null;
  meetingMode?: string | null;
}

/** A customer who came to us: an office visit, or an attended appointment of the old form. */
export interface Arrival {
  /** `visit:<id>` or `appointment:<id>`. */
  id: string;
  source: 'office_visit' | 'appointment';
  recordId: string;
  /** yyyy-mm-dd, Bangkok. */
  date: string;
  /** Who the customer is (`customerIdentity`): one person is one customer, however often they came. */
  customer: string;
  name: string | null;
  leadId: string | null;
  agencyId: string | null;
  /** Employee ids: everybody the visit is assigned to; on an appointment its seller and its closer. */
  people: string[];
  /** The agency brought the customer: "Did the agency bring a customer?" answered yes. */
  brought: boolean;
  /** The customer came on an appointment. */
  withAppointment: boolean;
  /** A viewing, by the Summary report's rule: a Project Visit or a site visit. */
  viewing: boolean;
  projects: string[];
}

const ymd = (d: Date | string | null | undefined): string =>
  !d ? '' : typeof d === 'string' ? d.slice(0, 10) : Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : '';

/** Everybody an office visit is assigned to (report/seller-dashboard.rules.ts `sellerIdsOf`), as user ids. */
const visitUsers = (v: ArrivalVisit) => [...new Set([...(v.saleIds ?? []), v.saleId].filter(Boolean) as string[])];

/**
 * The customers who came in the period, one row per arrival:
 *
 *  - every office visit that is a customer's (Have Customer or Old Customer, `isCustomerVisit`), credited
 *    to everybody it was assigned to, as the work ledger credits an office visit;
 *  - every attended appointment of an agency that brought a customer and has NO live office visit of its
 *    own (the old form, whose check-in only stamped the appointment), credited as the ledger credits an
 *    appointment: its seller (or whoever booked it) and the closer. One arrival is never counted twice.
 */
export function arrivalsOf(i: {
  visits: readonly ArrivalVisit[];
  attended: readonly ArrivalAppointment[];
  /** The appointment id of every live office visit: such an appointment's arrival is that visit. */
  appointmentIdsWithVisit: readonly (string | null | undefined)[];
  /** Employee ids of user ids (`Ledger.personOfUser`). */
  ofUsers: (ids: readonly (string | null | undefined)[]) => string[];
  /** The Bangkok day of an instant. */
  dayOf: (at: Date) => string;
}): Arrival[] {
  const out: Omit<Arrival, 'customer'>[] = [];
  const who: SnapshotVisit[] = [];
  for (const v of i.visits) {
    if (!isCustomerVisit(v)) continue;
    out.push({
      id: `visit:${v.id}`, source: 'office_visit', recordId: v.id, date: i.dayOf(v.visitAt), name: v.customerName?.trim() || null,
      leadId: v.leadId ?? null, agencyId: v.agencyId ?? null, people: i.ofUsers(visitUsers(v)), brought: broughtACustomer(v),
      withAppointment: !!v.appointmentId, viewing: appointmentKind({ meetingMode: v.meetingMode, visitType: v.visitType }) === 'viewing',
      projects: (v.interestedProjects ?? []).map((p) => p.trim()).filter(Boolean),
    });
    who.push(v);
  }
  const linked = new Set(i.appointmentIdsWithVisit.filter((x): x is string => !!x));
  // the door's answer decides when there is a visit; without one, the booking's (customers-brought.rules.ts)
  for (const a of broughtAppointments(i.attended.filter((x) => !linked.has(x.id)), new Map()) as ArrivalAppointment[]) {
    out.push({
      id: `appointment:${a.id}`, source: 'appointment', recordId: a.id, date: ymd(a.apptDate), name: a.customerName?.trim() || null,
      leadId: a.leadId ?? null, agencyId: a.agencyId ?? null, people: i.ofUsers([a.saleId || a.createdById, a.closerId]), brought: true,
      withAppointment: true, viewing: appointmentKind({ meetingMode: a.meetingMode }) === 'viewing', projects: [],
    });
    // the contact number of an appointment is often the agent's, so it never names the customer
    who.push({ leadId: a.leadId, customerName: a.customerName });
  }
  return out.map((r, n) => ({ ...r, customer: customerIdentity(who[n], n) }));
}

/** An earlier visit names a customer only when it says who: a lead, or a name or a number. */
export function earlierVisitCounts(visits: readonly SnapshotVisit[]): Map<string, number> {
  const out = new Map<string, number>();
  visits.forEach((v, n) => {
    if (!isCustomerVisit(v)) return;
    const id = customerIdentity(v, n);
    if (id.startsWith('unidentified:')) return;
    out.set(id, (out.get(id) ?? 0) + 1);
  });
  return out;
}

/** A customer who came twice or more: in the period, or once in it and before it as well. */
export const isRepeat = (inPeriod: number, before: number) => inPeriod + before >= 2;

/** How often each customer came in the period, and the visits before it. */
export function visitsPerCustomer(rows: readonly Arrival[], earlier: ReadonlyMap<string, number>): Map<string, { inPeriod: number; before: number }> {
  const out = new Map<string, { inPeriod: number; before: number }>();
  for (const r of rows) {
    const c = out.get(r.customer) ?? { inPeriod: 0, before: earlier.get(r.customer) ?? 0 };
    c.inPeriod++;
    out.set(r.customer, c);
  }
  return out;
}

export interface ArrivalTally {
  /** Times a customer came. */
  visits: number;
  /** Customers, each once. */
  customers: number;
  /** Customers who came to a viewing. */
  viewings: number;
  /** Customers who came twice or more (`isRepeat`). */
  repeat: number;
  /** Customers an agency brought, each once; with and without an appointment, a customer who came both ways being in both. */
  brought: { customers: number; withAppointment: number; withoutAppointment: number };
}

export function tallyArrivals(rows: readonly Arrival[], repeat: (customer: string) => boolean): ArrivalTally {
  const all = new Set(rows.map((r) => r.customer));
  const of = (keep: (r: Arrival) => boolean) => new Set(rows.filter(keep).map((r) => r.customer)).size;
  return {
    visits: rows.length,
    customers: all.size,
    viewings: of((r) => r.viewing),
    repeat: [...all].filter(repeat).length,
    brought: {
      customers: of((r) => r.brought),
      withAppointment: of((r) => r.brought && r.withAppointment),
      withoutAppointment: of((r) => r.brought && !r.withAppointment),
    },
  };
}

export interface RepeatRow {
  customer: string;
  name: string | null;
  leadId: string | null;
  inPeriod: number;
  before: number;
  viewings: number;
  first: string;
  last: string;
  agencyIds: string[];
  people: string[];
  /** The arrivals of the period, newest first: what a row opens. */
  arrivals: string[];
}

/** The customers who came twice or more, the most visits first. */
export function repeatRows(rows: readonly Arrival[], earlier: ReadonlyMap<string, number>): RepeatRow[] {
  const counts = visitsPerCustomer(rows, earlier);
  const by = new Map<string, Arrival[]>();
  for (const r of rows) by.set(r.customer, [...(by.get(r.customer) ?? []), r]);
  const out: RepeatRow[] = [];
  for (const [customer, list] of by) {
    const c = counts.get(customer)!;
    if (!isRepeat(c.inPeriod, c.before)) continue;
    const sorted = [...list].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    out.push({
      customer,
      name: sorted.find((r) => r.name)?.name ?? null,
      leadId: sorted.find((r) => r.leadId)?.leadId ?? null,
      inPeriod: c.inPeriod, before: c.before,
      viewings: list.filter((r) => r.viewing).length,
      first: sorted[sorted.length - 1].date, last: sorted[0].date,
      agencyIds: [...new Set(list.map((r) => r.agencyId).filter(Boolean) as string[])],
      people: [...new Set(list.flatMap((r) => r.people))],
      arrivals: sorted.map((r) => r.id),
    });
  }
  return out.sort((a, b) => (b.inPeriod + b.before) - (a.inPeriod + a.before) || b.last.localeCompare(a.last) || (a.name ?? '').localeCompare(b.name ?? ''));
}

// ─── deals not closed ───────────────────────────────────────────────────────────────────────────

/** The board's Missed column (common/kanban-stages.ts): neither won nor lost, and not a sale. */
export const MISSED_STAGE = 'missed';
export type NotClosed = 'missed' | 'cancelled';

/** Where a deal that did not close stands: a lost stage (the stage table says which) or Missed. */
export function notClosedStage(stage: string | null | undefined, lostKeys: ReadonlySet<string>): NotClosed | null {
  if (!stage) return null;
  if (lostKeys.has(stage)) return 'cancelled';
  return stage === MISSED_STAGE ? 'missed' : null;
}

/**
 * The deals that did not close in the period: moved to Missed or a lost stage, and still at one of them
 * (a deal reopened since is not counted, as `moveStands` treats a cancellation on the Manager Report). One
 * row per deal, at its latest such move.
 */
export function notClosedMoves<M extends { bookingId: string; newStage: string; changedAt: Date }>(
  moves: readonly M[],
  stageNow: ReadonlyMap<string, string | null | undefined>,
  lostKeys: ReadonlySet<string>,
): (M & { stage: NotClosed })[] {
  const best = new Map<string, M & { stage: NotClosed }>();
  for (const m of moves) {
    if (!notClosedStage(m.newStage, lostKeys)) continue;
    const now = notClosedStage(stageNow.get(m.bookingId), lostKeys);
    if (!now) continue;
    const had = best.get(m.bookingId);
    if (!had || m.changedAt.getTime() > had.changedAt.getTime()) best.set(m.bookingId, { ...m, stage: now });
  }
  return [...best.values()].sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime());
}

/**
 * Why, in the order the Summary report reads a deal that was not bought: the deal's lost reason, the
 * reason given when it was moved, the objection on the deal. Otherwise: no reason recorded.
 */
export function notClosedReason(d: { lostReason?: string | null; objection?: string | null }, moveReason?: string | null): { reason: string; given: boolean } {
  const said = [d.lostReason, moveReason, d.objection].map((v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '')).find(Boolean);
  return said ? { reason: said.slice(0, 160), given: true } : { reason: NO_REASON, given: false };
}

// ─── appointments ───────────────────────────────────────────────────────────────────────────────

export interface AppointmentFigures { booked: number; held: number; open: number; noShow: number; cancelled: number }

/** The Summary report's appointment figures, kind by kind; `due` = held, no-show, or a day gone by. */
export function appointmentFigures(rows: readonly { status: string | null; meetingMode?: string | null; day: string }[], today: string) {
  const blank = (): AppointmentFigures => ({ booked: 0, held: 0, open: 0, noShow: 0, cancelled: 0 });
  const out: Record<AppointmentKind, AppointmentFigures> = { viewing: blank(), sales: blank(), other: blank() };
  let due = 0;
  let noShow = 0;
  for (const a of rows) {
    const f = out[appointmentKind({ meetingMode: a.meetingMode })];
    const s = appointmentState(a.status);
    if (s === 'cancelled') { f.cancelled++; continue; }
    f.booked++;
    if (s === 'held') f.held++; else if (s === 'no_show') f.noShow++; else f.open++;
    if (s === 'held' || s === 'no_show' || a.day < today) due++;
    if (s === 'no_show') noShow++;
  }
  return { ...out, due, noShow };
}

/** Appointments of each bar: booked (not cancelled) by kind, and held. */
export function appointmentBuckets(buckets: readonly string[], group: Grouping, rows: readonly { status: string | null; meetingMode?: string | null; day: string }[]) {
  const out = new Map(buckets.map((b) => [b, { bucket: b, viewing: 0, sales: 0, other: 0, held: 0 }]));
  for (const a of rows) {
    const b = out.get(bucketOf(a.day, group));
    const s = appointmentState(a.status);
    if (!b || s === 'cancelled') continue;
    b[appointmentKind({ meetingMode: a.meetingMode })]++;
    if (s === 'held') b.held++;
  }
  return [...out.values()];
}

// ─── by day, week or month ──────────────────────────────────────────────────────────────────────

export interface TeamBucket {
  bucket: string;
  visitAgency: number; agencyVisitsUs: number; calls: number; texts: number;
  /** Customers who came, each once in the bar. */
  customers: number;
  broughtWithAppointment: number; broughtWithoutAppointment: number;
  sold: number; soldValue: number;
}

/** Every bar of the period (`bucketsBetween`), the work and the customers of each. */
export function teamBuckets(buckets: readonly string[], group: Grouping, items: readonly WorkItem[], arrivals: readonly Arrival[]): TeamBucket[] {
  const out = new Map(buckets.map((b) => [b, {
    bucket: b, visitAgency: 0, agencyVisitsUs: 0, calls: 0, texts: 0, customers: 0, broughtWithAppointment: 0, broughtWithoutAppointment: 0, sold: 0, soldValue: 0,
  }]));
  for (const i of items) {
    const b = out.get(bucketOf(i.date, group));
    if (!b) continue;
    if (i.kinds.includes('visit_agency')) b.visitAgency++;
    if (i.kinds.includes('agency_visits_us')) b.agencyVisitsUs++;
    if (i.kinds.includes('call_agency')) b.calls++;
    if (i.kinds.includes('text_agency') || i.kinds.includes('call_or_text')) b.texts++;
    if (i.kinds.includes('sold')) { b.sold++; b.soldValue = Math.round((b.soldValue + (i.value ?? 0)) * 100) / 100; }
  }
  const sets = new Map<string, { all: Set<string>; with: Set<string>; without: Set<string> }>();
  for (const r of arrivals) {
    const k = bucketOf(r.date, group);
    if (!out.has(k)) continue;
    const s = sets.get(k) ?? { all: new Set<string>(), with: new Set<string>(), without: new Set<string>() };
    s.all.add(r.customer);
    if (r.brought) (r.withAppointment ? s.with : s.without).add(r.customer);
    sets.set(k, s);
  }
  for (const [k, s] of sets) {
    const b = out.get(k)!;
    b.customers = s.all.size; b.broughtWithAppointment = s.with.size; b.broughtWithoutAppointment = s.without.size;
  }
  return [...out.values()];
}

// ─── customers per agency ───────────────────────────────────────────────────────────────────────

export interface AgencyRow {
  agencyId: string;
  /** Customer leads registered to the agency in the period. */
  registered: number;
  /** Customers the agency brought (`broughtACustomer`), each once; with and without an appointment. */
  brought: number; withAppointment: number; withoutAppointment: number;
  /** Of them, customers who came twice or more. */
  repeat: number;
  visitAgency: number; agencyVisitsUs: number; calls: number; texts: number;
  sold: number; soldValue: number;
  notClosed: number;
  /** Employee ids of everybody on any of it. */
  people: string[];
}

/** One row per agency named by any of it, the agencies that brought the most customers first. */
export function agencyRows(i: {
  items: readonly WorkItem[];
  arrivals: readonly Arrival[];
  registered: readonly { agencyId: string | null; people: readonly string[] }[];
  notClosed: readonly { agencyId: string | null; people: readonly string[] }[];
  repeat: (customer: string) => boolean;
}): AgencyRow[] {
  const rows = new Map<string, { row: AgencyRow; people: Set<string>; items: WorkItem[]; arrivals: Arrival[] }>();
  const of = (id: string) => {
    let r = rows.get(id);
    if (!r) {
      r = {
        row: {
          agencyId: id, registered: 0, brought: 0, withAppointment: 0, withoutAppointment: 0, repeat: 0, visitAgency: 0, agencyVisitsUs: 0, calls: 0, texts: 0,
          sold: 0, soldValue: 0, notClosed: 0, people: [],
        },
        people: new Set(), items: [], arrivals: [],
      };
      rows.set(id, r);
    }
    return r;
  };
  for (const it of i.items) if (it.agencyId) { const r = of(it.agencyId); r.items.push(it); it.people.forEach((p) => r.people.add(p)); }
  for (const a of i.arrivals) if (a.agencyId && a.brought) { const r = of(a.agencyId); r.arrivals.push(a); a.people.forEach((p) => r.people.add(p)); }
  for (const l of i.registered) if (l.agencyId) { const r = of(l.agencyId); r.row.registered++; l.people.forEach((p) => r.people.add(p)); }
  for (const d of i.notClosed) if (d.agencyId) { const r = of(d.agencyId); r.row.notClosed++; d.people.forEach((p) => r.people.add(p)); }
  return [...rows.values()].map(({ row, people, items, arrivals }) => {
    const w = workFigures(items);
    const t = tallyArrivals(arrivals, i.repeat);
    return {
      ...row,
      brought: t.brought.customers, withAppointment: t.brought.withAppointment, withoutAppointment: t.brought.withoutAppointment, repeat: t.repeat,
      visitAgency: w.visitAgency, agencyVisitsUs: w.agencyVisitsUs, calls: w.calls, texts: w.texts + w.callOrText, sold: w.sold, soldValue: w.soldValue,
      people: [...people],
    };
  }).sort((a, b) => b.brought - a.brought || b.registered - a.registered || (b.visitAgency + b.agencyVisitsUs + b.calls) - (a.visitAgency + a.agencyVisitsUs + a.calls) || b.sold - a.sold || a.agencyId.localeCompare(b.agencyId));
}

// ─── what to look at ────────────────────────────────────────────────────────────────────────────

/** The thresholds, named, so the page can say why a suggestion appeared. */
export const AGENCY_SUGGEST = {
  /** Records without a report, of those a seller reports on. */
  missingReportShare: 0.2,
  /** Deals not closed where nobody wrote why. */
  noReasonShare: 0.3,
  /** No-shows among appointments whose time has come. */
  noShowShare: 0.2,
  /** A seller who worked with less than this share of the agencies assigned to them. */
  idleAgencyShare: 0.3,
  /** Fewer agencies assigned than this says nothing about a share. */
  minAgencies: 10,
  /** Fewer records than this say nothing about a rate. */
  minRecords: 10,
} as const;

export interface AgencySuggestionInput {
  work: { reportable: number; reportsMissing: number };
  notClosed: { deals: number; noReason: number };
  appointments: { due: number; noShow: number };
  sellers: { name: string; visitAgency: number; brought: number; agenciesAssigned: number; agenciesWorked: number }[];
}

const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : '—');

/** Rule-based, from the figures on the page, each naming the figure it came from - as the Summary report's. */
export function agencyTeamSuggestions(i: AgencySuggestionInput): Suggestion[] {
  const out: Suggestion[] = [];
  const w = i.work;
  if (w.reportable >= AGENCY_SUGGEST.minRecords && w.reportsMissing / w.reportable >= AGENCY_SUGGEST.missingReportShare) {
    out.push({
      key: 'missing_reports',
      text: `${w.reportsMissing} of ${w.reportable} visits, calls and texts (${pct(w.reportsMissing, w.reportable)}) have no report. Without one nobody knows what the agency said: ask for the report the same day.`,
      figure: 'Each seller: reports missing',
    });
  }
  const nc = i.notClosed;
  if (nc.deals >= 5 && nc.noReason / nc.deals >= AGENCY_SUGGEST.noReasonShare) {
    out.push({
      key: 'no_reason',
      text: `For ${nc.noReason} of ${nc.deals} deals that did not close nobody wrote why. Record the lost reason or the objection on the deal, so the next report can say what to fix.`,
      figure: `Why deals are not closed: ${NO_REASON}`,
    });
  }
  const a = i.appointments;
  if (a.due >= AGENCY_SUGGEST.minRecords && a.noShow / a.due >= AGENCY_SUGGEST.noShowShare) {
    out.push({
      key: 'no_show',
      text: `${a.noShow} of ${a.due} appointments whose time came were no-shows (${pct(a.noShow, a.due)}). Confirm with the agency the day before and again two hours before.`,
      figure: 'Appointments: no-shows',
    });
  }
  const visits = i.sellers.reduce((n, s) => n + s.visitAgency, 0);
  const avg = i.sellers.length ? visits / i.sellers.length : 0;
  for (const s of i.sellers) {
    if (s.visitAgency >= Math.max(AGENCY_SUGGEST.minRecords, avg) && s.brought === 0) {
      out.push({
        key: `visits_no_customer:${s.name}`,
        text: `${s.name} made ${s.visitAgency} agency visits and no agency brought a customer. Look at which agencies they visit and what they bring them: an orientation or a promotion gives an agency a reason to come.`,
        figure: `Each seller: ${s.name}`,
      });
    }
    if (s.agenciesAssigned >= AGENCY_SUGGEST.minAgencies && s.agenciesWorked / s.agenciesAssigned < AGENCY_SUGGEST.idleAgencyShare) {
      out.push({
        key: `idle_agencies:${s.name}`,
        text: `${s.name} has ${s.agenciesAssigned} agencies assigned and worked with ${s.agenciesWorked} of them (${pct(s.agenciesWorked, s.agenciesAssigned)}) in this period. Plan calls to the others, or give them to a seller who has room.`,
        figure: `Each seller: ${s.name}`,
      });
    }
  }
  return out;
}
