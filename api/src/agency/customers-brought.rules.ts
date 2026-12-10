import { phoneKeys } from '../calling/agency-phone-match.rules';
import { BROUGHT_CUSTOMER_BASIS, broughtACustomer } from '../common/agency-brought';
import { leadInSight, type Sight } from '../common/customer-sight';
import { splitValues, type DealKindFields } from '../deals/deal-kind';
import { ATTENDED_APPOINTMENT_STATUSES, theyVisitedUsCount } from './relationship.rules';

/**
 * "Customers Brought" on the agency page (owner, 2026-12-10: "every customer this agency has ever
 * brought to us").
 *
 * Nothing here counts anything a new way. The four sources are the ones the rest of the agency page
 * already counts with:
 *
 *   lead          a customer lead registered to the agency (`CustomerLead.agencyId`) - the same rows
 *                 `relationship()` and the Master Agency list count as "customers brought"
 *   office_visit  an office visit where "Did the agency bring a customer?" was answered yes
 *                 (`broughtACustomer`, common/agency-brought.ts)
 *   appointment   an appointment with the agency that the customer attended
 *                 (ATTENDED_APPOINTMENT_STATUSES, relationship.rules) and that brought a customer
 *   deal          a deal with the agency, not deleted, any stage; won by the deal stage's `isWon`
 *
 * What is new is only the joining of the four into one row per customer, by `mergeRecords` below:
 * a record's own link first, then the lead id, then the phone number - never the name alone.
 */

export type BroughtSource = 'lead' | 'office_visit' | 'appointment' | 'deal';

export const SOURCE_ORDER: readonly BroughtSource[] = ['lead', 'office_visit', 'appointment', 'deal'];

export const ANOTHER_SELLERS_CUSTOMER = "Another seller's customer";

type When = Date | string | null | undefined;

export interface BroughtLead {
  id: string;
  name: string;
  phone?: string | null;
  mobile?: string | null;
  agencyId?: string | null;
  ownerIds?: string[] | null;
  closerIds?: string[] | null;
  teamId?: string | null;
  ownerName?: string | null;
  primaryType?: string | null;
  status?: string | null;
  createdAt?: When;
  originalCreatedAt?: When;
}

export interface BroughtVisit {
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
  createdById?: string | null;
}

export interface BroughtAppointment {
  id: string;
  status: string;
  bringsCustomer?: string | null;
  startTime?: When;
  apptDate?: When;
  customerName?: string | null;
  leadId?: string | null;
  saleId?: string | null;
  closerId?: string | null;
  coSaleIds?: string[] | null;
  createdById?: string | null;
}

export interface BroughtDeal extends DealKindFields {
  id: string;
  status: string;
  leadId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  agentPhone?: string | null;
  unitCount?: number | null;
  createdAt?: When;
  originalCreatedAt?: When;
  stageChangedAt?: When;
  soldAt?: When;
  saleId?: string | null;
  closerId?: string | null;
  createdById?: string | null;
}

export interface BroughtStage {
  key: string;
  label: string;
  sortOrder?: number | null;
  isWon: boolean;
  isLost: boolean;
}

export interface SellerRef {
  employeeId?: string | null;
  userId?: string | null;
  name: string;
}

export interface FurthestStage {
  key: string;
  label: string;
  won: boolean;
  lost: boolean;
}

export interface CustomerBroughtRow {
  /** A key for the list only. Never a lead id: a masked row must not carry one. */
  key: string;
  name: string;
  /** Blank for another seller's customer. */
  phone: string | null;
  firstBroughtAt: string | null;
  lastActivityAt: string | null;
  officeVisits: number;
  appointments: number;
  deals: {
    count: number;
    open: number;
    won: number;
    lost: number;
    furthestStage: FurthestStage | null;
    wonUnits: number;
    salesValue: number;
    rentalValue: number;
    rentalDeals: number;
  };
  /** The customer lead, when there is one - its state, never its id when the row is masked. */
  lead: { primaryType: string | null; status: string | null; registeredHere: boolean } | null;
  /** For the link to the customer. Null when there is no lead or the row is masked. */
  leadId: string | null;
  sellers: SellerRef[];
  /** Where `sellers` came from: the lead's owners, else the sale on the latest deal, visit or appointment. */
  sellerBasis: 'lead_owner' | 'deal_sale' | 'visit_sale' | 'appointment_sale' | null;
  sources: BroughtSource[];
  masked: boolean;
  maskedLabel: string | null;
}

export interface CustomersBroughtTotals {
  customers: number;
  /** Leads registered to the agency - the same figure as "Customers brought" in History with us. */
  leadsRegistered: number;
  /** Arrivals: office visits plus attended appointments without an office visit of their own. */
  visits: number;
  officeVisits: number;
  appointments: number;
  deals: number;
  wonDeals: number;
  wonUnits: number;
  salesValue: number;
  rentalValue: number;
  rentalDeals: number;
  /** Rows shown as another seller's customer. */
  masked: number;
}

export const CUSTOMERS_BROUGHT_BASIS = {
  customers:
    'One row per customer, joined across leads, office visits, appointments and deals: an appointment and the office visit '
    + 'its arrival made are one customer; then records with the same lead; then the same phone number. A phone shared by two '
    + 'different leads joins neither. Never joined by name alone, so one person written two ways can show twice.',
  leads: 'Customer leads registered to this agency - the "Customers brought" figure in History with us.',
  visits: BROUGHT_CUSTOMER_BASIS,
  appointments:
    'Appointments with this agency that the customer attended (checked in or completed) and that brought a customer. '
    + 'When the arrival made an office visit, that visit\'s answer decides. One arrival can show under both visits and '
    + 'appointments; the visits total counts it once.',
  deals:
    'Deals with this agency, any stage, deleted deals left out. Furthest stage: a won stage first, then the furthest open '
    + 'stage on the deal board, then a lost one. Won units count only won deals, a deal counting its number of units; sale '
    + 'and rental values are kept apart.',
  dates:
    'First brought: the earliest of the lead\'s registration to this agency, an office visit, an attended appointment and a '
    + 'deal\'s creation. Last activity: the latest of those, and of a deal\'s last stage change or sale.',
  phones:
    'Phone numbers of the agency itself, its staff and the agents named on its deals are never read as a customer\'s, and '
    + 'neither is the contact number of an appointment, which is often the agent\'s.',
  privacy:
    'A customer outside your own customers (yours, your team\'s if you lead one, or on a deal you are on) shows its name and '
    + 'dates only, as "Another seller\'s customer": no phone and no link. A customer with no lead is yours when you are on one '
    + 'of its visits, appointments or deals. Managers see every customer in full.',
} as const;

// ── small helpers ───────────────────────────────────────────────────────────

const toTime = (v: When): number | null => {
  if (v == null || v === '') return null;
  const t = (v instanceof Date ? v : new Date(v)).getTime();
  return Number.isNaN(t) ? null : t;
};
const iso = (t: number | null): string | null => (t == null ? null : new Date(t).toISOString());
const minOf = (xs: (number | null)[]): number | null => {
  const ok = xs.filter((x): x is number => x != null);
  return ok.length ? Math.min(...ok) : null;
};
const maxOf = (xs: (number | null)[]): number | null => {
  const ok = xs.filter((x): x is number => x != null);
  return ok.length ? Math.max(...ok) : null;
};
const clean = (s: string | null | undefined): string | null => {
  const t = (s ?? '').trim();
  return t || null;
};
const uniq = <T>(xs: readonly (T | null | undefined)[]): T[] => [...new Set(xs.filter((x): x is T => x != null && x !== ''))];

/** Every phone key of the agency, its staff and its deals' agents: never a customer's number here. */
export function agencyPhoneKeys(raws: readonly (string | null | undefined)[]): Set<string> {
  const out = new Set<string>();
  for (const r of raws) for (const k of phoneKeys(r)) out.add(k);
  return out;
}

/** Appointments that count: attended, and brought a customer - by their own visit's answer when they have one. */
export function broughtAppointments(
  appointments: readonly BroughtAppointment[],
  visitByAppointment: ReadonlyMap<string, Pick<BroughtVisit, 'agencyId' | 'broughtCustomer'>>,
): BroughtAppointment[] {
  const attended = new Set<string>(ATTENDED_APPOINTMENT_STATUSES);
  return appointments.filter((a) => {
    if (!attended.has(a.status)) return false;
    const visit = visitByAppointment.get(a.id);
    // The door records what happened; the booking only what was expected (gallery.rules cleanArrival).
    return visit ? broughtACustomer(visit) : a.bringsCustomer === 'yes';
  });
}

// ── the merge ───────────────────────────────────────────────────────────────

interface Rec {
  kind: BroughtSource;
  id: string;
  leadId: string | null;
  name: string | null;
  /** Raw numbers that are the customer's (agency numbers removed), latest record first. */
  phones: string[];
  keys: string[];
  first: number | null;
  last: number | null;
  userIds: string[];
  visit?: BroughtVisit;
  appointment?: BroughtAppointment;
  deal?: BroughtDeal;
}

/** Groups of records, each knowing its lead; two groups with different leads refuse to join. */
class Customers {
  private parent: number[];
  private leadOf = new Map<number, string>();
  constructor(leads: readonly (string | null)[]) {
    this.parent = leads.map((_, i) => i);
    leads.forEach((l, i) => { if (l) this.leadOf.set(i, l); });
  }
  find(i: number): number {
    while (this.parent[i] !== i) { this.parent[i] = this.parent[this.parent[i]]; i = this.parent[i]; }
    return i;
  }
  lead(i: number): string | null {
    return this.leadOf.get(this.find(i)) ?? null;
  }
  /** Joins the two groups unless they are two different leads' customers. */
  join(a: number, b: number): boolean {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return true;
    const la = this.leadOf.get(ra);
    const lb = this.leadOf.get(rb);
    if (la && lb && la !== lb) return false;
    this.parent[rb] = ra;
    if (!la && lb) this.leadOf.set(ra, lb);
    return true;
  }
}

function customerPhones(raws: (string | null | undefined)[], agencyKeys: ReadonlySet<string>): { phones: string[]; keys: string[] } {
  const phones: string[] = [];
  const keys = new Set<string>();
  for (const raw of raws) {
    const ks = phoneKeys(raw).filter((k) => !agencyKeys.has(k));
    if (!ks.length) continue;
    phones.push(String(raw).trim());
    for (const k of ks) keys.add(k);
  }
  return { phones, keys: [...keys] };
}

/**
 * Which records are one customer. Returns groups of record indexes.
 *
 *   1. an appointment and the office visit its arrival made (`OfficeVisit.appointmentId`) - one arrival
 *   2. records that carry the same lead id
 *   3. records without a lead, by a shared phone number, among themselves
 *   4. such a group joins a lead's group when its numbers match exactly ONE lead's numbers; two or more
 *      is a number two customers share, so it joins neither
 *
 * Two groups with different lead ids are never joined, whatever their numbers. A record with neither a
 * lead nor a number is a row of its own. The name is never compared.
 */
/** As much of a record as the merge reads. */
export interface MergeRecord {
  kind: BroughtSource;
  id: string;
  leadId: string | null;
  /** Phone keys (`phoneKeys`), the agency's own numbers already removed. */
  keys: readonly string[];
  visit?: Pick<BroughtVisit, 'appointmentId'>;
}

export function mergeRecords(recs: readonly MergeRecord[]): number[][] {
  const c = new Customers(recs.map((r) => r.leadId ?? null));

  // 1. an arrival: the appointment and its visit (refused if they name two different leads)
  const apptIndex = new Map<string, number>();
  recs.forEach((r, i) => { if (r.kind === 'appointment') apptIndex.set(r.id, i); });
  recs.forEach((r, i) => {
    const a = r.kind === 'office_visit' && r.visit?.appointmentId ? apptIndex.get(r.visit.appointmentId) : undefined;
    if (a !== undefined) c.join(a, i);
  });

  // 2. the same lead
  const byLead = new Map<string, number>();
  recs.forEach((r, i) => {
    if (!r.leadId) return;
    const seen = byLead.get(r.leadId);
    if (seen === undefined) byLead.set(r.leadId, i);
    else c.join(seen, i);
  });

  // 3. groups without a lead, joined among themselves by a shared number
  const noLeadByKey = new Map<string, number>();
  recs.forEach((r, i) => {
    if (c.lead(i)) return;
    for (const k of r.keys) {
      const seen = noLeadByKey.get(k);
      if (seen === undefined) noLeadByKey.set(k, i);
      else c.join(seen, i);
    }
  });

  // 4. a group without a lead joins the ONE lead its numbers point to; two or more is no answer
  const leadsByKey = new Map<string, Set<number>>();
  const noLeadKeys = new Map<number, Set<string>>();
  recs.forEach((r, i) => {
    const g = c.find(i);
    if (c.lead(i)) {
      for (const k of r.keys) leadsByKey.set(k, (leadsByKey.get(k) ?? new Set<number>()).add(g));
    } else {
      const s = noLeadKeys.get(g) ?? new Set<string>();
      for (const k of r.keys) s.add(k);
      noLeadKeys.set(g, s);
    }
  });
  for (const [g, keys] of noLeadKeys) {
    const targets = new Set<number>();
    for (const k of keys) for (const t of leadsByKey.get(k) ?? []) targets.add(t);
    if (targets.size === 1) c.join([...targets][0], g);
  }

  const groups = new Map<number, number[]>();
  recs.forEach((_, i) => {
    const g = c.find(i);
    const list = groups.get(g);
    if (list) list.push(i);
    else groups.set(g, [i]);
  });
  return [...groups.values()];
}

// ── the rows ────────────────────────────────────────────────────────────────

export interface CustomersBroughtInput {
  agencyId: string;
  /** Leads registered to the agency, and every lead a visit, appointment or deal below names. */
  leads: readonly BroughtLead[];
  /** Office visits of the agency; only those `broughtACustomer` are read. */
  visits: readonly BroughtVisit[];
  /** Attended appointments of the agency that brought a customer (`broughtAppointments`). */
  appointments: readonly BroughtAppointment[];
  /** Deals of the agency, not deleted. */
  deals: readonly BroughtDeal[];
  stages: readonly BroughtStage[];
  /** Numbers of the agency, its staff and its deals' agents (`agencyPhoneKeys`). */
  agencyKeys: ReadonlySet<string>;
  /** Every live office visit that carries the id of an attended appointment - so an arrival is counted once. */
  appointmentIdsWithOfficeVisit: readonly (string | null)[];
  sight: Sight;
  employeeNames: ReadonlyMap<string, string>;
  userNames: ReadonlyMap<string, string>;
}

/** A stage's place: won before open before lost; within each, the deal board's order. Unknown sits with open. */
function stageRank(s: BroughtStage | undefined): number {
  const order = s?.sortOrder ?? 0;
  if (!s) return 1000;
  if (s.isWon) return 2000 + order;
  if (s.isLost) return order;
  return 1000 + order;
}

export function furthestStageOf(deals: readonly Pick<BroughtDeal, 'status'>[], stages: readonly BroughtStage[]): FurthestStage | null {
  if (!deals.length) return null;
  const byKey = new Map(stages.map((s) => [s.key, s]));
  let best: { rank: number; key: string } | null = null;
  for (const d of deals) {
    const rank = stageRank(byKey.get(d.status));
    if (!best || rank > best.rank) best = { rank, key: d.status };
  }
  const s = byKey.get(best!.key);
  return { key: best!.key, label: s?.label ?? best!.key, won: !!s?.isWon, lost: !!s?.isLost };
}

/** May this viewer see the customer's details? Its lead decides; without one, being on one of its records. */
export function rowInSight(sight: Sight, lead: BroughtLead | null, userIds: readonly string[]): boolean {
  if (sight.all) return true;
  if (lead) return leadInSight(sight, lead);
  return userIds.some((u) => sight.userIds.includes(u));
}

export function buildCustomersBrought(input: CustomersBroughtInput): { rows: CustomerBroughtRow[]; totals: CustomersBroughtTotals } {
  const leadById = new Map(input.leads.map((l) => [l.id, l]));
  const stageByKey = new Map(input.stages.map((s) => [s.key, s]));
  const recs: Rec[] = [];

  for (const l of input.leads) {
    if (l.agencyId !== input.agencyId) continue; // a lead only named by a record is not a source by itself
    const ph = customerPhones([l.mobile, l.phone], input.agencyKeys);
    const at = toTime(l.originalCreatedAt) ?? toTime(l.createdAt);
    recs.push({ kind: 'lead', id: l.id, leadId: l.id, name: clean(l.name), ...ph, first: at, last: at, userIds: [] });
  }
  for (const v of input.visits) {
    if (!broughtACustomer(v)) continue;
    // A visit made by an appointment's arrival carries the appointment's contact number, often the
    // agent's: shown nowhere as the customer's and never matched on.
    const ph = v.appointmentId ? { phones: [], keys: [] } : customerPhones([v.customerPhone], input.agencyKeys);
    const at = toTime(v.visitAt);
    recs.push({
      kind: 'office_visit', id: v.id, leadId: v.leadId ?? null, name: clean(v.customerName), ...ph, first: at, last: at,
      userIds: uniq([v.saleId, ...(v.saleIds ?? []), v.closerId, v.createdById]), visit: v,
    });
  }
  for (const a of input.appointments) {
    const at = toTime(a.startTime) ?? toTime(a.apptDate);
    recs.push({
      kind: 'appointment', id: a.id, leadId: a.leadId ?? null, name: clean(a.customerName), phones: [], keys: [], first: at, last: at,
      userIds: uniq([a.saleId, a.closerId, ...(a.coSaleIds ?? []), a.createdById]), appointment: a,
    });
  }
  for (const d of input.deals) {
    const ph = customerPhones([d.customerPhone], input.agencyKeys);
    const start = toTime(d.originalCreatedAt) ?? toTime(d.createdAt);
    recs.push({
      kind: 'deal', id: d.id, leadId: d.leadId ?? null, name: clean(d.customerName), ...ph,
      first: start, last: maxOf([start, toTime(d.stageChangedAt), toTime(d.soldAt)]),
      userIds: uniq([d.saleId, d.closerId, d.createdById]), deal: d,
    });
  }

  const rows: (CustomerBroughtRow & { sortAt: number | null })[] = [];
  for (const group of mergeRecords(recs)) {
    const members = group.map((i) => recs[i]);
    // latest first, so "the latest record's" name, number and seller read straight off the list
    members.sort((a, b) => (b.last ?? -Infinity) - (a.last ?? -Infinity));
    const leadId = members.find((m) => m.leadId)?.leadId ?? null;
    const lead = leadId ? leadById.get(leadId) ?? null : null;
    const visits = members.filter((m) => m.kind === 'office_visit');
    const appts = members.filter((m) => m.kind === 'appointment');
    const deals = members.filter((m) => m.kind === 'deal').map((m) => m.deal!);
    const won = deals.filter((d) => stageByKey.get(d.status)?.isWon);
    const lost = deals.filter((d) => stageByKey.get(d.status)?.isLost);
    const value = splitValues(won);

    const leadPhones = lead ? customerPhones([lead.mobile, lead.phone], input.agencyKeys).phones : [];
    const phone = leadPhones[0] ?? members.flatMap((m) => m.phones)[0] ?? null;
    const name = clean(lead?.name) ?? members.map((m) => m.name).find((n) => !!n) ?? 'Name not recorded';

    let sellers: SellerRef[] = [];
    let sellerBasis: CustomerBroughtRow['sellerBasis'] = null;
    if (lead) {
      sellers = uniq(lead.ownerIds ?? []).map((id) => ({ employeeId: id, name: input.employeeNames.get(id) ?? 'Unknown seller' }));
      if (!sellers.length && clean(lead.ownerName)) sellers = [{ name: clean(lead.ownerName)! }];
      if (sellers.length) sellerBasis = 'lead_owner';
    }
    if (!sellers.length) {
      // no lead, or nobody on it: the sale on the latest deal, else visit, else appointment
      const fallback: [string | null | undefined, CustomerBroughtRow['sellerBasis']][] = [
        [members.find((m) => m.deal?.saleId)?.deal?.saleId, 'deal_sale'],
        [members.find((m) => m.visit?.saleId)?.visit?.saleId, 'visit_sale'],
        [members.find((m) => m.appointment?.saleId)?.appointment?.saleId, 'appointment_sale'],
      ];
      const hit = fallback.find(([userId]) => !!userId);
      if (hit) {
        sellers = [{ userId: hit[0]!, name: input.userNames.get(hit[0]!) ?? 'Unknown seller' }];
        sellerBasis = hit[1];
      }
    }

    const visible = rowInSight(input.sight, lead, uniq(members.flatMap((m) => m.userIds)));
    const sources = SOURCE_ORDER.filter((s) => members.some((m) => m.kind === s));
    const first = minOf(members.map((m) => m.first));
    const last = maxOf(members.map((m) => m.last));
    rows.push({
      key: '',
      name,
      phone: visible ? phone : null,
      firstBroughtAt: iso(first),
      lastActivityAt: iso(last),
      officeVisits: visits.length,
      appointments: appts.length,
      deals: {
        count: deals.length,
        open: deals.length - won.length - lost.length,
        won: won.length,
        lost: lost.length,
        furthestStage: furthestStageOf(deals, input.stages),
        wonUnits: won.reduce((n, d) => n + (d.unitCount ?? 1), 0),
        salesValue: value.salesValue,
        rentalValue: value.rentalValue,
        rentalDeals: value.rentalDeals,
      },
      lead: lead
        ? { primaryType: lead.primaryType ?? null, status: lead.status ?? null, registeredHere: lead.agencyId === input.agencyId }
        : null,
      leadId: visible && lead ? lead.id : null,
      sellers,
      sellerBasis,
      sources,
      masked: !visible,
      maskedLabel: visible ? null : ANOTHER_SELLERS_CUSTOMER,
      sortAt: last,
    });
  }

  // most recent activity first; no date at all last; then by name, so the order is stable
  rows.sort((a, b) => (b.sortAt ?? -Infinity) - (a.sortAt ?? -Infinity) || a.name.localeCompare(b.name));
  const out: CustomerBroughtRow[] = rows.map(({ sortAt: _s, ...r }, i) => ({ ...r, key: `c${i + 1}` }));

  const broughtVisits = input.visits.filter(broughtACustomer);
  const arrivals = theyVisitedUsCount({
    officeVisits: broughtVisits.length,
    attendedAppointmentIds: input.appointments.map((a) => a.id),
    appointmentIdsWithOfficeVisit: input.appointmentIdsWithOfficeVisit,
  });
  const wonDeals = input.deals.filter((d) => stageByKey.get(d.status)?.isWon);
  const wonValue = splitValues(wonDeals);
  return {
    rows: out,
    totals: {
      customers: out.length,
      leadsRegistered: input.leads.filter((l) => l.agencyId === input.agencyId).length,
      visits: arrivals.total,
      officeVisits: broughtVisits.length,
      appointments: input.appointments.length,
      deals: input.deals.length,
      wonDeals: wonDeals.length,
      wonUnits: wonDeals.reduce((n, d) => n + (d.unitCount ?? 1), 0),
      salesValue: wonValue.salesValue,
      rentalValue: wonValue.rentalValue,
      rentalDeals: wonValue.rentalDeals,
      masked: out.filter((r) => r.masked).length,
    },
  };
}
