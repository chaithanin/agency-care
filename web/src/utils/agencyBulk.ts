/**
 * The rules of the bulk actions on the agency lists (owner, 15 Dec #8) - components/agency/
 * AgencyBulkActions and BulkAssignDialog. Kept out of the components so they can be tested.
 */
import { managesAssignments } from '../auth/assignmentAccess';
import type { RoleHolder } from '../auth/roleAccess';

/**
 * Who may create plans in bulk, as the server has it: `POST /visits/plans/bulk` is
 * @Roles('admin', 'closer', 'sales') on the PERMANENT role, which a manager, a super admin and staff
 * also hold (guards.ts ROLE_IMPLIES). The server still decides who may be planned for.
 */
export const BULK_PLAN_ROLES = ['super_admin', 'admin', 'manager', 'closer', 'sales', 'staff'] as const;

export const mayBulkPlan = (user: RoleHolder | null | undefined) => (BULK_PLAN_ROLES as readonly string[]).includes(user?.role ?? '');

/** May this person do anything with a selection of agencies? Pages show their tick boxes only then. */
export const mayActOnAgencies = (user: Parameters<typeof managesAssignments>[0]) => mayBulkPlan(user) || managesAssignments(user);

/**
 * The ticked ones, in the order the list shows them (the order plans are laid over the days); any
 * ticked under an earlier filter follow, in the order they were loaded.
 */
export function inListOrder<T extends { id: string }>(shown: T[], all: T[], selected: Set<string>): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const a of [...shown, ...all]) if (selected.has(a.id) && !seen.has(a.id)) { seen.add(a.id); out.push(a); }
  return out;
}

/**
 * What the bulk assignment does to customers, said before it is done. The one bulk assignment there
 * is (`POST /assignments/bulk`, the spreadsheet mapping's) gives every customer registered to the
 * agency to the new seller as their only seller - since 2026-12-22 only where the new seller becomes
 * the agency's MAIN seller (an agency with none); beside a main seller they become the co-seller and
 * the customers stay where they are. It is said plainly, and has to be ticked, because it is easy to
 * miss and has no undo.
 */
export const customersMoveWarning = (agencies: number, seller: string) =>
  `Customers move too. Every customer registered to ${agencies === 1 ? 'this agency' : `these ${agencies} agencies`} will be given to ${seller} ` +
  `wherever ${seller} becomes the main seller: ${seller} becomes each customer's only seller, and the seller they have now is taken off them. ` +
  `The customers' current sellers are not kept, so this cannot be undone from here.`;

export const ASSIGN_KEEPS_SELLERS =
  'The seller is added to each agency - sellers already on an agency stay on it - and each agency is marked as Focus. ' +
  'An agency with no main seller gets them as its main seller; one with a main seller gets them as its co-seller, and its customers stay. ' +
  'An agency that already has both is left out.';
