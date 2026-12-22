import { isSupportManagerPosition } from '../common/positions';

/**
 * Two people look after one agency (owner, 2026-12-22): a MAIN seller and a CO-seller.
 *
 * The owner's choices that day:
 * - main + co, not two equals. The main seller gets the sales credit and commission, the
 *   onboarding, the visit plans, tasks and visit target, and is the one a transfer is "from";
 * - the co-seller sees and works the agency AND its customers (common/customer-sight.ts);
 * - visits are planned for the main seller only, but a visit by either counts for the agency.
 *
 * Who looks after an agency was already rows of `agency_assignments`, and the table already allowed
 * several active rows per agency - nothing capped it, so a few agencies may have two sellers from
 * before. Those rows all read 'main' (seller-role.migrations.ts): the earlier one is main and the
 * next one acts as co. Support managers (Agency Support Manager, businessman) also have rows there;
 * they are never a seller here, never counted towards the two, and nothing below ends them.
 *
 * Pure: the services read the rows (with the employee's position) and write what these return.
 */

export type SellerRole = 'main' | 'co';
export const SELLER_ROLES: readonly SellerRole[] = ['main', 'co'];
/** A main seller and a co-seller. */
export const MAX_SELLERS = 2;

export const SELLERS_FULL = 'This agency already has a main seller and a co-seller. Take one of them off first.';
export const SELLERS_SAME_PERSON = 'The main seller and the co-seller must be two different people.';

export interface SellerRow {
  employeeId: string;
  role?: string | null;
  isActive?: boolean | null;
  assignedAt?: Date | string | null;
  /** The employee's position, read with the row (or `employee.position`). */
  position?: string | null;
  employee?: { position?: string | null } | null;
}

const at = (d: Date | string | null | undefined): number => (d ? new Date(d).getTime() || 0 : 0);
export const positionOf = (r: SellerRow): string | null => r.position ?? r.employee?.position ?? null;

/** An active row of somebody who sells - not a support manager's. */
export function isSellerRow(r: SellerRow): boolean {
  return r.isActive !== false && !isSupportManagerPosition(positionOf(r));
}

/** The role a row's text means: anything that is not 'co' is main (rows made before the column). */
export const roleOf = (r: SellerRow): SellerRole => (r.role === 'co' ? 'co' : 'main');

/**
 * The agency's sellers in order: the main seller first, then the co-seller, then anybody else (only
 * data from before the rule can have more than two). Ties go to whoever was assigned first, then to
 * the id, so every screen and report picks the same person.
 */
export function orderSellers<T extends SellerRow>(rows: readonly T[]): T[] {
  return rows
    .filter(isSellerRow)
    .sort((a, b) =>
      (roleOf(a) === 'co' ? 1 : 0) - (roleOf(b) === 'co' ? 1 : 0)
      || at(a.assignedAt) - at(b.assignedAt)
      || a.employeeId.localeCompare(b.employeeId));
}

/** Main, co and the rest. A lone co-seller is the main seller: somebody has to be. */
export function sellerRoles<T extends SellerRow>(rows: readonly T[]): { main: T | null; co: T | null; others: T[] } {
  const o = orderSellers(rows);
  return { main: o[0] ?? null, co: o[1] ?? null, others: o.slice(2) };
}

export const mainSellerId = (rows: readonly SellerRow[]): string | null => sellerRoles(rows).main?.employeeId ?? null;
export const coSellerId = (rows: readonly SellerRow[]): string | null => sellerRoles(rows).co?.employeeId ?? null;

/** Each agency's main seller, from rows of many agencies. */
export function mainSellerByAgency<T extends SellerRow & { agencyId: string }>(rows: readonly T[]): Map<string, string> {
  const byAgency = new Map<string, T[]>();
  for (const r of rows) byAgency.set(r.agencyId, [...(byAgency.get(r.agencyId) ?? []), r]);
  const out = new Map<string, string>();
  for (const [agencyId, list] of byAgency) {
    const main = mainSellerId(list);
    if (main) out.set(agencyId, main);
  }
  return out;
}

/** Of rows of many agencies, only each agency's main seller row (for plans, tasks and targets). */
export function mainSellerRows<T extends SellerRow & { agencyId: string }>(rows: readonly T[]): T[] {
  const main = mainSellerByAgency(rows);
  return rows.filter((r) => isSellerRow(r) && main.get(r.agencyId) === r.employeeId);
}

/** A row to write: this person, active, with this role. */
export interface SellerWrite { employeeId: string; role: SellerRole }
/** What to change on one agency: whose rows to end, and who to make or keep active with which role. */
export interface SellerChange { end: string[]; set: SellerWrite[] }

/**
 * Somebody is ADDED to the agency (Add seller, bulk upload, a restored person, a shared transfer):
 * main if it has none, co if it has no co, refused when both are there. Adding somebody who is
 * already one of its sellers keeps their role. A support manager is added beside the sellers and
 * takes no seat.
 */
export function addSeller(
  rows: readonly SellerRow[],
  person: { employeeId: string; position?: string | null },
  wanted?: SellerRole,
): SellerChange | { error: string } {
  if (isSupportManagerPosition(person.position)) return { end: [], set: [{ employeeId: person.employeeId, role: 'main' }] };
  const { main, co } = sellerRoles(rows);
  if (main?.employeeId === person.employeeId) return { end: [], set: [{ employeeId: person.employeeId, role: 'main' }] };
  if (co?.employeeId === person.employeeId) {
    if (wanted === 'main') return setSellers(rows, { mainId: person.employeeId, coId: main?.employeeId ?? null });
    return { end: [], set: [{ employeeId: person.employeeId, role: 'co' }] };
  }
  if (!main) return { end: [], set: [{ employeeId: person.employeeId, role: 'main' }] };
  if (!co) {
    if (wanted === 'main') return { end: [], set: [{ employeeId: person.employeeId, role: 'main' }, { employeeId: main.employeeId, role: 'co' }] };
    return { end: [], set: [{ employeeId: person.employeeId, role: 'co' }] };
  }
  return { error: SELLERS_FULL };
}

/**
 * The agency form says who the two are. Sellers not named are taken off; a co-seller without a main
 * seller becomes the main seller. Support managers are not sellers and are left alone.
 */
export function setSellers(
  rows: readonly SellerRow[],
  next: { mainId: string | null; coId: string | null },
): SellerChange | { error: string } {
  let mainId = next.mainId || null;
  let coId = next.coId || null;
  if (mainId && mainId === coId) return { error: SELLERS_SAME_PERSON };
  if (!mainId && coId) { mainId = coId; coId = null; }
  const keep = new Set([mainId, coId].filter(Boolean) as string[]);
  const end = orderSellers(rows).map((r) => r.employeeId).filter((id) => !keep.has(id));
  const set: SellerWrite[] = [];
  if (mainId) set.push({ employeeId: mainId, role: 'main' });
  if (coId) set.push({ employeeId: coId, role: 'co' });
  return { end, set };
}

/**
 * The agency is GIVEN to somebody as its main seller (a published monthly plan, Quick Auto-Assign,
 * a transfer, set-exact): the main seller before them is taken off and the co-seller stays. Before
 * 2026-12-22 these ended every row of the agency, which would have dropped the co-seller - and a
 * support manager - every time a plan was published.
 */
export function giveToMain(rows: readonly SellerRow[], employeeId: string): SellerChange {
  const { main, co } = sellerRoles(rows);
  const end = main && main.employeeId !== employeeId ? [main.employeeId] : [];
  const set: SellerWrite[] = [{ employeeId, role: 'main' }];
  // The co-seller who becomes main leaves the co seat empty; anybody else keeps it.
  if (co && co.employeeId !== employeeId) set.push({ employeeId: co.employeeId, role: 'co' });
  return { end, set };
}

/**
 * Somebody is taken off. When the main seller goes, the co-seller becomes the main seller, so the
 * agency's credit, plans and onboarding have somebody.
 */
export function removeSeller(rows: readonly SellerRow[], employeeId: string): SellerChange {
  const { main, co } = sellerRoles(rows);
  if (main?.employeeId === employeeId && co) return { end: [employeeId], set: [{ employeeId: co.employeeId, role: 'main' }] };
  return { end: [employeeId], set: [] };
}

/** How many seats are free (0, 1 or 2). */
export const freeSeats = (rows: readonly SellerRow[]): number => Math.max(0, MAX_SELLERS - orderSellers(rows).length);

/**
 * The rows as a screen shows them: main seller, co-seller, anybody else, then support managers - each
 * with its `seat` ('main', 'co' or null), so every page names the same two people the same way.
 */
export function withSeats<T extends SellerRow>(rows: readonly T[]): (T & { seat: SellerRole | null })[] {
  const { main, co } = sellerRoles(rows);
  const order = (r: T) => (r === main ? 0 : r === co ? 1 : isSellerRow(r) ? 2 : 3);
  return [...rows]
    .sort((a, b) => order(a) - order(b))
    .map((r) => ({ ...r, seat: r === main ? 'main' as const : r === co ? 'co' as const : null }));
}
