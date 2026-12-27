import type { Prisma } from '@prisma/client';
import { splitValues, type DealKindFields } from '../deals/deal-kind';
import { bangkokToday } from '../common/day-range';
import { keyedCallTextWhere, physicalVisitWhere } from '../common/reporting-metrics';
import { workedWhere } from '../common/activity-progress';
import { LAST_ACTIVITY_BASIS, MARK_LAST_TYPES, lastActivityOf, type LastActivity, type LastDates } from './last-activity.rules';
import {
  ATTENDED_APPOINTMENT_STATUSES, PHONE_CALLS_BASIS, officeVisitsOfAgencyWhere, phoneCallsWeMadeWhere, theyVisitedUsCount,
  type AgencyIdFilter,
} from './relationship.rules';
import { callMadeIn, dateOnlyIn, instantIn, type MasterPeriod } from './master-period.rules';

/**
 * What an agency has done with us, for every agency at once (owner, 2026-12-10, Master Agency:
 * "how many units they sold for us, what is the last sales, which projects, how many time we
 * visited them, call them, they bring us customer").
 *
 * The agency's own page already answers these for ONE agency (`AgencyService.relationship`). The
 * list must say the same numbers, or a manager reads "3 units" on the list and "2" on the page and
 * trusts neither. So the rules that turn rows into figures live here once and both read them:
 *
 *   - `wonDealFigures`   units sold, sales value, projects and the last sale, from won deals
 *   - `masterFigures`    one agency's row of the list, from the grouped counts
 *
 * The list's numbers are counted by the database in a fixed number of grouped queries, whatever
 * the number of agencies - never one query per row.
 */

/** A won deal, as much of one as the figures read. */
export interface WonDealRow extends DealKindFields {
  agencyId?: string | null;
  unitCount?: number | null;
  projectName?: string | null;
  projectId?: string | null;
  /** The linked project, named by the service (Booking has `projectId` only, no relation). */
  project?: { name?: string | null } | null;
  unit?: string | null;
  soldAt?: Date | string | null;
  contractDate?: Date | string | null;
  bookingDate?: Date | string | null;
  /** When the deal entered its stage - for a won deal, the day it was marked won. */
  stageChangedAt?: Date | string | null;
  agencyStaffId?: string | null;
  agentName?: string | null;
}

/** Which of a won deal's dates was read as the day it was sold. */
export type SaleDateBasis = 'sold' | 'contract' | 'booking' | 'won';

export const SALE_DATE_BASIS =
  'The day a won deal was sold: the day "Create Sold Deal" was done, else its contract date, else its booking date, '
  + 'else the day it was marked won on the deal board. A won deal with none of these is counted in the units but cannot be the last sale.';

/** A `@db.Date` column comes back as UTC midnight; its calendar day is the UTC one. */
const dateOnly = (v: Date | string): string => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);

/**
 * The day a won deal was sold, and which date said so (SALE_DATE_BASIS). `soldAt` is an instant,
 * so its day is Bangkok's; contract and booking dates are calendar dates already. Null when none was
 * recorded - never today, never the day the row was imported.
 *
 * The last fallback, the day the deal was marked won (`stageChangedAt`, Bangkok day), is the owner's
 * choice of 2026-12-24: about 170 won deals were dragged or synced to Won with none of the other
 * dates, so a period could not place them and they counted only under All years. Only a WON deal is
 * read here, so its stage change is the move into won.
 */
export function saleDateOf(d: WonDealRow): { date: string; basis: SaleDateBasis } | null {
  if (d.soldAt) {
    const at = d.soldAt instanceof Date ? d.soldAt : new Date(d.soldAt);
    if (!Number.isNaN(at.getTime())) return { date: bangkokToday(at), basis: 'sold' };
  }
  if (d.contractDate) return { date: dateOnly(d.contractDate), basis: 'contract' };
  if (d.bookingDate) return { date: dateOnly(d.bookingDate), basis: 'booking' };
  if (d.stageChangedAt) {
    const at = d.stageChangedAt instanceof Date ? d.stageChangedAt : new Date(d.stageChangedAt);
    if (!Number.isNaN(at.getTime())) return { date: bangkokToday(at), basis: 'won' };
  }
  return null;
}

/**
 * A deal's project: the linked project's name, else the name typed for an "Other" project. The
 * agency page read `projectName` alone, which is filled only for "Other" - so an agency that sold
 * three units in a project picked from the list showed no project at all.
 */
export function dealProjectName(d: Pick<WonDealRow, 'project' | 'projectName'>): string | null {
  const name = (d.project?.name ?? '').trim() || (d.projectName ?? '').trim();
  return name || null;
}

export interface LastSale {
  date: string;
  basis: SaleDateBasis;
  project: string | null;
  unit: string | null;
}

export interface WonDealFigures {
  unitsSold: number;
  dealsWon: number;
  salesValue: number;
  rentalValue: number;
  rentalDeals: number;
  projects: string[];
  /** The latest dated won deal, or null when no won deal has a date. */
  lastSale: LastSale | null;
  /** Won deals with no date at all - counted in the units, never the last sale. */
  undatedWon: number;
}

/**
 * Units sold, value, projects and the last sale - from an agency's WON deals only, so a held or
 * cancelled unit is never presented as a sale. A deal counts `unitCount` units (1 when unset), the
 * same as the agency page has always counted. Sales and rental values stay apart (deals/deal-kind).
 */
export function wonDealFigures(deals: readonly WonDealRow[]): WonDealFigures {
  const { salesValue, rentalValue, rentalDeals } = splitValues(deals);
  // Each project once, in the order the deals came - the order the agency page has always shown.
  const projects = [...new Set(deals.map(dealProjectName).filter((p): p is string => !!p))];
  let lastSale: LastSale | null = null;
  let undatedWon = 0;
  for (const d of deals) {
    const on = saleDateOf(d);
    if (!on) { undatedWon++; continue; }
    if (!lastSale || on.date > lastSale.date) {
      lastSale = { date: on.date, basis: on.basis, project: dealProjectName(d), unit: (d.unit ?? '').trim() || null };
    }
  }
  return {
    unitsSold: deals.reduce((n, d) => n + (d.unitCount ?? 1), 0),
    dealsWon: deals.length,
    salesValue,
    rentalValue,
    rentalDeals,
    projects,
    lastSale,
    undatedWon,
  };
}

/** Rows grouped by their agency id; rows with no agency are dropped. */
export function byAgency<T extends { agencyId?: string | null }>(rows: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    if (!r.agencyId) continue;
    const list = out.get(r.agencyId) ?? [];
    list.push(r);
    out.set(r.agencyId, list);
  }
  return out;
}

/** A grouped count, as `groupBy` returns it, turned into agency id -> number. */
export function countsByAgency(
  groups: readonly { agencyId: string | null; _count?: { _all?: number } | null }[],
): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of groups) if (g.agencyId) out.set(g.agencyId, (out.get(g.agencyId) ?? 0) + (g._count?._all ?? 0));
  return out;
}

/**
 * The `where` of every master figure, for every agency (`{ not: null }`) or one (its id), over a
 * period or all time (2026-12-10, Agencies → Scores).
 *
 * The list's grouped counts and the rows behind one of its numbers are both read with these, so a
 * figure and the list it opens cannot disagree. With no period the conditions are exactly the ones
 * the list has counted with since it was made; a period only adds its dates (master-period.rules).
 *
 * Won deals are not here: a deal is placed in a period by the day it was sold, which is read from
 * four columns in order (SALE_DATE_BASIS), so it is done on the rows (`saleDateOf`), not in SQL.
 */
export function masterWhere(agencyId: AgencyIdFilter, period: MasterPeriod | null = null) {
  // `visit_plans.agency_id` is never null: "every agency" is no condition at all there.
  const planAgency: Prisma.VisitPlanWhereInput = typeof agencyId === 'object' && 'not' in agencyId ? {} : { agencyId };
  const within = <T extends object>(base: T, ...more: Record<string, unknown>[]): T => {
    const extra = more.filter((m) => Object.keys(m).length);
    return extra.length ? ({ AND: [base, ...extra] } as T) : base;
  };
  return {
    visits: within<Prisma.VisitPlanWhereInput>(physicalVisitWhere(), planAgency, dateOnlyIn('planDate', period)),
    // Every worked plan, whatever its type: the last visit / call / text are read from it by kind
    // (last-activity.rules), the counts above are not.
    worked: within<Prisma.VisitPlanWhereInput>(workedWhere(), planAgency, dateOnlyIn('planDate', period)),
    // The Matrix ticks that are a visit, call or text (an L tick never becomes a plan).
    marks: within<Prisma.AgencyActivityMarkWhereInput>(
      { status: 'done', activityType: { in: MARK_LAST_TYPES }, ...(planAgency as Prisma.AgencyActivityMarkWhereInput) },
      dateOnlyIn('date', period),
    ),
    // keyed as a call or a text (2026-12-27): a Call / Text plan, a Call or LINE Follow-up, a Matrix C tick's plan
    callText: within<Prisma.VisitPlanWhereInput>(keyedCallTextWhere(), planAgency, dateOnlyIn('planDate', period)),
    phone: within<Prisma.CallHistoryWhereInput>(phoneCallsWeMadeWhere(agencyId), callMadeIn(period)),
    office: within<Prisma.OfficeVisitWhereInput>(officeVisitsOfAgencyWhere(agencyId), instantIn('visitAt', period)),
    attended: within<Prisma.AppointmentWhereInput>(
      { agencyId, deletedAt: null, status: { in: [...ATTENDED_APPOINTMENT_STATUSES] } },
      dateOnlyIn('apptDate', period),
    ),
    leads: within<Prisma.CustomerLeadWhereInput>({ agencyId }, instantIn('createdAt', period)),
    won: (wonKeys: string[]): Prisma.BookingWhereInput => ({ agencyId, deletedAt: null, status: { in: wonKeys } }),
  };
}

/** What each master figure counts, in words - sent with every answer that carries the figures. */
export const MASTER_BASIS = {
  units: 'Won deals only, a deal counting its number of units. A held or cancelled unit is not a sale.',
  saleDate: SALE_DATE_BASIS,
  visits: 'Completed visits to the agency, not Call / Text activities.',
  calls: PHONE_CALLS_BASIS,
  customers: 'Leads registered to the agency.',
  visitedUs: 'Office visits of the agency, plus attended appointments that have no office visit of their own.',
  lastContact: 'The latest visit, Call / Text, phone call, visit to us, customer brought or sale.',
  ...LAST_ACTIVITY_BASIS,
} as const;

/** The figures whose records can be opened (`AgencyService.masterRecords`). */
export const MASTER_RECORD_KINDS = ['visits', 'calls', 'customers', 'units', 'visitedUs'] as const;
export type MasterRecordKind = (typeof MASTER_RECORD_KINDS)[number];
export const isMasterRecordKind = (v: unknown): v is MasterRecordKind => (MASTER_RECORD_KINDS as readonly unknown[]).includes(v);

/** The most rows one figure's list returns; the answer says when there were more. */
export const MASTER_RECORDS_MAX = 500;

/** A person on a record, by the id the record holds - an Employee for plans and calls, a login for deals. */
export interface MasterRecordPerson {
  name: string;
  employeeId?: string | null;
  userId?: string | null;
}

/** One record behind a figure, the same shape for every kind so one dialog lists them all. */
export interface MasterRecordRow {
  id: string;
  /** What the id is of: the page opens it from this. */
  source: 'plan' | 'phone_call' | 'customer' | 'deal' | 'office_visit' | 'appointment';
  date: string | null;
  time: string | null;
  type: string;
  who: MasterRecordPerson[];
  title: string;
  detail: string | null;
  outcome: string | null;
  /** A sale's units (a deal can be several). */
  units?: number;
  /** What a sale adds to the sales value; a rental adds nothing (deals/deal-kind). */
  value?: number;
  /** The customer and the deal the record is about, when it names them: what its history is read by. */
  customerId?: string | null;
  dealId?: string | null;
  /** Whose record it is, when the records of every agency are listed together. */
  agency?: { id: string; name: string };
}

/** What the last contact with an agency was. */
export type ContactKind ='visit' | 'call_text' | 'phone_call' | 'visited_us' | 'customer' | 'sale';

export interface LastContact {
  date: string;
  kind: ContactKind;
}

/**
 * The latest contact of any kind: a visit we made, a Call / Text, a phone call, a visit to us, a
 * customer they brought, a sale (2026-12-10, the Scores page's risk: "no contact for N days").
 * The newest day wins; on the same day the first kind listed above names it. Null when there is none.
 */
export function lastContactOf(candidates: readonly { kind: ContactKind; date: string | null | undefined }[]): LastContact | null {
  let best: LastContact | null = null;
  for (const c of candidates) {
    if (!c.date) continue;
    if (!best || c.date > best.date) best = { date: c.date, kind: c.kind };
  }
  return best;
}

/** One agency's row on the Master Agency list. Zeros are real answers: nothing was recorded. */
export interface MasterFigures extends WonDealFigures {
  visitsWeMade: number;
  lastVisitWeMade: string | null;
  callsWeMade: number;
  callTextActivities: number;
  phoneCalls: number;
  theyVisitedUs: number;
  customersBrought: number;
  /** The latest contact of any kind in the period counted (lastContactOf); null when none. */
  lastContact: LastContact | null;
  /**
   * The latest day of each kind the list's LAST columns show, by one classification
   * (last-activity.rules) - not the template-only rule the counts above use. Null when none.
   */
  lastVisit: string | null;
  lastCall: string | null;
  lastText: string | null;
  /** The newest of the last visit, call, text and sale (lastActivityOf); null when none. */
  lastActivity: LastActivity | null;
}

export interface MasterInputs {
  wonDeals: Map<string, WonDealRow[]>;
  visitsWeMade: Map<string, number>;
  lastVisitWeMade: Map<string, string>;
  callTextActivities: Map<string, number>;
  phoneCalls: Map<string, number>;
  officeVisits: Map<string, number>;
  /** Attended appointments per agency, by id - so one with an office visit is not counted twice. */
  attendedAppointments: Map<string, string[]>;
  /**
   * Every appointment id that has a live office visit of its own. A set: it is looked up once per
   * attended appointment, for every agency on the list.
   */
  appointmentIdsWithOfficeVisit: ReadonlySet<string>;
  customersBrought: Map<string, number>;
  /**
   * The latest day of each kind of contact other than a sale, per agency (the sale is the won
   * deals' own last sale). Optional: a caller that does not ask gets `lastContact` from the sale alone.
   */
  lastContacts?: Map<string, { kind: ContactKind; date: string | null }[]>;
  /** The latest visit, call and text per agency (last-activity.rules). Optional: none reads as never. */
  lastDates?: Map<string, LastDates>;
}

/**
 * One agency's figures from the grouped inputs, by the agency page's own definitions
 * (`AgencyService.relationship`): physical visits; Call / Text activities plus connected outgoing
 * phone calls; office visits plus attended appointments without one; leads registered to the agency.
 */
export function masterFigures(agencyId: string, inp: MasterInputs): MasterFigures {
  const callText = inp.callTextActivities.get(agencyId) ?? 0;
  const phone = inp.phoneCalls.get(agencyId) ?? 0;
  const attended = inp.attendedAppointments.get(agencyId) ?? [];
  const visited = theyVisitedUsCount({
    officeVisits: inp.officeVisits.get(agencyId) ?? 0,
    attendedAppointmentIds: attended,
    // only this agency's own appointments - the rule then builds its set from a handful, not all
    appointmentIdsWithOfficeVisit: attended.filter((id) => inp.appointmentIdsWithOfficeVisit.has(id)),
  });
  const won = wonDealFigures(inp.wonDeals.get(agencyId) ?? []);
  const last = inp.lastDates?.get(agencyId) ?? {};
  return {
    ...won,
    visitsWeMade: inp.visitsWeMade.get(agencyId) ?? 0,
    lastVisitWeMade: inp.lastVisitWeMade.get(agencyId) ?? null,
    callsWeMade: callText + phone,
    callTextActivities: callText,
    phoneCalls: phone,
    theyVisitedUs: visited.total,
    customersBrought: inp.customersBrought.get(agencyId) ?? 0,
    lastContact: lastContactOf([...(inp.lastContacts?.get(agencyId) ?? []), { kind: 'sale', date: won.lastSale?.date }]),
    lastVisit: last.visit ?? null,
    lastCall: last.call ?? null,
    lastText: last.text ?? null,
    lastActivity: lastActivityOf({ ...last, sale: won.lastSale?.date }),
  };
}

/**
 * Did this agency do anything with us that the list shows? Empty rows are left out of the answer.
 * A last activity counts too: a Matrix C or L, or a call_followup, is in none of the counts, and an
 * agency left out would read as never contacted.
 */
export function hasAnyFigure(f: MasterFigures): boolean {
  return f.dealsWon > 0 || f.visitsWeMade > 0 || f.callsWeMade > 0 || f.theyVisitedUs > 0 || f.customersBrought > 0
    || !!f.lastActivity;
}

// ── The agency's own people and what each of them sold with us ─────────────

/** How a won deal was tied to a person at the agency. */
export type StaffSaleBasis = 'linked' | 'name';

export const STAFF_SALES_BASIS =
  'A won deal is put to a person when the deal names them: picked from this agency\'s staff on the deal (linked), '
  + 'or typed as the agent\'s name exactly as it is written here (by name). A deal that names nobody is put to nobody.';

/** Names compared the way a person would: case, spacing and a leading title do not make two people. */
export function personKey(name: string | null | undefined): string {
  return String(name ?? '')
    .toLowerCase()
    .replace(/^(mr|mrs|ms|miss|khun|k)(\.\s*|\s+)/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** One won deal put to a person: what they sold, where, and when. */
export interface StaffSaleItem {
  project: string | null;
  unit: string | null;
  units: number;
  date: string | null;
  basis: StaffSaleBasis;
}

export interface StaffSales {
  units: number;
  deals: number;
  projects: string[];
  lastSale: LastSale | null;
  /** The deals themselves, newest first (an undated one last) - "which units". */
  items: StaffSaleItem[];
  /** 'linked' when every deal was picked from the staff list; 'name' when any was matched by name. */
  basis: StaffSaleBasis | null;
}

/**
 * Units each of the agency's people sold with us (owner, 2026-12-10: "see which units him sold
 * with us").
 *
 * A deal carries the agent two ways (`Booking.agencyStaffId`, `Booking.agentName`): the deal form
 * picks the person from this agency's staff, or the name is typed. A linked deal belongs to that
 * person whatever the name says. An unlinked one is matched by name to exactly one person here;
 * a name two people share is matched to neither, and a name nobody here has is listed apart as
 * `unmatched` - never guessed onto somebody.
 */
export function staffSalesOf(
  staff: readonly { id: string; name: string }[],
  wonDeals: readonly WonDealRow[],
): { byStaff: Record<string, StaffSales>; unmatched: { name: string; units: number; deals: number }[] } {
  const ids = new Set(staff.map((s) => s.id));
  const byName = new Map<string, string[]>();
  for (const s of staff) {
    const k = personKey(s.name);
    if (!k) continue;
    byName.set(k, [...(byName.get(k) ?? []), s.id]);
  }
  const dealsOf = new Map<string, { deal: WonDealRow; basis: StaffSaleBasis }[]>();
  const unmatched = new Map<string, { name: string; units: number; deals: number }>();
  for (const d of wonDeals) {
    let who: string | null = null;
    let basis: StaffSaleBasis = 'linked';
    if (d.agencyStaffId && ids.has(d.agencyStaffId)) who = d.agencyStaffId;
    else {
      const k = personKey(d.agentName);
      const hits = k ? byName.get(k) ?? [] : [];
      if (hits.length === 1) { who = hits[0]; basis = 'name'; }
      else if (k && hits.length === 0) {
        const u = unmatched.get(k) ?? { name: String(d.agentName).trim(), units: 0, deals: 0 };
        u.units += d.unitCount ?? 1;
        u.deals += 1;
        unmatched.set(k, u);
      }
    }
    if (!who) continue;
    dealsOf.set(who, [...(dealsOf.get(who) ?? []), { deal: d, basis }]);
  }
  const byStaff: Record<string, StaffSales> = {};
  for (const s of staff) {
    const mine = dealsOf.get(s.id) ?? [];
    const f = wonDealFigures(mine.map((m) => m.deal));
    const items: StaffSaleItem[] = mine
      .map((m) => ({
        project: dealProjectName(m.deal),
        unit: (m.deal.unit ?? '').trim() || null,
        units: m.deal.unitCount ?? 1,
        date: saleDateOf(m.deal)?.date ?? null,
        basis: m.basis,
      }))
      .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    byStaff[s.id] = {
      units: f.unitsSold,
      deals: f.dealsWon,
      projects: f.projects,
      lastSale: f.lastSale,
      items,
      basis: !mine.length ? null : mine.some((m) => m.basis === 'name') ? 'name' : 'linked',
    };
  }
  return { byStaff, unmatched: [...unmatched.values()].sort((a, b) => b.units - a.units) };
}

/**
 * Does any deal of this agency name a person at all? When none does, a person's "0 units" would be
 * a guess - the page says "Not recorded" instead.
 */
export const agentNamedWhere = (agencyId: string): Prisma.BookingWhereInput => ({
  agencyId,
  deletedAt: null,
  OR: [{ agencyStaffId: { not: null } }, { AND: [{ agentName: { not: null } }, { agentName: { not: '' } }] }],
});
