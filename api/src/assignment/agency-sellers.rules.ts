import { isSupportManagerPosition } from '../common/positions';

/**
 * Two people look after one agency (owner, 2026-12-22): a MAIN seller and a CO-seller.
 *
 * The owner's choices that day:
 * - main + co, not two equals. The main seller gets the sales credit and commission, the
 *   onboarding, the visit plans, tasks and visit target, and is the one a transfer is "from";
 * - the co-seller sees and works the agency AND its customers (common/customer-sight.ts);
 * - visits are planned for the main seller only, but a visit by any of them counts for the agency.
 *
 * Several co-sellers (owner, 2026-12-28: "we can add another seller or multiply seller on each
 * agency"): ONE main seller and any number of co-sellers. Everything above holds for each co-seller;
 * the cap of two from 2026-12-22 is gone, so nothing here refuses a seller for want of a seat.
 *
 * Who looks after an agency was already rows of `agency_assignments`, and the table already allowed
 * several active rows per agency. Rows from before the role column all read 'main'
 * (seller-role.migrations.ts): the earliest is main and the others act as co. Support managers
 * (Agency Support Manager, businessman) also have rows there; they are never a seller here, and
 * nothing below ends them.
 *
 * Pure: the services read the rows (with the employee's position) and write what these return.
 */

export type SellerRole = 'main' | 'co';
export const SELLER_ROLES: readonly SellerRole[] = ['main', 'co'];

export const SELLERS_SAME_PERSON = 'The main seller cannot also be a co-seller.';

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
 * The agency's sellers in order: the main seller first, then the co-sellers. Ties go to whoever was
 * assigned first, then to the id, so every screen and report picks the same person.
 */
export function orderSellers<T extends SellerRow>(rows: readonly T[]): T[] {
  return rows
    .filter(isSellerRow)
    .sort((a, b) =>
      (roleOf(a) === 'co' ? 1 : 0) - (roleOf(b) === 'co' ? 1 : 0)
      || at(a.assignedAt) - at(b.assignedAt)
      || a.employeeId.localeCompare(b.employeeId));
}

/**
 * The main seller and the co-sellers, in order. A co-seller with no main seller is the main seller:
 * somebody has to be. `co` is the first co-seller, for the places that name one.
 */
export function sellerRoles<T extends SellerRow>(rows: readonly T[]): { main: T | null; co: T | null; cos: T[] } {
  const o = orderSellers(rows);
  return { main: o[0] ?? null, co: o[1] ?? null, cos: o.slice(1) };
}

export const mainSellerId = (rows: readonly SellerRow[]): string | null => sellerRoles(rows).main?.employeeId ?? null;
export const coSellerIds = (rows: readonly SellerRow[]): string[] => sellerRoles(rows).cos.map((r) => r.employeeId);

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
 * Somebody is ADDED to the agency (Add seller, the list's "+", bulk upload, a restored person, a
 * shared transfer): the main seller if it has none, a co-seller beside the main seller otherwise -
 * as many as are added (2026-12-28). `wanted` 'main' makes them the main seller and the one before a
 * co-seller. Adding somebody who is already one of its sellers keeps their role. A support manager is
 * added beside the sellers and is never one. Never refuses: kept as a union for the callers' sake.
 */
export function addSeller(
  rows: readonly SellerRow[],
  person: { employeeId: string; position?: string | null },
  wanted?: SellerRole,
): SellerChange | { error: string } {
  if (isSupportManagerPosition(person.position)) return { end: [], set: [{ employeeId: person.employeeId, role: 'main' }] };
  const { main, cos } = sellerRoles(rows);
  if (main?.employeeId === person.employeeId) return { end: [], set: [{ employeeId: person.employeeId, role: 'main' }] };
  if (!main) return { end: [], set: [{ employeeId: person.employeeId, role: 'main' }] };
  if (wanted === 'main') {
    const others = cos.map((r) => r.employeeId).filter((id) => id !== person.employeeId);
    return setSellers(rows, { mainId: person.employeeId, coIds: [main.employeeId, ...others] });
  }
  return { end: [], set: [{ employeeId: person.employeeId, role: 'co' }] };
}

/**
 * The agency form says who they are: one main seller and its co-sellers. Sellers not named are taken
 * off; with no main seller named, the first co-seller becomes the main seller. Support managers are
 * not sellers and are left alone. `coId` is the form of before 2026-12-28 (one co-seller).
 */
export function setSellers(
  rows: readonly SellerRow[],
  next: { mainId: string | null; coId?: string | null; coIds?: readonly (string | null | undefined)[] | null },
): SellerChange | { error: string } {
  let mainId = next.mainId || null;
  const asked = next.coIds ?? (next.coId ? [next.coId] : []);
  if (mainId && asked.includes(mainId)) return { error: SELLERS_SAME_PERSON };
  let coIds = [...new Set(asked.filter((x): x is string => !!x))];
  if (!mainId && coIds.length) { mainId = coIds[0]; coIds = coIds.slice(1); }
  const keep = new Set([mainId, ...coIds].filter(Boolean) as string[]);
  const end = orderSellers(rows).map((r) => r.employeeId).filter((id) => !keep.has(id));
  const set: SellerWrite[] = [];
  if (mainId) set.push({ employeeId: mainId, role: 'main' });
  for (const id of coIds) set.push({ employeeId: id, role: 'co' });
  return { end, set };
}

/**
 * The agency is GIVEN to somebody as its main seller (a published monthly plan, Quick Auto-Assign,
 * a transfer, set-exact): the main seller before them is taken off and the co-sellers stay. Before
 * 2026-12-22 these ended every row of the agency, which would have dropped the co-seller - and a
 * support manager - every time a plan was published.
 */
export function giveToMain(rows: readonly SellerRow[], employeeId: string): SellerChange {
  const { main, cos } = sellerRoles(rows);
  const end = main && main.employeeId !== employeeId ? [main.employeeId] : [];
  const set: SellerWrite[] = [{ employeeId, role: 'main' }];
  // A co-seller who becomes main leaves the co-sellers; the others stay co-sellers.
  for (const c of cos) if (c.employeeId !== employeeId) set.push({ employeeId: c.employeeId, role: 'co' });
  return { end, set };
}

/**
 * Somebody is taken off. When the main seller goes, the first co-seller becomes the main seller, so
 * the agency's credit, plans and onboarding have somebody; the other co-sellers stay co-sellers.
 */
export function removeSeller(rows: readonly SellerRow[], employeeId: string): SellerChange {
  const { main, co } = sellerRoles(rows);
  if (main?.employeeId === employeeId && co) return { end: [employeeId], set: [{ employeeId: co.employeeId, role: 'main' }] };
  return { end: [employeeId], set: [] };
}

/**
 * The rows as a screen shows them: main seller, the co-sellers, then support managers - each with its
 * `seat` ('main', 'co', or null for a support manager), so every page names the same people the same way.
 */
export function withSeats<T extends SellerRow>(rows: readonly T[]): (T & { seat: SellerRole | null })[] {
  const { main, cos } = sellerRoles(rows);
  const coAt = new Map(cos.map((r, i) => [r, i]));
  const order = (r: T) => (r === main ? -1 : coAt.has(r) ? coAt.get(r)! : Number.MAX_SAFE_INTEGER);
  return [...rows]
    .sort((a, b) => order(a) - order(b))
    .map((r) => ({ ...r, seat: r === main ? 'main' as const : coAt.has(r) ? 'co' as const : null }));
}
