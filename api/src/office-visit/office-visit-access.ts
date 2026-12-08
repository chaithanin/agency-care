/**
 * Who may open an office visit (moved out of OfficeVisitService, 2026-12-08, so its chat asks the same
 * rule instead of a copy of it). Decided on the PERMANENT role.
 *
 *   manager / super_admin / admin             every visit
 *   the salespeople on it, and its creator    their own
 *   Agency Support Manager, Businessman       every visit
 */
export const OFFICE_VISIT_ADMINS = ['manager', 'super_admin', 'admin'];
const MANAGER_POSITIONS = ['agency_support_manager', 'businessman'];

export interface OfficeVisitPeople { createdById?: string | null; saleId?: string | null; saleIds?: string[] | null }

export const isOnOfficeVisit = (row: OfficeVisitPeople, userId: string): boolean =>
  row.createdById === userId || row.saleId === userId || (Array.isArray(row.saleIds) && row.saleIds.includes(userId));

export function mayOpenOfficeVisit(actor: { userId: string; role: string; position?: string | null }, row: OfficeVisitPeople): boolean {
  return OFFICE_VISIT_ADMINS.includes(actor.role) || isOnOfficeVisit(row, actor.userId) || MANAGER_POSITIONS.includes(String(actor.position ?? ''));
}
