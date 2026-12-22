import { orderSellers, sellerRoles, type SellerRole, type SellerRow } from '../assignment/agency-sellers.rules';
import { ACTIVITY_TYPES, type ActivityType, planMatrixLetter } from './matrix-letters.rules';

/**
 * The other seller's done work on a seller's Matrix (owner, 2026-12-22).
 *
 * An agency can have a main seller and a co-seller (assignment/agency-sellers.rules.ts). Visits are
 * PLANNED for the main seller only, but a visit by either of them counts for the agency, and the
 * owner asked that it shows on the Matrix of both. A seller's grid lists every agency they look after
 * (main or co), and its cells came only from their own marks and plans - so a co-seller's row looked
 * idle on the day the main seller visited, and the other way round.
 *
 * These rules add, to one seller's grid, the DONE work of the agency's other seller: their done
 * plans (lettered as the grid letters a plan) and their done marks. Such a cell is theirs and says so
 * (`by`); it is read-only on the page and carries no plan or task id, so a click can never create,
 * change or remove anything for the person looking. Where the viewer already has a cell of their own
 * for that agency, day and letter, theirs is shown and the partner's is not.
 *
 * Not partners: support managers (they have rows but never sell), and anybody when the viewer is
 * not a seller of that agency themselves (an agency on the grid only through a task, or a support
 * manager's own grid). Every other seller of the agency is - main or co, and the rare third person
 * left over from before the two-seat rule.
 *
 * No I/O: the service reads the rows and hands them here.
 */

/** Who did a cell that is not the viewer's own. */
export interface CellBy {
  id: string;
  name: string;
  /** Their seat on that agency: 'main', 'co', or null for a third seller from older data. */
  seat: SellerRole | null;
}

/** Another seller of one agency, as seen from the viewer. */
export interface Partner {
  employeeId: string;
  seat: SellerRole | null;
}

/**
 * The letters the other seller's work shows in: everything that is work done with the agency. Not P
 * - a plan is not a visit, and the visit it planned has a letter of its own.
 */
export const PARTNER_LETTERS: readonly ActivityType[] = ACTIVITY_TYPES.filter((t) => t !== 'plan');

/** When the name of the other seller is not known. */
export const PARTNER_UNKNOWN_NAME = 'the other seller';

/**
 * For each agency the viewer sells, its other sellers, main seller first. Agencies where the viewer
 * is not a seller (a support manager's row, or no row) have no entry.
 */
export function partnersByAgency<T extends SellerRow & { agencyId: string }>(
  rows: readonly T[], viewerId: string,
): Map<string, Partner[]> {
  const byAgency = new Map<string, T[]>();
  for (const r of rows) byAgency.set(r.agencyId, [...(byAgency.get(r.agencyId) ?? []), r]);
  const out = new Map<string, Partner[]>();
  for (const [agencyId, list] of byAgency) {
    const sellers = orderSellers(list);
    if (!sellers.some((r) => r.employeeId === viewerId)) continue;
    const { main, co } = sellerRoles(list);
    const partners: Partner[] = [];
    for (const r of sellers) {
      if (r.employeeId === viewerId || partners.some((p) => p.employeeId === r.employeeId)) continue;
      partners.push({ employeeId: r.employeeId, seat: r === main ? 'main' : r === co ? 'co' : null });
    }
    if (partners.length) out.set(agencyId, partners);
  }
  return out;
}

/** A mark of the other seller's (an `agency_activity_marks` row). `date` is yyyy-mm-dd. */
export interface PartnerMark {
  id: string;
  agencyId: string;
  employeeId: string;
  date: string;
  activityType: string;
  status: string;
  note?: string | null;
  purpose?: string | null;
  customerName?: string | null;
  createdAt?: Date | null;
}

/** A plan of the other seller's (a `visit_plans` row). `date` is the plan day, yyyy-mm-dd. */
export interface PartnerPlan {
  id: string;
  agencyId: string;
  employeeId: string | null;
  date: string;
  actionType?: string | null;
  status: string;
  workflowTemplate?: string | null;
  note?: string | null;
  createdAt?: Date | null;
}

/** The viewer's own cells - only where they are matters. */
export interface OwnCell {
  agencyId: string;
  date: string;
  activityType: string;
}

/** One cell of the other seller's, ready to be drawn read-only on the viewer's grid. */
export interface PartnerCell {
  /** `by:mk:<mark id>` or `by:vp:<plan id>` - never an id the Matrix's write paths know. */
  id: string;
  agencyId: string;
  date: string;
  activityType: ActivityType;
  status: 'done';
  note: string | null;
  purpose: string | null;
  customerName: string | null;
  recordedAt: Date | null;
  by: CellBy;
}

const key = (agencyId: string, date: string, type: string) => `${agencyId}|${date}|${type}`;

/**
 * The other seller's done work to add to the viewer's grid.
 *
 * Only a pair that is a partnership counts (the reads ask for every partner on every agency at
 * once). A mark wins over a plan for the same agency, day and letter, as on the grid itself, and the
 * main seller wins over a third seller; the viewer's own cell wins over all of them.
 */
export function partnerCells(input: {
  partners: Map<string, Partner[]>;
  /** Employee id → name. */
  names: Map<string, string>;
  own: readonly OwnCell[];
  marks: readonly PartnerMark[];
  plans: readonly PartnerPlan[];
}): PartnerCell[] {
  const { partners, names, own, marks, plans } = input;
  const letters = new Set<string>(PARTNER_LETTERS);
  const partnerOf = (agencyId: string, employeeId: string | null) => {
    const list = partners.get(agencyId) ?? [];
    const i = list.findIndex((p) => p.employeeId === employeeId);
    return i < 0 ? null : { partner: list[i], rank: i };
  };

  type Candidate = { cell: PartnerCell; rank: number; source: number; at: number };
  const candidates: Candidate[] = [];
  const by = (p: Partner): CellBy => ({ id: p.employeeId, name: names.get(p.employeeId) || PARTNER_UNKNOWN_NAME, seat: p.seat });

  for (const m of marks) {
    if (m.status !== 'done' || !letters.has(m.activityType)) continue;
    const found = partnerOf(m.agencyId, m.employeeId);
    if (!found) continue;
    candidates.push({
      rank: found.rank, source: 0, at: m.createdAt?.getTime() ?? 0,
      cell: {
        id: `by:mk:${m.id}`, agencyId: m.agencyId, date: m.date, activityType: m.activityType as ActivityType, status: 'done',
        note: m.note ?? null, purpose: m.purpose ?? null, customerName: m.customerName ?? null,
        recordedAt: m.createdAt ?? null, by: by(found.partner),
      },
    });
  }
  for (const p of plans) {
    if (p.status !== 'done') continue;
    const found = partnerOf(p.agencyId, p.employeeId);
    if (!found) continue;
    const letter = planMatrixLetter(p);
    if (!letters.has(letter)) continue;
    candidates.push({
      rank: found.rank, source: 1, at: p.createdAt?.getTime() ?? 0,
      cell: {
        id: `by:vp:${p.id}`, agencyId: p.agencyId, date: p.date, activityType: letter, status: 'done',
        note: p.note ?? null, purpose: null, customerName: null,
        recordedAt: p.createdAt ?? null, by: by(found.partner),
      },
    });
  }

  candidates.sort((a, b) => a.rank - b.rank || a.source - b.source || a.at - b.at || a.cell.id.localeCompare(b.cell.id));
  const taken = new Set(own.map((c) => key(c.agencyId, c.date, c.activityType)));
  const out: PartnerCell[] = [];
  for (const { cell } of candidates) {
    const k = key(cell.agencyId, cell.date, cell.activityType);
    if (taken.has(k)) continue;
    taken.add(k);
    out.push(cell);
  }
  return out;
}
