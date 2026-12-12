import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../common/current-user.decorator';
import { ReadTally } from '../common/partial-read';
import { bangkokToday, businessInstants, dayRangeFilter } from '../common/day-range';
import { ATTENDED_APPOINTMENT_STATUSES } from '../agency/relationship.rules';
import { appointmentKind, appointmentState, bucketsBetween, summaryPeriod, tally } from '../online-sale/online-summary.rules';
import { WorkLedgerService } from '../work-ledger/work-ledger.service';
import { ManagerReportService } from './manager-report.service';
import { monthOf } from './manager-report.rules';
import {
  AGENCY_TEAM_BASIS, agencyRows, agencyTeamSuggestions, appointmentBuckets, appointmentFigures, arrivalsOf, earlierVisitCounts, isRepeat,
  notClosedMoves, notClosedReason, repeatRows, tallyArrivals, teamBuckets, visitsPerCustomer, workFigures, type Arrival,
} from './agency-team.rules';

/** A guard on the reads summed in memory, as the Manager Report has. */
const READ_GUARD = 50_000;
/** Rows a figure's list carries to the page; the page says when there are more. */
const LIST_CAP = 1_500;

export interface AgencyTeamQuery { from?: string; to?: string; group?: string; employeeId?: string }

const VISIT_SELECT = {
  id: true, visitAt: true, customerName: true, customerPhone: true, leadId: true, agencyId: true, saleId: true, saleIds: true,
  visitType: true, purpose: true, customerKind: true, broughtCustomer: true, appointmentId: true, meetingMode: true, interestedProjects: true,
} as const;
const EARLIER_SELECT = {
  leadId: true, customerName: true, customerPhone: true, customerKind: true, agencyId: true, broughtCustomer: true, visitType: true, purpose: true,
} as const;

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const words = (v: string | null | undefined) => (v ?? '').trim().replace(/\s+/g, ' ').slice(0, 160);

/**
 * The Manager Report's "Agency sales team" report (owner, 2026-12-09, B15): every seller of the agency
 * team, what they did and what came of it, in total and by day, week or month, with the Summary report's
 * content for that team. Management only (manager-report.controller.ts, and `agencyTeam` refuses anybody
 * whose sight is not the whole company).
 *
 * The figures are counted by the rules the other pages already use (agency-team.rules.ts says which);
 * the work comes from the one work ledger the Manager Report reads, so a number here and the list it
 * opens (GET /manager-report/work) are the same records. About ten reads whatever the period, never one
 * per seller or per customer.
 */
@Injectable()
export class AgencyTeamService {
  private readonly logger = new Logger(AgencyTeamService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: WorkLedgerService,
    private readonly managerReport: ManagerReportService,
  ) {}

  async report(user: RequestUser, q: AgencyTeamQuery) {
    const now = new Date();
    const today = bangkokToday(now);
    const period = summaryPeriod(q ?? {}, today);
    const keys = dayRangeFilter(period.from, period.to, 'The report dates') as { gte: Date; lt: Date };
    const instants = businessInstants(keys) as { gte: Date; lt: Date };
    const reads = new ReadTally(this.logger, 'Agency sales team report');

    // who: the month's agency team, as the Manager Report's sellers' table, or the one person asked for
    const { sellers, one } = await this.managerReport.agencyTeam(user, monthOf(period.to), q?.employeeId, reads.emptyOn('the target list'));
    const team = new Set(sellers.map((e) => e.id));
    const teamUsers = sellers.map((e) => e.userId).filter(Boolean) as string[];
    const mine = (people: readonly string[]) => people.some((p) => team.has(p));

    const [work, visits, attended, appts, moves, stages, assignments, registered] = await Promise.all([
      // the core of the page: a failure here is an error, not a page of zeros
      this.ledger.load({ from: period.from, to: period.to }),
      this.prisma.officeVisit.findMany({ where: { visitAt: instants, deletedAt: null }, select: VISIT_SELECT, orderBy: { visitAt: 'asc' }, take: READ_GUARD })
        .catch(reads.emptyOn('office visits')),
      // the old form's arrivals: attended appointments of an agency (relationship.rules.ts)
      this.prisma.appointment.findMany({
        where: { apptDate: keys, deletedAt: null, agencyId: { not: null }, status: { in: [...ATTENDED_APPOINTMENT_STATUSES] } },
        select: {
          id: true, status: true, bringsCustomer: true, apptDate: true, customerName: true, leadId: true, agencyId: true, meetingMode: true,
          saleId: true, closerId: true, coSaleIds: true, createdById: true,
        },
        take: READ_GUARD,
      }).catch(reads.emptyOn('attended appointments')),
      teamUsers.length ? this.prisma.appointment.findMany({
        where: { apptDate: keys, deletedAt: null, OR: [{ saleId: { in: teamUsers } }, { coSaleIds: { hasSome: teamUsers } }] },
        select: {
          id: true, apptNo: true, apptDate: true, status: true, meetingMode: true, saleId: true, coSaleIds: true, leadId: true, customerName: true,
          cancelReason: true, agencyId: true,
        },
        orderBy: [{ apptDate: 'asc' }, { startTime: 'asc' }],
        take: READ_GUARD,
      }).catch(reads.emptyOn("the team's appointments")) : [],
      this.prisma.leadStatusHistory.findMany({
        where: { changedAt: instants }, select: { bookingId: true, newStage: true, changedAt: true, reason: true }, take: READ_GUARD,
      }).catch(reads.emptyOn('deal stage changes')),
      this.prisma.dealStage.findMany({ select: { key: true, isLost: true } }).catch(reads.emptyOn('the deal stages')),
      team.size ? this.prisma.agencyAssignment.findMany({
        where: { isActive: true, employeeId: { in: [...team] }, agency: { status: 'active' } }, select: { agencyId: true, employeeId: true }, take: READ_GUARD,
      }).catch(reads.emptyOn('the agencies assigned')) : [],
      team.size ? this.prisma.customerLead.findMany({
        where: { createdAt: instants, dataScope: { not: 'legacy' }, agencyId: { not: null }, ownerIds: { hasSome: [...team] } },
        select: { id: true, name: true, agencyId: true, ownerIds: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: READ_GUARD,
      }).catch(reads.emptyOn('customers registered by agencies')) : [],
    ]);

    const ofUsers = (ids: readonly (string | null | undefined)[]) =>
      [...new Set(ids.map((id) => (id ? work.personOfUser.get(id) : undefined)).filter((x): x is string => !!x))];
    const person = new Map(work.people.map((p) => [p.id, p]));
    const faces = (ids: readonly string[]) => ids.map((id) => ({ employeeId: id, name: person.get(id)?.name ?? '—' }));

    // ── customers who came ──────────────────────────────────────────────────────────────────────
    // An appointment whose arrival made an office visit is that visit. When the link cannot be read,
    // no appointment is counted on its own: a customer missing is better than one counted twice.
    const attendedIds = attended.map((a) => a.id);
    const linked = attendedIds.length ? await reads.of('attended appointments', this.prisma.officeVisit.findMany({
      where: { deletedAt: null, appointmentId: { in: attendedIds } }, select: { appointmentId: true },
    }), attendedIds.map((appointmentId) => ({ appointmentId }))) : [];
    const all = arrivalsOf({ visits, attended, appointmentIdsWithVisit: linked.map((v) => v.appointmentId), ofUsers, dayOf: bangkokToday });
    const arrivals = all.filter((a) => mine(a.people));

    // earlier visits of the same people, for "came more than once"
    const leadIds = [...new Set(all.map((a) => a.leadId).filter(Boolean))] as string[];
    const phones = [...new Set(visits.filter((v) => !v.leadId && v.customerPhone?.trim()).map((v) => v.customerPhone as string))];
    const before = leadIds.length || phones.length ? await this.prisma.officeVisit.findMany({
      where: {
        deletedAt: null, visitAt: { lt: instants.gte },
        OR: [...(leadIds.length ? [{ leadId: { in: leadIds } }] : []), ...(phones.length ? [{ leadId: null, customerPhone: { in: phones } }] : [])],
      },
      select: EARLIER_SELECT, take: READ_GUARD,
    }).catch(reads.emptyOn('earlier visits')) : [];
    const earlier = earlierVisitCounts(before);
    const perCustomer = visitsPerCustomer(all, earlier);
    const repeatOf = (c: string) => { const x = perCustomer.get(c); return !!x && isRepeat(x.inPeriod, x.before); };

    // ── the work: the ledger's records, the team's and the rest ────────────────────────────────
    const teamItems = work.items.filter((i) => mine(i.people));

    // ── deals that did not close, and the objections on the team's deals ───────────────────────
    const lostKeys = new Set(stages.filter((s) => s.isLost).map((s) => s.key));
    if (!stages.length) lostKeys.add('cancelled');
    const movedIds = [...new Set(moves.map((m) => m.bookingId))];
    const deals = movedIds.length ? await this.prisma.booking.findMany({
      where: { id: { in: movedIds }, deletedAt: null, dataScope: { not: 'legacy' } },
      select: {
        id: true, bookingNo: true, status: true, customerName: true, leadId: true, projectName: true, interestedProjects: true, unit: true,
        saleId: true, closerId: true, agencyId: true, agentName: true, lostReason: true, objection: true,
      },
      take: READ_GUARD,
    }).catch(reads.emptyOn('the deals that moved')) : [];
    const dealOf = new Map(deals.map((d) => [d.id, d]));
    const dealPeople = (d: (typeof deals)[number]) => ofUsers([d.saleId, d.closerId]);
    const notClosed = notClosedMoves(moves, new Map(deals.map((d) => [d.id, d.status])), lostKeys).flatMap((m) => {
      const d = dealOf.get(m.bookingId);
      if (!d) return [];
      const why = notClosedReason(d, m.reason);
      return [{
        id: d.id, bookingNo: d.bookingNo, day: bangkokToday(m.changedAt), stage: m.stage, customer: d.customerName || '—', leadId: d.leadId ?? null,
        project: d.projectName || d.interestedProjects?.[0] || '—', unit: d.unit || null, agencyId: d.agencyId ?? null,
        agencyText: d.agencyId ? null : (d.agentName?.trim() || null), people: dealPeople(d), reason: why.reason, given: why.given,
        objection: words(d.objection) || null,
      }];
    });
    const teamNotClosed = notClosed.filter((d) => mine(d.people));
    const objections = tally(deals.filter((d) => words(d.objection) && mine(dealPeople(d))).map((d) => ({ name: words(d.objection) })));

    // ── appointments of the team ───────────────────────────────────────────────────────────────
    const apptRows = appts.map((a) => ({
      id: a.id, apptNo: a.apptNo, day: ymd(a.apptDate), status: a.status, meetingMode: a.meetingMode, leadId: a.leadId ?? null,
      customer: a.customerName?.trim() || null, reason: a.cancelReason?.trim() || null, agencyId: a.agencyId ?? null,
      people: ofUsers([a.saleId, ...(a.coSaleIds ?? [])]),
    }));
    const apptCount = (rows: typeof apptRows) => {
      const f = appointmentFigures(rows, today);
      const sum = (k: 'booked' | 'held' | 'noShow' | 'cancelled') => f.viewing[k] + f.sales[k] + f.other[k];
      return { booked: sum('booked'), held: sum('held'), noShow: sum('noShow'), cancelled: sum('cancelled'), viewings: f.viewing.booked };
    };

    // ── agencies: assigned, and every one named by the team's records ──────────────────────────
    const assignedTo = new Map<string, Set<string>>();
    for (const a of assignments) assignedTo.set(a.employeeId, (assignedTo.get(a.employeeId) ?? new Set<string>()).add(a.agencyId));
    const registeredRows = registered.map((l) => ({ id: l.id, name: l.name, at: l.createdAt.toISOString(), agencyId: l.agencyId, people: l.ownerIds.filter((p) => team.has(p)) }));
    const agencies = agencyRows({ items: teamItems, arrivals, registered: registeredRows, notClosed: teamNotClosed, repeat: repeatOf });

    // ── each seller, and the team ─────────────────────────────────────────────────────────────
    const sellerRows = sellers.map((e) => {
      const has = (people: readonly string[]) => people.includes(e.id);
      const w = workFigures(teamItems.filter((i) => has(i.people)));
      return {
        employeeId: e.id, name: e.name, code: e.code, position: e.position, team: e.team?.name ?? null, photoUrl: e.photoUrl || e.user?.photoUrl || null,
        agenciesAssigned: assignedTo.get(e.id)?.size ?? 0,
        work: w,
        registered: registeredRows.filter((l) => has(l.people)).length,
        customers: tallyArrivals(arrivals.filter((a) => has(a.people)), repeatOf),
        appointments: apptCount(apptRows.filter((a) => has(a.people))),
        notClosed: teamNotClosed.filter((d) => has(d.people)).length,
      };
    }).sort((a, b) => b.work.sold - a.work.sold || b.customers.brought.customers - a.customers.brought.customers
      || (b.work.visitAgency + b.work.calls) - (a.work.visitAgency + a.work.calls) || a.name.localeCompare(b.name));
    const restItems = one ? [] : work.items.filter((i) => !mine(i.people));
    const restArrivals = one ? [] : all.filter((a) => !mine(a.people));
    const totalWork = workFigures(teamItems);
    const appointments = appointmentFigures(apptRows, today);
    const customers = tallyArrivals(arrivals, repeatOf);

    // ── names of the agencies everything names ─────────────────────────────────────────────────
    const repeat = repeatRows(all, earlier).filter((r) => r.people.some((p) => team.has(p)));
    const agencyIds = [...new Set([
      ...agencies.map((a) => a.agencyId), ...arrivals.map((a) => a.agencyId), ...apptRows.map((a) => a.agencyId), ...teamNotClosed.map((d) => d.agencyId),
    ].filter(Boolean))] as string[];
    const agencyNames = agencyIds.length ? await this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true } })
      .catch(reads.emptyOn('agency names')) : [];
    const agency = new Map(agencyNames.map((a) => [a.id, a]));
    const agencyName = (id: string | null) => (id ? agency.get(id)?.name ?? '—' : null);
    const buckets = bucketsBetween(period.from, period.to, period.group);
    const arrivalRow = (a: Arrival) => ({
      id: a.id, source: a.source, recordId: a.recordId, day: a.date, customer: a.customer, name: a.name, leadId: a.leadId,
      agencyId: a.agencyId, agency: agencyName(a.agencyId), people: a.people, faces: faces(a.people),
      brought: a.brought, withAppointment: a.withAppointment, viewing: a.viewing, repeat: repeatOf(a.customer),
    });

    return {
      from: period.from, to: period.to, days: period.days, group: period.group, buckets, today,
      person: one ? { employeeId: one.id, name: one.name } : null,
      incomplete: reads.incomplete || work.status.incomplete,
      missing: [...new Set([...reads.missing, ...work.status.missing])],
      basis: AGENCY_TEAM_BASIS,
      sources: { mango: { connected: work.rooms.mangoOn, syncedAt: work.rooms.mangoSyncedAt } },
      sellers: sellerRows,
      totals: {
        sellers: sellerRows.length,
        agenciesAssigned: new Set(assignments.map((a) => a.agencyId)).size,
        work: totalWork,
        registered: registeredRows.length,
        customers,
        appointments: apptCount(apptRows),
        notClosed: teamNotClosed.length,
      },
      /** What names nobody on the team: a visit nobody was assigned to, an online seller's, a room sold under a name nobody has. */
      rest: one ? null : { work: workFigures(restItems), customers: tallyArrivals(restArrivals, repeatOf) },
      byBucket: teamBuckets(buckets, period.group, teamItems, arrivals),
      appointments: { ...appointments, byBucket: appointmentBuckets(buckets, period.group, apptRows) },
      agencies: agencies.slice(0, LIST_CAP).map((a) => ({ ...a, code: agency.get(a.agencyId)?.code ?? null, name: agency.get(a.agencyId)?.name ?? '—', faces: faces(a.people) })),
      agencyCount: agencies.length,
      repeat: {
        customers: customers.customers,
        repeat: customers.repeat,
        viewings: customers.viewings,
        rows: repeat.slice(0, LIST_CAP).map((r) => ({
          ...r, agencies: r.agencyIds.map((id) => agencyName(id)).filter(Boolean) as string[], faces: faces(r.people.filter((p) => team.has(p))),
        })),
      },
      notClosed: {
        deals: teamNotClosed.length,
        missed: teamNotClosed.filter((d) => d.stage === 'missed').length,
        cancelled: teamNotClosed.filter((d) => d.stage === 'cancelled').length,
        noReason: teamNotClosed.filter((d) => !d.given).length,
        reasons: tally(teamNotClosed.map((d) => ({ name: d.reason }))).slice(0, 15),
        objections: objections.slice(0, 15),
      },
      projects: {
        sold: tally(teamItems.filter((i) => i.kinds.includes('sold')).map((i) => ({ name: i.project?.trim() || 'Project not recorded' }))).slice(0, 15),
        interest: tally(arrivals.flatMap((a) => a.projects.map((name) => ({ name })))).slice(0, 15),
      },
      suggestions: agencyTeamSuggestions({
        work: { reportable: totalWork.reportable, reportsMissing: totalWork.reportsMissing },
        notClosed: { deals: teamNotClosed.length, noReason: teamNotClosed.filter((d) => !d.given).length },
        appointments: { due: appointments.due, noShow: appointments.noShow },
        sellers: sellerRows.map((s) => ({
          name: s.name, visitAgency: s.work.visitAgency, brought: s.customers.brought.customers, agenciesAssigned: s.agenciesAssigned, agenciesWorked: s.work.agencies,
        })),
      }),
      lists: {
        cap: LIST_CAP,
        // the newest first: the visits are read oldest first, and a sort keeps that order inside a day
        arrivals: [...arrivals].reverse().sort((a, b) => b.date.localeCompare(a.date)).slice(0, LIST_CAP).map(arrivalRow),
        appointments: [...apptRows].reverse().slice(0, LIST_CAP).map((a) => ({
          id: a.id, apptNo: a.apptNo, day: a.day, customer: a.customer, leadId: a.leadId, kind: appointmentKind(a), state: appointmentState(a.status),
          reason: a.reason, agencyId: a.agencyId, agency: agencyName(a.agencyId), people: a.people, faces: faces(a.people),
        })),
        notClosed: teamNotClosed.slice(0, LIST_CAP).map((d) => ({ ...d, agency: agencyName(d.agencyId) ?? d.agencyText, faces: faces(d.people) })),
        registered: registeredRows.slice(0, LIST_CAP).map((l) => ({ ...l, agency: agencyName(l.agencyId), faces: faces(l.people) })),
      },
    };
  }
}
