import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../common/current-user.decorator';
import { CustomerSightService, agencySightWhere, leadSightWhere } from '../common/customer-sight';
import { WorkVisibilityService } from '../common/work-visibility';

/**
 * Who may READ an appointment, and which of them they may read in full (2026-11-11, 2026-12-10).
 *
 * ── Why this file exists ───────────────────────────────────────────────────
 *
 * `GET /appointments/:id` had no check at all until 2026-11-11, and the lists that link to it each
 * held their own copy of the read rule — the All Appointments list, the Dashboard and My Day
 * disagreed, so a row visible on one screen opened as "not found" from it. A read gate must be at
 * least as wide as the widest list that links to it, so there is ONE rule and it lives here.
 * `agency-care-two-rules-one-person` is this codebase's most repeated defect; the fix is never a
 * second copy.
 *
 * ── The rule (owner, 2026-12-10) ───────────────────────────────────────────
 *
 * "Every seller can only see this customer and agency list, only if we add him to deals he can see
 * and join activities." Built on `common/customer-sight.ts`, which says who a person's customers
 * and agencies are:
 *
 *   company   manager, super_admin, admin    every appointment
 *   everyone else                            an appointment is IN SIGHT when
 *                                              · they (or, for the leader set on a team, a member
 *                                                of it) are its sale, closer, creator, a co-sale or
 *                                                a participant;
 *                                              · its customer (`leadId`) is theirs or one of their
 *                                                deals' ("join activities");
 *                                              · its agency is theirs or one of their deals'.
 *
 * The closer ROLE no longer means "the team": only the leader set on a team (Team.leaderId) sees
 * that team's appointments, as the shared sight already decides.
 *
 * Gallery appointments (meetingMode set) stay on every internal account's screens as a SLOT — the
 * gallery is one room, and people need to see it is busy — but one outside the caller's sight comes
 * back with the customer's identity blanked (`maskAppointment`). Old-form appointments outside it
 * are not returned at all.
 */
export type AppointmentSight =
  | { all: true }
  | {
      all: false;
      /** Users whose appointments are in view: themselves, or the team they lead. */
      userIds: string[];
      /** The same people as Employee ids — visit plans are kept by employee. */
      employeeIds: string[];
      /** The customers in sight (own, team, deals). */
      leadIds: string[];
      /** The agencies in sight (assigned, team, deals). */
      agencyIds: string[];
    };

/** A team lead's book is a few thousand at most; this only stops a runaway read, like DEAL_CAP. */
const SIGHT_CAP = 5000;

/** The shared sight, built from the database alone — callers that tests construct by hand have no injector. */
export function customerSightOf(prisma: PrismaService): CustomerSightService {
  return new CustomerSightService(prisma, new WorkVisibilityService(prisma));
}

/** This person's appointment sight. Nothing is read for a manager. */
export async function appointmentSightFor(
  prisma: PrismaService,
  user: RequestUser,
  sights: CustomerSightService = customerSightOf(prisma),
): Promise<AppointmentSight> {
  const s = await sights.sightFor(user);
  if (s.all) return { all: true };
  const [leads, agencies] = await Promise.all([
    prisma.customerLead.findMany({ where: leadSightWhere(s) ?? {}, select: { id: true }, take: SIGHT_CAP }),
    prisma.agency.findMany({ where: agencySightWhere(s) ?? {}, select: { id: true }, take: SIGHT_CAP }),
  ]);
  return {
    all: false,
    userIds: s.userIds,
    employeeIds: s.employeeIds,
    leadIds: [...new Set([...s.dealLeadIds, ...leads.map((l) => l.id)])],
    agencyIds: [...new Set([...s.dealAgencyIds, ...agencies.map((a) => a.id)])],
  };
}

/** The appointments in sight, as OR branches; `null` = no limit. Gallery slots are NOT included. */
export function appointmentSightOr(a: AppointmentSight): Prisma.AppointmentWhereInput[] | null {
  if (a.all) return null;
  const ids = a.userIds;
  const or: Prisma.AppointmentWhereInput[] = [
    { saleId: { in: ids } },
    { closerId: { in: ids } },
    { createdById: { in: ids } },
    { coSaleIds: { hasSome: ids } },
    { participantIds: { hasSome: ids } },
  ];
  if (a.leadIds.length) or.push({ leadId: { in: a.leadIds } });
  if (a.agencyIds.length) or.push({ agencyId: { in: a.agencyIds } });
  return or;
}

/**
 * What a list may return: the appointments in sight, plus every gallery slot (blanked by
 * `maskAppointment` when it is not in sight). `null` = no limit.
 */
export function appointmentReadOr(a: AppointmentSight): Prisma.AppointmentWhereInput[] | null {
  const own = appointmentSightOr(a);
  return own ? [{ meetingMode: { not: null } }, ...own] : null;
}

/** The fields of a row the in-sight test reads. */
export type AppointmentKeys = {
  saleId?: string | null;
  closerId?: string | null;
  createdById?: string | null;
  coSaleIds?: string[] | null;
  participantIds?: string[] | null;
  leadId?: string | null;
  agencyId?: string | null;
};

/** Is this row in sight? The same test as `appointmentSightOr`, for a row already read. */
export function appointmentInSight(a: AppointmentSight, row: AppointmentKeys): boolean {
  if (a.all) return true;
  const mine = (id?: string | null) => !!id && a.userIds.includes(id);
  if (mine(row.saleId) || mine(row.closerId) || mine(row.createdById)) return true;
  if ((row.coSaleIds ?? []).some(mine) || (row.participantIds ?? []).some(mine)) return true;
  if (row.leadId && a.leadIds.includes(row.leadId)) return true;
  return !!row.agencyId && a.agencyIds.includes(row.agencyId);
}

/** What a slot outside the caller's sight says in place of the customer. */
export const HIDDEN_CUSTOMER_LABEL = 'Booked (customer hidden)';

/** Fields blanked on a slot outside the caller's sight. */
const IDENTITY_FIELDS = [
  'customerName', 'contactPerson', 'contactPhone', 'notes', 'purpose', 'cancelReason',
  'leadId', 'agencyId', 'agency', 'lead', 'report',
] as const;

/**
 * The identity of an appointment, blanked: the customer, the contact and the phone, the agency, and
 * the free-text fields that commonly carry a name or a number. The slot itself — when, what kind,
 * its status, who is working it — is left, because that is what "the gallery is busy" needs.
 * `identityHidden` tells the page why the name is missing.
 */
export function maskAppointment<T extends object>(row: T): T & { identityHidden: true } {
  const out: Record<string, unknown> = { ...row, identityHidden: true };
  for (const k of IDENTITY_FIELDS) if (k in out) out[k] = null;
  if ('attachments' in out) out.attachments = [];
  return out as T & { identityHidden: true };
}

/** Each row as this person may see it: in full when in sight, blanked when only its slot is. */
export function appointmentsFor<T extends AppointmentKeys & object>(a: AppointmentSight, rows: T[]): T[] {
  return a.all ? rows : rows.map((r) => (appointmentInSight(a, r) ? r : maskAppointment(r)));
}

/**
 * Visit plans in sight: the person's own (or their team's, for a team lead), the ones they attended,
 * and the ones at an agency in sight. `null` = no limit. The dashboard and the calendar list plans
 * beside appointments, so they take the same sight rather than a looser one.
 */
export function visitPlanSightWhere(a: AppointmentSight): Prisma.VisitPlanWhereInput | null {
  if (a.all) return null;
  const or: Prisma.VisitPlanWhereInput[] = [{ employee: { userId: { in: a.userIds } } }];
  if (a.employeeIds.length) {
    or.push({ employeeId: { in: a.employeeIds } }, { attendees: { some: { employeeId: { in: a.employeeIds } } } });
  }
  if (a.agencyIds.length) or.push({ agencyId: { in: a.agencyIds } });
  return { OR: or };
}

/** Office visits (and the next plans written on them) in sight, by the same reading. `null` = no limit. */
export function officeVisitSightWhere(a: AppointmentSight): Prisma.OfficeVisitWhereInput | null {
  if (a.all) return null;
  const ids = a.userIds;
  const or: Prisma.OfficeVisitWhereInput[] = [
    { saleId: { in: ids } },
    { saleIds: { hasSome: ids } },
    { closerId: { in: ids } },
    { createdById: { in: ids } },
    { followUpResponsibleId: { in: ids } },
  ];
  if (a.leadIds.length) or.push({ leadId: { in: a.leadIds } });
  if (a.agencyIds.length) or.push({ agencyId: { in: a.agencyIds } });
  return { OR: or };
}
