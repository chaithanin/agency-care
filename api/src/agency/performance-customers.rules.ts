import { phoneKeys } from '../calling/agency-phone-match.rules';
import { broughtACustomer } from '../common/agency-brought';
import {
  SOURCE_ORDER, agencyPhoneKeys, broughtAppointments, furthestStageOf, mergeRecords,
  type BroughtSource, type BroughtStage, type FurthestStage, type MergeRecord,
} from './customers-brought.rules';
import { buildPerformanceTable, agenciesWithoutSales, type PerformanceRow, type PerformanceTable } from './agency-performance.rules';

/**
 * Agencies -> Performance counts CUSTOMERS (owner, 2026-12-26).
 *
 * The owner sent the Performance tab with "Agency brought customers, not sold" on and said the data
 * was not correct: the numbers per year were wrong. A cell counted every DEAL the agency introduced -
 * cancelled ones too, Venio imports dated by the day they were expected to close - in a list named
 * "brought customers", while the agency page's Customers Brought tab counts customers. Their answers
 * (AskUserQuestion, 2026-12-26):
 *
 *   - a year cell is the customers the agency brought, each customer once, counted as the Customers
 *     Brought tab counts them (customers-brought.rules.ts), in the year the agency FIRST brought them;
 *   - for the whole table, not only under the filter, so a number means the same thing either way;
 *   - a customer is SOLD once one of their deals is at Booking or a later stage (Booking, Deposit,
 *     Contract, Transfer, Completed) - on this tab: the "not sold" list and the Sold units column.
 *
 * Nothing here joins customers a new way: `mergeRecords` is the Customers Brought tab's own merge, per
 * agency, over the same four sources. What is this tab's own is the YEAR, and the dates it is read from
 * (`broughtAt` below), because the tab shows no year and a few of its dates are an import's.
 */

// ── what counts as sold ─────────────────────────────────────────────────────

/** The stage the owner named: Booking and every stage after it on the deal board. */
export const SOLD_FROM_STAGE = 'booking';

/**
 * The deal stages that count as sold on this tab: a won stage, and every stage from Booking on that is
 * not a lost one - by the deal board's own order, so a stage an admin adds after Booking counts too.
 * Reservation and Booking Request come before Booking and do not. With no Booking stage at all, only
 * the won stages count, as before.
 */
export function soldStageKeys(stages: readonly BroughtStage[]): Set<string> {
  const booking = stages.find((s) => s.key === SOLD_FROM_STAGE);
  const from = booking?.sortOrder;
  return new Set(stages.filter((s) => s.isWon || (!!booking && from != null && !s.isLost && (s.sortOrder ?? -Infinity) >= from)).map((s) => s.key));
}

// ── the records, as this tab reads them ─────────────────────────────────────

type When = Date | string | null | undefined;

const IMPORT_SOURCES = new Set(['excel_import', 'venio_import']);
/**
 * An imported record's `createdAt` is the day of the import, not the day the customer came. A deal
 * from Venio is one by its Venio number or source as well, for the imports made before the import
 * tags existed.
 */
const imported = (r: { importedAt?: When; dataSource?: string | null; source?: string | null; venioDealNo?: string | null }) =>
  r.importedAt != null || IMPORT_SOURCES.has(String(r.dataSource ?? '')) || r.source === 'venio' || !!r.venioDealNo;

const toTime = (v: When): number | null => {
  if (v == null || v === '') return null;
  const t = (v instanceof Date ? v : new Date(v)).getTime();
  return Number.isNaN(t) ? null : t;
};

/** The day in Bangkok, YYYY-MM-DD: a customer brought at 01:00 on 1 January is that year's. */
export const bangkokDay = (t: number): string => new Date(t + 7 * 3600_000).toISOString().slice(0, 10);

export interface PerfLead {
  id: string;
  name: string;
  phone?: string | null;
  mobile?: string | null;
  agencyId?: string | null;
  ownerIds?: string[] | null;
  closerIds?: string[] | null;
  /** A typed owner's name (an imported Venio seller), when no owner is linked. */
  ownerName?: string | null;
  interestedProjects?: string[] | null;
  createdAt?: When;
  originalCreatedAt?: When;
  importedAt?: When;
  dataSource?: string | null;
}

export interface PerfVisit {
  id: string;
  agencyId?: string | null;
  broughtCustomer?: string | null;
  visitAt: When;
  customerName?: string | null;
  customerPhone?: string | null;
  leadId?: string | null;
  appointmentId?: string | null;
  saleId?: string | null;
  saleIds?: string[] | null;
  closerId?: string | null;
  interestedProjects?: string[] | null;
  visitProjectIds?: string[] | null;
  projectId?: string | null;
}

export interface PerfAppointment {
  id: string;
  agencyId?: string | null;
  status: string;
  bringsCustomer?: string | null;
  startTime?: When;
  apptDate?: When;
  customerName?: string | null;
  leadId?: string | null;
  saleId?: string | null;
  closerId?: string | null;
  coSaleIds?: string[] | null;
  projectId?: string | null;
  projectName?: string | null;
}

export interface PerfDeal {
  id: string;
  agencyId?: string | null;
  status: string;
  leadId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  agentPhone?: string | null;
  unitCount?: number | null;
  createdAt?: When;
  originalCreatedAt?: When;
  importedAt?: When;
  dataSource?: string | null;
  /** 'venio' for a deal from Venio (the data's origin, not the customer's source). */
  source?: string | null;
  venioDealNo?: string | null;
  stageChangedAt?: When;
  soldAt?: When;
  bookingDate?: When;
  /** The Venio mirror's expected close date, for an import that recorded no deal date. */
  expectedCloseDate?: When;
  /** The project's name: the linked project's, else the typed one. */
  project?: string | null;
  unit?: string | null;
  bookingNo?: string | null;
  dealName?: string | null;
  saleId?: string | null;
  closerId?: string | null;
  importedSellerName?: string | null;
}

export interface PerfAgency {
  id: string;
  name: string;
  code?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
}

/**
 * When a record says the agency brought the customer, for the year.
 *
 *   lead          its original registration date; a lead made in this system, its creation. An imported
 *                 lead with no original date has none here - its creation is the import's day, and
 *                 counting it would pile years of history into the year of the import
 *   office visit  the visit
 *   appointment   its start, else its day
 *   deal          its original creation date; a deal made in this system, its creation. An imported deal:
 *                 its deal date, else (Venio, which recorded none) the day it was expected to close - a
 *                 PROXY, said on the page, as the report did before - else none
 *
 * `proxy` marks the expected close date, so the page can say how many customers it placed that way.
 */
export function broughtAt(kind: BroughtSource, r: PerfLead | PerfVisit | PerfAppointment | PerfDeal): { t: number | null; proxy: boolean } {
  if (kind === 'lead') {
    const l = r as PerfLead;
    return { t: toTime(l.originalCreatedAt) ?? (imported(l) ? null : toTime(l.createdAt)), proxy: false };
  }
  if (kind === 'office_visit') return { t: toTime((r as PerfVisit).visitAt), proxy: false };
  if (kind === 'appointment') {
    const a = r as PerfAppointment;
    return { t: toTime(a.startTime) ?? toTime(a.apptDate), proxy: false };
  }
  const d = r as PerfDeal;
  const original = toTime(d.originalCreatedAt);
  if (original != null) return { t: original, proxy: false };
  if (!imported(d)) return { t: toTime(d.createdAt), proxy: false };
  const booked = toTime(d.bookingDate);
  if (booked != null) return { t: booked, proxy: false };
  const expected = toTime(d.expectedCloseDate);
  return { t: expected, proxy: expected != null };
}

// ── one customer of one agency ──────────────────────────────────────────────

export interface PerfSoldDeal { units: number; project: string | null }

export interface PerfCustomer {
  agencyId: string;
  name: string;
  /** The customer's number (the lead's, else the latest record's) - never the agency's own. */
  phone: string | null;
  leadId: string | null;
  /** When the agency first brought them, and that day in Bangkok. Null: no record carries a date. */
  firstAt: number | null;
  day: string | null;
  /** The first date is a Venio expected close date. */
  byProxy: boolean;
  sources: BroughtSource[];
  officeVisits: number;
  appointments: number;
  deals: number;
  furthestStage: FurthestStage | null;
  /** Their deals at Booking or later, with the units on each. */
  soldDeals: PerfSoldDeal[];
  /** Every project their records name: deals, the lead's and the visits' interests, the projects visited or met about. */
  projects: string[];
  /** What the search reads, lower case: the names on the records, the units, booking numbers, deal names, projects. */
  texts: string[];
  /** Ids that are this customer's seller: the lead's owners (employee ids, a few user ids), the sale on a deal, visit or appointment (user ids). */
  sellerIds: string[];
  /** The seller's name on an imported deal or lead whose seller never resolved to a person, lower case. */
  importedSellers: string[];
  /** Ids that are this customer's closer: the lead's closers, the closer on a deal, visit or appointment. */
  closerIds: string[];
  /**
   * Who the customer's seller is, for the list behind a row - as the Customers Brought tab says it:
   * the lead's owners, else its typed owner, else the sale on the latest deal, visit or appointment.
   */
  sellerRef: { employeeIds: string[] } | { name: string } | { userId: string } | null;
}

export interface PerformanceCustomersInput {
  agencies: readonly PerfAgency[];
  /** Phone numbers of each agency's staff. */
  staffPhones: ReadonlyMap<string, readonly (string | null | undefined)[]>;
  /** Leads registered to an agency, and every lead a visit, appointment or deal below names. */
  leads: readonly PerfLead[];
  /** Office visits with an agency where it brought a customer. */
  visits: readonly PerfVisit[];
  /** Attended appointments with an agency (`ATTENDED_APPOINTMENT_STATUSES`). */
  appointments: readonly PerfAppointment[];
  /** Every live office visit that carries an appointment's id, whatever its answer - the door's answer decides. */
  arrivalVisits: readonly { appointmentId: string | null; agencyId?: string | null; broughtCustomer?: string | null }[];
  /** Deals with an agency, not deleted. */
  deals: readonly PerfDeal[];
  stages: readonly BroughtStage[];
  /** Project names by id, for the visits and appointments that name a project by id. */
  projectNames: ReadonlyMap<string, string>;
}

const clean = (s: string | null | undefined): string | null => {
  const t = (s ?? '').trim();
  return t || null;
};
const uniq = <T>(xs: readonly (T | null | undefined)[]): T[] => [...new Set(xs.filter((x): x is T => x != null && x !== ''))];

interface Rec extends MergeRecord {
  t: number | null;
  proxy: boolean;
  /**
   * Latest first when picking the latest record's name, number or seller - by the Customers Brought
   * tab's own dates (a deal's last stage change or sale), so the two name a customer the same way.
   */
  order: number;
  name: string | null;
  phones: string[];
  lead?: PerfLead;
  visit?: PerfVisit & { appointmentId?: string | null };
  appointment?: PerfAppointment;
  deal?: PerfDeal;
}

/**
 * Every customer of every agency, one each per agency - the Customers Brought tab's rows, for all the
 * agencies at once, with what this tab filters and counts on. A customer two agencies brought is a row
 * of each, as on their two Customers Brought tabs.
 */
export function performanceCustomers(input: PerformanceCustomersInput): PerfCustomer[] {
  const leadById = new Map(input.leads.map((l) => [l.id, l]));
  const sold = soldStageKeys(input.stages);
  const visitByAppointment = new Map(input.arrivalVisits.filter((v) => v.appointmentId).map((v) => [v.appointmentId as string, v]));
  const by = <T extends { agencyId?: string | null }>(rows: readonly T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) {
      if (!r.agencyId) continue;
      const list = m.get(r.agencyId);
      if (list) list.push(r); else m.set(r.agencyId, [r]);
    }
    return m;
  };
  const leadsBy = by(input.leads);
  const visitsBy = by(input.visits.filter((v) => broughtACustomer(v)));
  const counted = new Set(broughtAppointments(input.appointments, visitByAppointment).map((a) => a.id));
  const apptsBy = by(input.appointments.filter((a) => counted.has(a.id)));
  const dealsBy = by(input.deals);
  const projectOf = (id?: string | null) => (id ? input.projectNames.get(id) ?? null : null);

  const out: PerfCustomer[] = [];
  for (const agency of input.agencies) {
    const leads = leadsBy.get(agency.id) ?? [];
    const visits = visitsBy.get(agency.id) ?? [];
    const appts = apptsBy.get(agency.id) ?? [];
    const deals = dealsBy.get(agency.id) ?? [];
    if (!leads.length && !visits.length && !appts.length && !deals.length) continue;
    // the agency's own numbers, its staff's and its deals' agents' are never a customer's
    const agencyKeys = agencyPhoneKeys([agency.phone, agency.whatsapp, ...(input.staffPhones.get(agency.id) ?? []), ...deals.map((d) => d.agentPhone)]);
    const phonesOf = (raws: (string | null | undefined)[]) => {
      const phones: string[] = [];
      const keys = new Set<string>();
      for (const raw of raws) {
        const ks = phoneKeys(raw).filter((k) => !agencyKeys.has(k));
        if (!ks.length) continue;
        phones.push(String(raw).trim());
        for (const k of ks) keys.add(k);
      }
      return { phones, keys: [...keys] };
    };

    const recs: Rec[] = [];
    for (const l of leads) {
      const ph = phonesOf([l.mobile, l.phone]);
      const at = broughtAt('lead', l);
      const order = toTime(l.originalCreatedAt) ?? toTime(l.createdAt) ?? -Infinity;
      recs.push({ kind: 'lead', id: l.id, leadId: l.id, keys: ph.keys, phones: ph.phones, name: clean(l.name), ...at, order, lead: l });
    }
    for (const v of visits) {
      // a visit an appointment's arrival made carries the appointment's contact, often the agent's
      const ph = v.appointmentId ? { phones: [], keys: [] } : phonesOf([v.customerPhone]);
      const at = broughtAt('office_visit', v);
      recs.push({ kind: 'office_visit', id: v.id, leadId: v.leadId ?? null, keys: ph.keys, phones: ph.phones, name: clean(v.customerName), ...at, order: at.t ?? -Infinity, visit: v });
    }
    for (const a of appts) {
      const at = broughtAt('appointment', a);
      recs.push({ kind: 'appointment', id: a.id, leadId: a.leadId ?? null, keys: [], phones: [], name: clean(a.customerName), ...at, order: at.t ?? -Infinity, appointment: a });
    }
    for (const d of deals) {
      const ph = phonesOf([d.customerPhone]);
      const at = broughtAt('deal', d);
      const order = Math.max(...[toTime(d.originalCreatedAt) ?? toTime(d.createdAt), toTime(d.stageChangedAt), toTime(d.soldAt)].map((x) => x ?? -Infinity));
      recs.push({ kind: 'deal', id: d.id, leadId: d.leadId ?? null, keys: ph.keys, phones: ph.phones, name: clean(d.customerName), ...at, order, deal: d });
    }

    for (const group of mergeRecords(recs)) {
      const members = group.map((i) => recs[i]).sort((a, b) => b.order - a.order);
      const leadId = members.find((m) => m.leadId)?.leadId ?? null;
      const lead = leadId ? leadById.get(leadId) ?? null : null;
      const myDeals = members.filter((m) => m.deal).map((m) => m.deal!);
      const myVisits = members.filter((m) => m.visit).map((m) => m.visit!);
      const myAppts = members.filter((m) => m.appointment).map((m) => m.appointment!);

      // the first date, and whether it is a proxy
      let first: { t: number; proxy: boolean } | null = null;
      for (const m of members) {
        if (m.t == null) continue;
        if (!first || m.t < first.t || (m.t === first.t && !m.proxy)) first = { t: m.t, proxy: m.proxy };
      }

      const leadPhones = lead ? phonesOf([lead.mobile, lead.phone]).phones : [];
      const name = clean(lead?.name) ?? members.map((m) => m.name).find((n) => !!n) ?? 'Name not recorded';
      const projects = uniq([
        ...myDeals.map((d) => clean(d.project)),
        ...(lead?.interestedProjects ?? []).map(clean),
        ...myVisits.flatMap((v) => [...(v.interestedProjects ?? []).map(clean), ...(v.visitProjectIds ?? []).map(projectOf), projectOf(v.projectId)]),
        ...myAppts.flatMap((a) => [projectOf(a.projectId), clean(a.projectName)]),
      ]);
      const texts = uniq([
        name, ...members.map((m) => m.name),
        ...myDeals.flatMap((d) => [clean(d.unit), clean(d.bookingNo), clean(d.dealName)]),
        ...projects,
      ]).map((s) => s.toLowerCase());

      let sellerRef: PerfCustomer['sellerRef'] = null;
      const owners = uniq(lead?.ownerIds ?? []);
      if (owners.length) sellerRef = { employeeIds: owners };
      else if (clean(lead?.ownerName)) sellerRef = { name: clean(lead?.ownerName)! };
      else {
        const sale = myDeals.find((d) => d.saleId)?.saleId ?? myVisits.find((v) => v.saleId)?.saleId ?? myAppts.find((a) => a.saleId)?.saleId;
        if (sale) sellerRef = { userId: sale };
      }

      out.push({
        agencyId: agency.id,
        name,
        phone: leadPhones[0] ?? members.flatMap((m) => m.phones)[0] ?? null,
        leadId,
        firstAt: first?.t ?? null,
        day: first ? bangkokDay(first.t) : null,
        byProxy: !!first?.proxy,
        sources: SOURCE_ORDER.filter((s) => members.some((m) => m.kind === s)),
        officeVisits: myVisits.length,
        appointments: myAppts.length,
        deals: myDeals.length,
        furthestStage: furthestStageOf(myDeals, input.stages),
        soldDeals: myDeals.filter((d) => sold.has(d.status)).map((d) => ({ units: Math.max(1, Number(d.unitCount ?? 1) || 1), project: clean(d.project) })),
        projects,
        texts,
        sellerIds: uniq([
          ...owners,
          ...myDeals.map((d) => d.saleId), ...myVisits.flatMap((v) => [v.saleId, ...(v.saleIds ?? [])]),
          ...myAppts.flatMap((a) => [a.saleId, ...(a.coSaleIds ?? [])]),
        ]),
        importedSellers: uniq([
          ...myDeals.filter((d) => !d.saleId).map((d) => clean(d.importedSellerName)),
          owners.length ? null : clean(lead?.ownerName),
        ].map((n) => n?.toLowerCase())),
        closerIds: uniq([...(lead?.closerIds ?? []), ...myDeals.map((d) => d.closerId), ...myVisits.map((v) => v.closerId), ...myAppts.map((a) => a.closerId)]),
        sellerRef,
      });
    }
  }
  return out;
}

// ── the filters ─────────────────────────────────────────────────────────────

export interface PerfSeller { employeeId: string; userId: string | null; name: string }
export type PerfRole = 'seller' | 'closer' | 'both';

export interface PerformanceFilter {
  /** A project's name, as the picker lists it. */
  project?: string | null;
  /** The search, as `performanceSearchWords` reads it. */
  words?: readonly string[];
  seller?: PerfSeller | null;
  role?: PerfRole;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Is this customer in the selection?
 *
 *   project  one of their records names it (a deal's project, an interest, a project visited or met about)
 *   search   every word is somewhere: the agency's name or code, or the customer's names, units, booking
 *            numbers, deal names and projects - as the report searched its deals
 *   seller   the person is the customer's seller: an owner of the lead, the sale on a deal, visit or
 *            appointment, or the seller's name on an imported deal; as the closer, a closer on any of
 *            them; both, either - one customer once
 */
export function customerPasses(c: PerfCustomer, agency: Pick<PerfAgency, 'name' | 'code'>, f: PerformanceFilter): boolean {
  const project = (f.project ?? '').trim();
  if (project && !c.projects.some((p) => same(p, project))) return false;
  const words = (f.words ?? []).map((w) => w.toLowerCase());
  if (words.length) {
    const agencyText = `${agency.name ?? ''} ${agency.code ?? ''}`.toLowerCase();
    if (!words.every((w) => agencyText.includes(w) || c.texts.some((t) => t.includes(w)))) return false;
  }
  if (f.seller) {
    const ids = [f.seller.employeeId, f.seller.userId].filter((x): x is string => !!x);
    const sells = ids.some((id) => c.sellerIds.includes(id)) || c.importedSellers.includes(f.seller.name.trim().toLowerCase());
    const closes = ids.some((id) => c.closerIds.includes(id));
    const role = f.role ?? 'seller';
    if (role === 'seller' ? !sells : role === 'closer' ? !closes : !(sells || closes)) return false;
  }
  return true;
}

/** Their sold deals under the selection: with a project picked, only the deals in that project. */
export function soldDealsOf(c: PerfCustomer, f: PerformanceFilter): PerfSoldDeal[] {
  const project = (f.project ?? '').trim();
  return project ? c.soldDeals.filter((d) => !!d.project && same(d.project, project)) : c.soldDeals;
}

// ── the table ───────────────────────────────────────────────────────────────

export interface PerformanceView {
  table: PerformanceTable;
  /** Sold customers, deals and units per agency, among the customers counted. */
  soldBy: Map<string, { customers: number; deals: number; units: number }>;
  soldTotal: { customers: number; deals: number; units: number };
  /** Under "not sold": agencies left out because their only sold customer has no date or a future one. */
  leftOut: number;
  /** The customers counted, for the list behind a row. */
  counted: PerfCustomer[];
}

/**
 * The table of `customers` under a selection - built by the report's own `buildPerformanceTable`, so the
 * columns, the Grand Total and the picker's years follow the rules they always did.
 *
 *   undated   customers no record of which carries a date: in no year column, said on the page
 *   future    customers first brought after today (an expected close date ahead): the same
 *   byProxy   customers placed by a Venio expected close date, in a column
 *
 * Sold is a part of brought: the sold units of a row are those of the customers counted in it,
 * whenever the deal was made. "Not sold" (`soldFilter`) keeps the agencies none of whose customers in
 * the selection is sold; one whose only sold customer is undated or future is left out and counted.
 */
export function performanceView(
  customers: readonly PerfCustomer[],
  agencies: ReadonlyMap<string, Pick<PerfAgency, 'name' | 'code'>>,
  f: PerformanceFilter,
  selectedYears: readonly number[],
  today: string,
  soldFilter: 'none' | null = null,
): PerformanceView {
  const passing = customers.filter((c) => {
    const a = agencies.get(c.agencyId);
    return !!a && customerPasses(c, a, f);
  });
  let undated = 0;
  let future = 0;
  const counts = new Map<string, number>();
  const dated: PerfCustomer[] = [];
  for (const c of passing) {
    if (!c.day) { undated += 1; continue; }
    if (c.day > today) { future += 1; continue; }
    dated.push(c);
    const key = `${c.agencyId}\u0000${c.day.slice(0, 4)}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const rows: PerformanceRow[] = [...counts].map(([key, n]) => {
    const [agencyId, year] = key.split('\u0000');
    return { agencyId, agencyName: agencies.get(agencyId)?.name ?? null, year: Number(year), deals: n };
  });
  const wanted = new Set(selectedYears.length ? selectedYears : dated.map((c) => Number(c.day!.slice(0, 4))));
  const inColumns = dated.filter((c) => wanted.has(Number(c.day!.slice(0, 4))));
  const byProxy = inColumns.filter((c) => c.byProxy).length;
  let table = buildPerformanceTable(rows, undated, selectedYears, byProxy, future);

  const soldBy = new Map<string, { customers: number; deals: number; units: number }>();
  for (const c of inColumns) {
    const deals = soldDealsOf(c, f);
    if (!deals.length) continue;
    const s = soldBy.get(c.agencyId) ?? { customers: 0, deals: 0, units: 0 };
    s.customers += 1;
    s.deals += deals.length;
    s.units += deals.reduce((n, d) => n + d.units, 0);
    soldBy.set(c.agencyId, s);
  }

  let leftOut = 0;
  let counted = inColumns;
  if (soldFilter === 'none') {
    const soldOutside = new Set(passing.filter((c) => (!c.day || c.day > today) && soldDealsOf(c, f).length).map((c) => c.agencyId));
    const filtered = agenciesWithoutSales(table, new Set(soldBy.keys()), soldOutside);
    table = filtered.table;
    leftOut = filtered.leftOut;
    const listed = new Set(table.agencies.map((a) => a.agencyId));
    counted = inColumns.filter((c) => listed.has(c.agencyId));
    for (const id of [...soldBy.keys()]) if (!listed.has(id)) soldBy.delete(id);
  }
  const soldTotal = { customers: 0, deals: 0, units: 0 };
  for (const s of soldBy.values()) { soldTotal.customers += s.customers; soldTotal.deals += s.deals; soldTotal.units += s.units; }
  return { table, soldBy, soldTotal, leftOut, counted };
}
