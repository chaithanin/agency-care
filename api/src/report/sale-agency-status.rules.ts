import { normaliseKey, projectKey } from '../integrations/mango-re/deal-match.rules';

/**
 * Sale Status — how many agencies each salesperson looks after, and what each of them has actually
 * booked (owner, 2026-10-26).
 *
 * ── The three answers, side by side, because the owner asked for all three ──────────────────────
 *
 * "Has this agency booked anything?" has three legitimate answers in this system and they disagree
 * by design:
 *
 *   CTN     the room's own status, sent by the Booking system   — what the building says
 *   Deal    the pipeline row somebody typed in Agency Care      — what the seller says
 *   Mango   the contract                                        — what the lawyer says
 *
 * A deal closed in October whose contract signs in November, and a room marked Booked the day the
 * customer paid, are three different dates for one sale. The report shows all three and FLAGS the
 * rows where they disagree — that flag is the most valuable thing on the page, because today
 * nobody can see the disagreements at all.
 *
 * "With a sale" counts an agency any of the three has a sale for (2026-12-08). It was counted from CTN
 * alone, so an agency with a signed Mango contract was listed under "Without" whenever the room in
 * Booking carried no agency. Rooms booked is still CTN's own figure, and says so on screen.
 */

// ── counting rules, written down because they are the whole report ──────────────────────────────

/**
 * An agency belongs to EVERY salesperson currently assigned to it (owner's rule, 2026-10-26).
 *
 * `AgencyAssignment` is many-to-many, so one agency can have three sellers. Counting it for one of
 * them would need a rule for picking which, and every such rule is wrong for somebody. Counting it
 * for all three is true — each of them does look after it — at the cost that the per-seller numbers
 * sum to MORE than the number of agencies. The page says so rather than leaving a manager to
 * discover it by adding the column up.
 *
 * Inactive assignments are excluded: "looks after" is present tense.
 */
export interface Assignment { agencyId: string; employeeId: string; isActive: boolean }

export function assignmentsBySeller(rows: Assignment[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const a of rows) {
    if (!a.isActive) continue;
    const set = out.get(a.employeeId) ?? new Set<string>();
    set.add(a.agencyId);
    out.set(a.employeeId, set);
  }
  return out;
}

/** A room's status is its LATEST event, never a count of events — a room can be booked and released. */
export interface RoomEvent {
  agencyId: string | null;
  project: string;
  roomCode: string;
  toStatus: string;
  occurredAt: Date | string;
  cancelled?: boolean;
}

export interface RoomState { project: string; roomCode: string; status: string; at: string }

export function roomsByAgency(events: RoomEvent[]): Map<string, RoomState[]> {
  // last event per (agency, project, room) wins
  const latest = new Map<string, RoomEvent>();
  for (const e of events) {
    if (!e.agencyId) continue;
    const key = `${e.agencyId}|${projectKey(e.project)}|${normaliseKey(e.roomCode)}`;
    const prev = latest.get(key);
    if (!prev || new Date(e.occurredAt).getTime() > new Date(prev.occurredAt).getTime()) latest.set(key, e);
  }
  const out = new Map<string, RoomState[]>();
  for (const e of latest.values()) {
    const list = out.get(e.agencyId!) ?? [];
    list.push({
      project: e.project,
      roomCode: e.roomCode,
      status: e.toStatus,
      at: new Date(e.occurredAt).toISOString(),
    });
    out.set(e.agencyId!, list);
  }
  for (const list of out.values()) list.sort((a, b) => (a.at < b.at ? 1 : -1));
  return out;
}

/**
 * `Booked` is the only CTN status that means the room is taken.
 *
 * The integration document is explicit: Reserved, Pending and Waiting Payment are recorded and
 * deliberately do NOT move the sold count. Treating them as bookings here would make this page
 * disagree with every other figure fed by the same events.
 */
export const CTN_BOOKED = 'Booked';
export const isBooked = (s: string) => s.toLowerCase() === CTN_BOOKED.toLowerCase();

export interface DealLite {
  agencyId: string | null;
  status: string;
  isWon: boolean;
  isLost: boolean;
  value: number;
  units: number;
  at: string | null;
  stageLabel: string;
}

export interface MangoLite { agencyId: string; units: number; value: number; at: string | null; cancelled: boolean }

export interface SaleAgencyRow {
  saleId: string;
  saleName: string;
  agencyId: string;
  agencyCode: string;
  agencyName: string;
  agencyStatus: string;
  ctn: { rooms: number; booked: number; latestStatus: string | null; latestAt: string | null };
  deal: { total: number; open: number; won: number; lost: number; value: number; units: number; latestAt: string | null; latestStage: string | null };
  mango: { sales: number; units: number; value: number; latestAt: string | null };
  /** Which of the three disagree, in words a manager can act on. Empty means they agree. */
  disagreement: string[];
  /** Room transfer is NOT a concept in this system — see the report's basis. */
  transferEligibility: 'not_verified';
}

/**
 * The three sides compared for one agency.
 *
 * "Disagree" is deliberately narrow. The three sources are EXPECTED to differ on timing — that is
 * the nature of a pipeline, a building and a contract — so a date difference is never a finding.
 * What IS a finding is one side saying a sale exists while another has no record of it at all, and
 * those are the only cases reported.
 */
export function disagreementsOf(
  ctnBooked: number,
  dealsWon: number,
  mangoSales: number,
): string[] {
  const out: string[] = [];
  if (ctnBooked > 0 && dealsWon === 0) out.push('Booked in CTN with no won deal here');
  if (dealsWon > 0 && ctnBooked === 0) out.push('Won deal here with no room booked in CTN');
  if (mangoSales > 0 && ctnBooked === 0 && dealsWon === 0) out.push('Sold in Mango with nothing here or in CTN');
  if (ctnBooked > 0 && mangoSales === 0 && dealsWon > 0) out.push('Booked and won, but no Mango contract yet');
  return out;
}

export function buildRows(input: {
  sellers: { id: string; name: string }[];
  agencies: { id: string; code: string; name: string; status: string }[];
  assignments: Assignment[];
  rooms: Map<string, RoomState[]>;
  deals: DealLite[];
  mango: MangoLite[];
}): SaleAgencyRow[] {
  const bySeller = assignmentsBySeller(input.assignments);
  const agency = new Map(input.agencies.map((a) => [a.id, a]));

  const dealsByAgency = new Map<string, DealLite[]>();
  for (const d of input.deals) {
    if (!d.agencyId) continue;             // a direct sale belongs to no agency and to no seller here
    const list = dealsByAgency.get(d.agencyId) ?? [];
    list.push(d);
    dealsByAgency.set(d.agencyId, list);
  }
  const mangoByAgency = new Map<string, MangoLite[]>();
  for (const m of input.mango) {
    if (m.cancelled) continue;             // a cancelled contract is not a sale
    const list = mangoByAgency.get(m.agencyId) ?? [];
    list.push(m);
    mangoByAgency.set(m.agencyId, list);
  }

  const rows: SaleAgencyRow[] = [];
  for (const seller of input.sellers) {
    for (const agencyId of bySeller.get(seller.id) ?? []) {
      const ag = agency.get(agencyId);
      if (!ag) continue;                   // an assignment to an agency that no longer exists
      const rooms = input.rooms.get(agencyId) ?? [];
      const booked = rooms.filter((r) => isBooked(r.status));
      const deals = dealsByAgency.get(agencyId) ?? [];
      const won = deals.filter((d) => d.isWon);
      const mango = mangoByAgency.get(agencyId) ?? [];
      const latest = <T extends { at: string | null }>(xs: T[]) =>
        xs.filter((x) => x.at).sort((a, b) => (a.at! < b.at! ? 1 : -1))[0] ?? null;
      const latestDeal = latest(deals);
      const latestMango = latest(mango);

      rows.push({
        saleId: seller.id,
        saleName: seller.name,
        agencyId,
        agencyCode: ag.code,
        agencyName: ag.name,
        agencyStatus: ag.status,
        ctn: {
          rooms: rooms.length,
          booked: booked.length,
          latestStatus: rooms[0]?.status ?? null,
          latestAt: rooms[0]?.at ?? null,
        },
        deal: {
          total: deals.length,
          open: deals.filter((d) => !d.isWon && !d.isLost).length,
          won: won.length,
          lost: deals.filter((d) => d.isLost).length,
          value: won.reduce((n, d) => n + (d.value || 0), 0),
          units: won.reduce((n, d) => n + (d.units || 0), 0),
          latestAt: latestDeal?.at ?? null,
          latestStage: latestDeal?.stageLabel ?? null,
        },
        mango: {
          sales: mango.length,
          units: mango.reduce((n, m) => n + (m.units || 0), 0),
          value: mango.reduce((n, m) => n + (m.value || 0), 0),
          latestAt: latestMango?.at ?? null,
        },
        disagreement: disagreementsOf(booked.length, won.length, mango.length),
        transferEligibility: 'not_verified',
      });
    }
  }
  return rows.sort((a, b) =>
    a.saleName.localeCompare(b.saleName) || a.agencyName.localeCompare(b.agencyName));
}

/** Whether any of the three sources has a sale for the agency. */
export const hasSale = (r: Pick<SaleAgencyRow, 'ctn' | 'deal' | 'mango'>) => r.ctn.booked > 0 || r.deal.won > 0 || r.mango.sales > 0;

/**
 * The cards above the table.
 *
 * `agencies` is DISTINCT — an agency with three sellers is one agency here and three rows below,
 * and the page says so. Reporting the row count as an agency count is the duplicate this whole
 * file exists to avoid.
 */
export function summaryOf(rows: SaleAgencyRow[]) {
  // one row an agency: with three sellers it has three rows, and its rooms are not three times as many
  const agencies = [...new Map(rows.map((r) => [r.agencyId, r])).values()];
  const withSale = agencies.filter(hasSale).length;
  const sum = (pick: (r: SaleAgencyRow) => number) => Math.round(agencies.reduce((n, r) => n + pick(r), 0) * 100) / 100;
  return {
    sellers: new Set(rows.map((r) => r.saleId)).size,
    agencies: agencies.length,
    rows: rows.length,                     // > agencies when an agency has more than one seller
    agenciesWithBooking: withSale,
    agenciesWithoutBooking: agencies.length - withSale,
    roomsBooked: sum((r) => r.ctn.booked),
    roomsHeld: sum((r) => r.ctn.rooms - r.ctn.booked),
    mangoSales: sum((r) => r.mango.sales),
    mangoValue: sum((r) => r.mango.value),
    disagreements: agencies.filter((r) => r.disagreement.length > 0).length,
  };
}

export const SALE_AGENCY_BASIS = {
  counting:
    'An agency counts for EVERY salesperson currently assigned to it, so the rows add up to more '
    + 'than the number of agencies when an agency has more than one seller. The agency figures in '
    + 'the cards are distinct agencies, not rows.',
  sources:
    'CTN is the room\'s own status, read from the Booking system; Deal is the pipeline row entered here; '
    + 'Mango is the contract, linked to an agency through our deal on that room or the agency on the room in Booking. '
    + 'With a sale = any of the three has one. With dates: rooms booked, deals whose stage changed and contracts booked in those days. They are expected to differ on timing — only a source having no record '
    + 'at all while another has one is reported as a disagreement.',
  booked:
    'Only "Booked" means a room is taken. Reserved, Pending and Waiting Payment are recorded and '
    + 'deliberately do not count, which is how the rest of the system treats them.',
  transfer:
    'Room transfer is not a concept in Agency Care — there is no transfer record, rule or API — so '
    + 'eligibility is shown as Not verified and the room status timeline is shown instead.',
};
