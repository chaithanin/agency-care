import type { Prisma } from '@prisma/client';
import { splitValues, type DealKindFields } from '../deals/deal-kind';
import { bangkokToday } from '../common/day-range';
import { theyVisitedUsCount } from './relationship.rules';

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
  agencyStaffId?: string | null;
  agentName?: string | null;
}

/** Which of a won deal's dates was read as the day it was sold. */
export type SaleDateBasis = 'sold' | 'contract' | 'booking';

export const SALE_DATE_BASIS =
  'The day a won deal was sold: the day "Create Sold Deal" was done, else its contract date, else its booking date. '
  + 'A won deal with none of the three is counted in the units but cannot be the last sale.';

/** A `@db.Date` column comes back as UTC midnight; its calendar day is the UTC one. */
const dateOnly = (v: Date | string): string => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);

/**
 * The day a won deal was sold, and which date said so (SALE_DATE_BASIS). `soldAt` is an instant,
 * so its day is Bangkok's; the other two are calendar dates already. Null when none was recorded -
 * never today, never the day the row was imported.
 */
export function saleDateOf(d: WonDealRow): { date: string; basis: SaleDateBasis } | null {
  if (d.soldAt) {
    const at = d.soldAt instanceof Date ? d.soldAt : new Date(d.soldAt);
    if (!Number.isNaN(at.getTime())) return { date: bangkokToday(at), basis: 'sold' };
  }
  if (d.contractDate) return { date: dateOnly(d.contractDate), basis: 'contract' };
  if (d.bookingDate) return { date: dateOnly(d.bookingDate), basis: 'booking' };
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

/** One agency's row on the Master Agency list. Zeros are real answers: nothing was recorded. */
export interface MasterFigures extends WonDealFigures {
  visitsWeMade: number;
  lastVisitWeMade: string | null;
  callsWeMade: number;
  callTextActivities: number;
  phoneCalls: number;
  theyVisitedUs: number;
  customersBrought: number;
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
  return {
    ...wonDealFigures(inp.wonDeals.get(agencyId) ?? []),
    visitsWeMade: inp.visitsWeMade.get(agencyId) ?? 0,
    lastVisitWeMade: inp.lastVisitWeMade.get(agencyId) ?? null,
    callsWeMade: callText + phone,
    callTextActivities: callText,
    phoneCalls: phone,
    theyVisitedUs: visited.total,
    customersBrought: inp.customersBrought.get(agencyId) ?? 0,
  };
}

/** Did this agency do anything with us that the list shows? Empty rows are left out of the answer. */
export function hasAnyFigure(f: MasterFigures): boolean {
  return f.dealsWon > 0 || f.visitsWeMade > 0 || f.callsWeMade > 0 || f.theyVisitedUs > 0 || f.customersBrought > 0;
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
