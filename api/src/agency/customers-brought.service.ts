import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CustomerSightService } from '../common/customer-sight';
import { RequestUser } from '../common/current-user.decorator';
import { applyCap, cappedTake } from '../common/capped-list';
import { AgencyService } from './agency.service';
import { ATTENDED_APPOINTMENT_STATUSES, officeVisitsOfAgencyWhere } from './relationship.rules';
import {
  CUSTOMERS_BROUGHT_BASIS, agencyPhoneKeys, broughtAppointments, buildCustomersBrought,
  type BroughtLead,
} from './customers-brought.rules';

/** Rows read per source. A guard against a runaway read, not a working limit; `truncated` says when hit. */
export const CUSTOMERS_BROUGHT_CAP = 5000;

const LEAD_SELECT = {
  id: true, name: true, phone: true, mobile: true, agencyId: true, ownerIds: true, closerIds: true, teamId: true,
  ownerName: true, primaryType: true, status: true, createdAt: true, originalCreatedAt: true,
} as const;

/**
 * `GET /agencies/:id/customers-brought` - every customer the agency has brought us, one row each
 * (owner, 2026-12-10). The rules, and why each source is read the way it is, are in
 * customers-brought.rules.ts; this only reads the rows.
 *
 * Whoever may open the agency may read it (`assertCanOpen`, the check every `:id` route makes). The
 * rows of customers outside the reader's own customer sight come back masked - see the rules.
 */
@Injectable()
export class CustomersBroughtService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly agencies: AgencyService,
    private readonly sight: CustomerSightService,
  ) {}

  async forAgency(user: RequestUser, agencyId: string) {
    await this.agencies.assertCanOpen(agencyId, user);
    const take = cappedTake(CUSTOMERS_BROUGHT_CAP);

    const [sight, stages, agency, staff, leadRows, visitRows, attendedRows, dealRows] = await Promise.all([
      this.sight.sightFor(user),
      this.prisma.dealStage.findMany({ select: { key: true, label: true, sortOrder: true, isWon: true, isLost: true } }),
      this.prisma.agency.findUnique({ where: { id: agencyId }, select: { phone: true, whatsapp: true } }),
      this.prisma.agencyStaff.findMany({ where: { agencyId }, select: { phone: true } }),
      this.prisma.customerLead.findMany({ where: { agencyId }, select: LEAD_SELECT, orderBy: { createdAt: 'desc' }, take }),
      this.prisma.officeVisit.findMany({
        where: { ...officeVisitsOfAgencyWhere(agencyId), broughtCustomer: 'yes' },
        select: {
          id: true, agencyId: true, broughtCustomer: true, visitAt: true, customerName: true, customerPhone: true,
          leadId: true, appointmentId: true, saleId: true, saleIds: true, closerId: true, createdById: true,
        },
        orderBy: { visitAt: 'desc' },
        take,
      }),
      this.prisma.appointment.findMany({
        where: { agencyId, deletedAt: null, status: { in: [...ATTENDED_APPOINTMENT_STATUSES] } },
        select: {
          id: true, status: true, bringsCustomer: true, startTime: true, apptDate: true, customerName: true, leadId: true,
          saleId: true, closerId: true, coSaleIds: true, createdById: true,
        },
        orderBy: { startTime: 'desc' },
        take,
      }),
      this.prisma.booking.findMany({
        where: { agencyId, deletedAt: null },
        select: {
          id: true, status: true, leadId: true, customerName: true, customerPhone: true, agentPhone: true, unitCount: true,
          sellingPrice: true, discount: true, dealType: true, rentMonthly: true, rentMonths: true,
          createdAt: true, originalCreatedAt: true, stageChangedAt: true, soldAt: true,
          saleId: true, closerId: true, createdById: true,
        },
        orderBy: { createdAt: 'desc' },
        take,
      }),
    ]);
    const leads = applyCap(leadRows, CUSTOMERS_BROUGHT_CAP);
    const visits = applyCap(visitRows, CUSTOMERS_BROUGHT_CAP);
    const attended = applyCap(attendedRows, CUSTOMERS_BROUGHT_CAP);
    const deals = applyCap(dealRows, CUSTOMERS_BROUGHT_CAP);

    // Every live office visit of an attended appointment, whatever its answer: the door's answer decides
    // whether the appointment brought a customer, and an arrival is counted once in the visits total.
    const attendedIds = attended.rows.map((a) => a.id);
    const arrivalVisits = attendedIds.length
      ? await this.prisma.officeVisit.findMany({
          where: { deletedAt: null, appointmentId: { in: attendedIds } },
          select: { appointmentId: true, agencyId: true, broughtCustomer: true },
        })
      : [];
    const visitByAppointment = new Map(arrivalVisits.filter((v) => v.appointmentId).map((v) => [v.appointmentId as string, v]));
    const appointments = broughtAppointments(attended.rows, visitByAppointment);

    // Leads the visits, appointments and deals name that are not registered to this agency
    const known = new Set(leads.rows.map((l) => l.id));
    const named = [...new Set([...visits.rows, ...appointments, ...deals.rows].map((r) => r.leadId).filter((x): x is string => !!x && !known.has(x)))];
    const otherLeads = named.length
      ? await this.prisma.customerLead.findMany({ where: { id: { in: named } }, select: LEAD_SELECT })
      : [];
    const allLeads: BroughtLead[] = [...leads.rows, ...otherLeads];

    // Names for the sellers: the leads' owners (Employee ids), the sales on deals, visits, appointments (User ids)
    const employeeIds = [...new Set(allLeads.flatMap((l) => l.ownerIds ?? []))];
    const userIds = [...new Set([...deals.rows, ...visits.rows, ...appointments].map((r) => r.saleId).filter((x): x is string => !!x))];
    const [employees, users] = await Promise.all([
      employeeIds.length ? this.prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true } }) : [],
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
    ]);

    const { rows, totals } = buildCustomersBrought({
      agencyId,
      leads: allLeads,
      visits: visits.rows,
      appointments,
      deals: deals.rows,
      stages,
      agencyKeys: agencyPhoneKeys([agency?.phone, agency?.whatsapp, ...staff.map((s) => s.phone), ...deals.rows.map((d) => d.agentPhone)]),
      appointmentIdsWithOfficeVisit: arrivalVisits.map((v) => v.appointmentId),
      sight,
      employeeNames: new Map(employees.map((e) => [e.id, e.name])),
      userNames: new Map(users.map((u) => [u.id, u.name])),
    });

    return {
      rows,
      totals,
      basis: CUSTOMERS_BROUGHT_BASIS,
      truncated: leads.truncated || visits.truncated || attended.truncated || deals.truncated,
      cap: CUSTOMERS_BROUGHT_CAP,
    };
  }
}
