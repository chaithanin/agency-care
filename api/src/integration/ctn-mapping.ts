/**
 * How Agency Care's records map onto the contract CTN Booking expects.
 *
 * Kept apart from the services so the two decisions with real product weight —
 * which agency fields cross the boundary, and how a role becomes a CTN role —
 * are in one small, reviewable place rather than buried in a dispatcher.
 */

import type { UserRole } from '@prisma/client';

/** The events CTN's /api/v1/webhooks/agency-care receiver understands. */
export type CtnAgencyEventType = 'agency.created' | 'agency.updated' | 'agency.suspended';

/**
 * The subset of an Agency row CTN needs.
 *
 * `agencyId` is the join key: it is Agency Care's `code`, which CTN stores as
 * `agencyCareAgencyId`. Nothing here is customer data — a name, a code, a status
 * and the tiering, all of which CTN already models or safely ignores.
 */
export interface CtnAgencyData {
  agencyId: string;
  agencyName: string;
  status: string;
  level?: string;
  tier?: string;
  agreementExpiry?: string;
}

/** Projects an Agency row onto the CTN payload. Never includes contact details. */
export const toCtnAgencyData = (agency: {
  code: string;
  name: string;
  status: string;
  level?: string | null;
  tier?: string | null;
  agreementExpiry?: Date | null;
}): CtnAgencyData => ({
  agencyId: agency.code,
  agencyName: agency.name,
  status: agency.status,
  level: agency.level ?? undefined,
  tier: agency.tier ?? undefined,
  agreementExpiry: agency.agreementExpiry ? agency.agreementExpiry.toISOString() : undefined,
});

/**
 * Whether an agency's status means CTN should suspend it.
 *
 * Only `active` lets an agency operate in CTN; anything else — inactive,
 * blacklisted, a lapsed agreement marked on the row — maps to `agency.suspended`
 * so a booking cannot be raised against an agency that should no longer trade.
 */
export const isSuspendedStatus = (status: string): boolean =>
  status.toLowerCase() !== 'active';

/**
 * Maps an Agency Care role onto a CTN Booking agency role.
 *
 * CTN's roles are agency-side only (owner/manager/agent/viewer); it rejects any
 * `gtg_*` role arriving over SSO. Agency Care's field staff are GTG's own team,
 * so they are given an agency-side role scoped to the agency they are opening —
 * a manager can approve, a rep can hold and quote, a read-only role can only
 * look.
 *
 * This is a policy decision, deliberately conservative, and the single place to
 * change it. It should be reviewed against how agencies actually delegate work.
 */
export const toCtnRole = (
  role: UserRole,
): 'agency_owner' | 'agency_manager' | 'agency_agent' | 'agency_viewer' => {
  switch (role) {
    case 'super_admin':
    case 'admin':
    case 'manager':
      return 'agency_owner';
    case 'closer':
    case 'sales':
    case 'agency_user':
      return 'agency_agent';
    default:
      // hr, marketing, staff, read_only — no transactional authority in CTN.
      return 'agency_viewer';
  }
};
