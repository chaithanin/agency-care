/**
 * Which deals are "on hold" — the Holding / Reservation bucket, decided once (owner, 2026-11-26).
 *
 * ── Why this exists ─────────────────────────────────────────────────────────────
 *
 * Three screens answered "how much is on hold" three ways:
 *
 *   - the report strip counted the Holding Units table, which nobody fills in (0 rows), so it said 0
 *   - CRM 360° counted CUSTOMERS by their latest deal or their report status, so a deal with no
 *     linked customer was missing (2 of 8 on the day this was written) and a customer marked
 *     "holding" with no deal at all was counted
 *   - the deal board showed the 8 deals actually sitting in the column
 *
 * The owner chose the board's answer: a deal is on hold when its stage is Holding / Reservation.
 * Both the strip and CRM 360° now read it from here.
 *
 * ── The rules ───────────────────────────────────────────────────────────────────
 *
 *  - The merged stage `holding_reservation`, and the two stage keys it replaced (`holding`,
 *    `reserve`), which old rows still carry.
 *  - The sub status says which side. A merged-stage deal with no sub status is still on the board,
 *    so it is counted, as "unsorted" — dropping it is how the count fell short of the board before.
 *  - Deleted deals and legacy imports are not counted, like every other report.
 *
 * No I/O here.
 */
import { LEGACY_STAGES, MERGED_STAGE } from '../common/report-status-stage';
import { sumMoney } from '../common/money';

export const HOLDING_STAGE_KEYS: string[] = [MERGED_STAGE, ...Object.keys(LEGACY_STAGES)];

export type HoldingSide = 'holding' | 'reservation' | 'unsorted';

export const HOLDING_SIDE_LABEL: Record<HoldingSide, string> = {
  holding: 'Holding',
  reservation: 'Reservation',
  unsorted: 'Holding / Reservation',
};

/** The side of the bucket a deal is on, or null when it is not in the bucket at all. */
export function holdingSideOf(status: string | null | undefined, subStatus: string | null | undefined): HoldingSide | null {
  if (!status) return null;
  if (status === MERGED_STAGE) {
    return subStatus === 'reservation' ? 'reservation' : subStatus === 'holding' ? 'holding' : 'unsorted';
  }
  const legacy = LEGACY_STAGES[status];
  return legacy ? legacy.subStatus : null;
}

/** The deal fields the rows below read. A query selecting fewer prints blanks, so keep them in step. */
export const HOLDING_DEAL_SELECT = {
  id: true, bookingNo: true, status: true, subStatus: true, agencyId: true, agentName: true,
  customerName: true, leadId: true, projectName: true, interestedProjects: true, unit: true,
  roomType: true, sellingPrice: true, discount: true, unitCount: true, saleId: true, closerId: true,
  stageChangedAt: true, createdAt: true, dealType: true, customerSource: true,
  // the unit picker's own fields, read through loadHoldingExtras (2026-12-05)
  projectId: true, unitIds: true, unitId: true,
} as const;

export interface HoldingDeal {
  id: string;
  bookingNo?: string | null;
  status: string;
  subStatus?: string | null;
  agencyId?: string | null;
  agentName?: string | null;
  customerName?: string | null;
  leadId?: string | null;
  projectName?: string | null;
  interestedProjects?: string[] | null;
  unit?: string | null;
  roomType?: string | null;
  sellingPrice?: number | null;
  discount?: number | null;
  unitCount?: number | null;
  saleId?: string | null;
  closerId?: string | null;
  stageChangedAt?: Date | null;
  createdAt?: Date | null;
  dealType?: string | null;
  customerSource?: string | null;
  projectId?: string | null;
  unitIds?: string[] | null;
  unitId?: string | null;
}

export interface HoldingRow {
  id: string;
  bookingNo: string | null;
  side: HoldingSide;
  status: string;
  agencyId: string | null;
  agency: string;
  agent: string;
  customer: string;
  leadId: string | null;
  project: string;
  room: string;
  roomType: string;
  value: number;
  /** `value` is the rooms' list price, because the deal was saved without a price of its own */
  valueIsListPrice: boolean;
  /** Rooms of this deal already booked or sold in the unit master - the deal was not moved on */
  roomsGone: string[];
  units: number;
  saleId: string | null;
  sale: string;
  closerId: string | null;
  closer: string;
  /** When the deal entered the bucket — the stage change, or its creation when it started there. */
  since: string | null;
  source: 'agency' | 'walkin' | 'online' | 'call';
  /** Where the deal opens in the app. */
  link: string;
}

/** A sale's value: selling price less discount. A lease has no sale price and counts 0 here. */
export function holdingValueOf(d: HoldingDeal): number {
  if (d.dealType === 'rental') return 0;
  return Math.max(0, (d.sellingPrice ?? 0) - (d.discount ?? 0));
}

/**
 * Where the customer came from. The deal's own source for this cycle wins; otherwise a deal with an
 * agency came through one, and anything else is counted as a walk-in, which is what an unrecorded
 * direct customer has always been read as on this page.
 */
export function holdingSourceOf(d: HoldingDeal, leadType?: string | null): HoldingRow['source'] {
  const s = String(d.customerSource ?? '').toLowerCase();
  if (s === 'agency') return 'agency';
  if (s === 'online') return 'online';
  if (s === 'call') return 'call';
  if (s === 'walk_in' || s === 'walkin') return 'walkin';
  if (d.agencyId) return 'agency';
  if (leadType === 'online') return 'online';
  if (leadType === 'call') return 'call';
  return 'walkin';
}

export function holdingRow(
  d: HoldingDeal,
  names: {
    user: Map<string, string>; agency: Map<string, string>; leadType?: Map<string, string | null>;
    /** loadHoldingExtras: projects and units by id, and when each deal entered the bucket */
    project?: Map<string, string>;
    unit?: Map<string, { project: string; room: string; roomType: string | null; status: string; price: number | null }>;
    enteredAt?: Map<string, Date>;
  },
): HoldingRow | null {
  const side = holdingSideOf(d.status, d.subStatus);
  if (!side) return null;
  const since = names.enteredAt?.get(d.id) ?? d.stageChangedAt ?? d.createdAt ?? null;
  const units = [...new Set([d.unitId, ...(d.unitIds ?? [])].filter(Boolean) as string[])]
    .map((id) => names.unit?.get(id)).filter((u): u is NonNullable<typeof u> => !!u);
  const typed = holdingValueOf(d);
  const listed = d.dealType === 'rental' ? 0 : units.reduce((n, u) => n + (u.price ?? 0), 0);
  const gone = units.filter((u) => u.status === 'sold' || u.status === 'booked').map((u) => u.room);
  return {
    id: d.id,
    bookingNo: d.bookingNo ?? null,
    side,
    status: HOLDING_SIDE_LABEL[side],
    agencyId: d.agencyId ?? null,
    agency: (d.agencyId ? names.agency.get(d.agencyId) : null) ?? '—',
    agent: d.agentName?.trim() || '—',
    customer: d.customerName?.trim() || '—',
    leadId: d.leadId ?? null,
    project: d.projectName || (d.projectId ? names.project?.get(d.projectId) : null) || units[0]?.project || d.interestedProjects?.[0] || '—',
    room: d.unit || units.map((u) => u.room).join(', ') || '—',
    roomType: d.roomType?.trim() || [...new Set(units.map((u) => u.roomType).filter(Boolean))].join(', ') || '—',
    // the deal's own price; the rooms' list price when the deal was saved without one
    value: typed || listed,
    valueIsListPrice: !typed && listed > 0,
    // the room is already booked or sold in the unit master, so this deal should have moved on
    roomsGone: gone,
    units: Math.max(1, d.unitCount ?? 1),
    saleId: d.saleId ?? null,
    sale: (d.saleId ? names.user.get(d.saleId) : null) ?? '—',
    closerId: d.closerId ?? null,
    closer: (d.closerId ? names.user.get(d.closerId) : null) ?? '—',
    since: since ? new Date(since).toISOString() : null,
    source: holdingSourceOf(d, d.leadId ? names.leadType?.get(d.leadId) : null),
    link: `/deals?open=${d.id}`,
  };
}

export interface HoldingSummary {
  total: number;
  holding: number;
  reservation: number;
  unsorted: number;
  units: number;
  value: number;
  /** Of those in the bucket now, how many entered it inside the asked period. */
  enteredInPeriod: number;
}

export function holdingSummary(rows: HoldingRow[], from?: Date | null, toExcl?: Date | null): HoldingSummary {
  const s: HoldingSummary = { total: 0, holding: 0, reservation: 0, unsorted: 0, units: 0, value: 0, enteredInPeriod: 0 };
  for (const r of rows) {
    s.total++;
    s[r.side]++;
    s.units += r.units;
    if (from && toExcl && r.since) {
      const t = new Date(r.since);
      if (t >= from && t < toExcl) s.enteredInPeriod++;
    }
  }
  // the shared money sum, so this total rounds exactly like every other money total
  s.value = sumMoney(rows.map((r) => r.value));
  return s;
}

/** Largest first, then the longest-waiting — the order the detail table and the drill-down share. */
export function sortHoldingRows(rows: HoldingRow[]): HoldingRow[] {
  return [...rows].sort((a, b) => (b.value - a.value) || String(a.since ?? '').localeCompare(String(b.since ?? '')));
}
