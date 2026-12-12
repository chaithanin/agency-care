import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { PROGRESS_SELECT, progressOf, workedWhere } from '../common/activity-progress';
import { bangkokToday, BUSINESS_TIME_ZONE, businessInstants, dayRangeFilter, isDayString } from '../common/day-range';
import { ReadTally } from '../common/partial-read';
import { SELLING_POSITIONS } from '../common/positions';
import { NO_TEAM_MESSAGE, WorkVisibilityService } from '../common/work-visibility';
import {
  OFFICE_VISIT_WRITTEN_SELECT, PLAN_WRITTEN_SELECT, officeVisitWritten, planWritten, readPlanConversations, withoutSystemTags,
} from '../common/written-report';
import { connectedCallWhere } from '../calling/agency-phone-match.rules';
import { isRental, salesValueOf } from '../deals/deal-kind';
import { holdingSideOf } from '../deals/holding-bucket.rules';
import { sellerIdsOf } from '../report/seller-dashboard.rules';
import { reportsFor } from '../visit/visit-attendees.rules';
import { RoomSalesService, type RoomSales } from './room-sales.service';
import { sameRoom, type RoomRow } from './room-sales.rules';
import { APPOINTMENT_DONE_STATUSES } from '../agency-matrix/matrix-letters.rules';
import {
  BLANK, MARK_WORK_LETTERS, WORK_KINDS, WORK_KIND_INFO, WorkItem, WorkKind, appointmentKinds, byAgency, byPerson, dealKind, isWorkKind,
  markKinds, matchesWords, newestFirst, officeVisitKinds, planKinds, sumOf, withoutRepeats,
} from './work-ledger.rules';

const READ_GUARD = 50_000;
/** Rows one page of a list carries. */
export const ITEM_PAGE = 100;

const PERSON_SELECT = {
  id: true, name: true, code: true, position: true, isActive: true, userId: true, teamId: true, photoUrl: true,
  team: { select: { name: true } }, user: { select: { photoUrl: true } },
} as const;
interface Person {
  id: string; name: string; code: string | null; position: string | null; isActive: boolean; userId: string | null;
  teamId: string | null; photoUrl: string | null; team: { name: string } | null; user: { photoUrl: string | null } | null;
}
const PLAN_SELECT = {
  id: true, planTime: true, employeeId: true, agencyId: true, workflowTemplate: true, actionType: true, plannedCommunicationType: true,
  ...PROGRESS_SELECT, ...PLAN_WRITTEN_SELECT,
  report: { select: { ...PLAN_WRITTEN_SELECT.report.select, visitType: true } },
  attendees: { select: { employeeId: true } },
} as const;

export interface LedgerQuery { from?: string; to?: string; employeeId?: string; agencyId?: string; teamId?: string }
export type ItemQuery = LedgerQuery & { kind?: string; search?: string; skip?: string; agenciesOnly?: string; report?: string };
export interface Ledger {
  from: string; to: string; today: string;
  items: WorkItem[];
  people: Person[];
  personOfUser: Map<string, string>;
  rooms: RoomSales;
  status: { incomplete: boolean; missing: string[] };
}

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: BUSINESS_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const photoOf = (e: Person) => e.photoUrl || e.user?.photoUrl || null;
const sells = (p: Person) => p.isActive && !!p.userId && (SELLING_POSITIONS as readonly string[]).includes(p.position ?? '');

/**
 * Reads every record of the sales team's work in a period and turns it into the one list the reports
 * count (work-ledger.rules.ts says what each record is and what is counted once).
 *
 * `load` is for another service that counts a period (KPI, Manager Report). `sellers`, `agencies` and
 * `items` are the three questions the pages ask, limited to the people the reader may see: everyone for
 * a manager, the team for its closer, themselves for a salesperson.
 */
@Injectable()
export class WorkLedgerService {
  private readonly logger = new Logger(WorkLedgerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rooms: RoomSalesService,
    private readonly visibility: WorkVisibilityService,
  ) {}

  rangeOf(q: { from?: string; to?: string }) {
    const today = bangkokToday();
    const from = q.from?.trim() || `${today.slice(0, 7)}-01`;
    const to = q.to?.trim() || (from > today ? from : today);
    if (!isDayString(from) || !isDayString(to)) throw new BadRequestException('The dates must be real days, yyyy-mm-dd.');
    if (from > to) throw new BadRequestException('The first day is after the last day.');
    const keys = dayRangeFilter(from, to, 'The report dates') as { gte: Date; lt: Date };
    return { today, from, to, keys, instants: businessInstants(keys) as { gte: Date; lt: Date } };
  }

  async load(q: { from?: string; to?: string }, texts = false): Promise<Ledger> {
    const { today, from, to, keys, instants } = this.rangeOf(q);
    const reads = new ReadTally(this.logger, 'Work ledger');
    const [people, plans, visits, calls, moves, stages, rooms, marks, appointments] = await Promise.all([
      this.prisma.employee.findMany({ select: PERSON_SELECT, orderBy: { name: 'asc' } }) as Promise<Person[]>,
      this.prisma.visitPlan.findMany({ where: { planDate: keys, AND: [workedWhere()] }, select: PLAN_SELECT, take: READ_GUARD })
        .catch(reads.emptyOn('visits, calls and messages')),
      this.prisma.officeVisit.findMany({
        where: { visitAt: instants, deletedAt: null },
        select: {
          id: true, visitAt: true, customerName: true, leadId: true, agencyId: true, newAgencyName: true, saleId: true, saleIds: true,
          visitType: true, purpose: true, customerKind: true, broughtCustomer: true, interestedProjects: true, unitNo: true, ...OFFICE_VISIT_WRITTEN_SELECT,
        },
        take: READ_GUARD,
      }).catch(reads.emptyOn('office visits')),
      this.prisma.callHistory.findMany({
        where: { startedAt: instants, agencyId: { not: null }, ...connectedCallWhere() },
        select: { id: true, startedAt: true, agencyId: true, employeeId: true, direction: true, contactName: true, deviceName: true, durationSec: true, summary: true, followUp: true },
        take: READ_GUARD,
      }).catch(reads.emptyOn('the phone log')),
      this.prisma.leadStatusHistory.findMany({
        where: { changedAt: instants }, orderBy: { changedAt: 'asc' },
        select: { bookingId: true, oldStage: true, oldSubStatus: true, newStage: true, newSubStatus: true, changedAt: true, reason: true },
        take: READ_GUARD,
      }).catch(reads.emptyOn('the deal board')),
      this.prisma.dealStage.findMany({ select: { key: true, isWon: true } }).catch(reads.emptyOn('the deal stages')),
      this.rooms.load(instants, reads),
      // V, U, B, C and L ticked on the Agency Matrix; most have a plan too, and withoutRepeats keeps one
      this.prisma.agencyActivityMark.findMany({
        where: { date: keys, status: 'done', activityType: { in: [...MARK_WORK_LETTERS] } },
        select: { id: true, agencyId: true, employeeId: true, date: true, activityType: true, status: true, note: true, reason: true, purpose: true, customerName: true },
        take: READ_GUARD,
      }).catch(reads.emptyOn('the Agency Matrix')),
      // the old U / V / C / B appointments that took place: they tick the Matrix and make no plan
      this.prisma.appointment.findMany({
        where: { apptDate: keys, deletedAt: null, meetingMode: null, agencyId: { not: null }, status: { in: APPOINTMENT_DONE_STATUSES } },
        select: {
          id: true, apptNo: true, apptDate: true, startTime: true, agencyId: true, saleId: true, closerId: true, createdById: true,
          apptType: true, status: true, meetingMode: true, customerName: true, purpose: true, notes: true,
          report: { select: { result: true, topics: true, salesOpportunity: true, remarks: true } },
        },
        take: READ_GUARD,
      }).catch(reads.emptyOn('appointments')),
    ]);
    const personOfUser = new Map(people.filter((p) => p.userId).map((p) => [p.userId as string, p.id]));
    const ofUsers = (ids: readonly (string | null | undefined)[]) =>
      [...new Set(ids.map((id) => (id ? personOfUser.get(id) : undefined)).filter((x): x is string => !!x))];
    const talks = texts
      ? await readPlanConversations(this.prisma, plans.map((p) => p.id), reads.emptyOn('the conversation logs'))
      : new Map<string, string>();

    const items: WorkItem[] = [];
    for (const p of plans) {
      const kinds = planKinds(p as never);
      if (!kinds.length) continue;
      items.push({
        ...BLANK, id: `plan:${p.id}`, recordId: p.id, source: 'plan', kinds, date: p.planDate.toISOString().slice(0, 10), time: p.planTime ?? null,
        people: reportsFor(p.employeeId, p.attendees ?? []), agencyId: p.agencyId ?? null,
        written: texts ? planWritten(p, talks.get(p.id)) : null, reportState: progressOf(p, today).reportState,
      });
    }
    // The words of an appointment or a tick are on the row already read, so they are always given
    // (`texts` saves the conversation logs of the plans, a read of its own). Its report is the meeting
    // report of the appointment, or what was typed on the tick; without one it is missing, as a plan's is.
    for (const a of appointments) {
      const kinds = appointmentKinds(a);
      if (!kinds.length) continue;
      // credited as the Matrix credits it: the seller (or whoever booked it), and the closer who came
      const people = ofUsers([a.saleId || a.createdById, a.closerId]);
      const report = [a.report?.result, a.report?.topics, a.report?.salesOpportunity, a.report?.remarks].map((x) => x?.trim()).filter(Boolean);
      items.push({
        ...BLANK, id: `appointment:${a.id}`, recordId: a.id, source: 'appointment', kinds, date: a.apptDate.toISOString().slice(0, 10), time: clock.format(a.startTime),
        people, sellerText: people.length ? null : 'No seller on the appointment', agencyId: a.agencyId, customer: a.customerName,
        written: [`Appointment ${a.apptNo} · ${a.status.replace(/_/g, ' ')}`, ...report, a.purpose?.trim(), a.notes?.trim()].filter(Boolean).join('\n'),
        reportState: report.length ? 'written' : 'missing',
      });
    }
    for (const m of marks) {
      const kinds = markKinds(m);
      if (!kinds.length) continue;
      const typed = [m.purpose?.trim(), withoutSystemTags(m.note), m.reason?.trim()].filter(Boolean);
      items.push({
        ...BLANK, id: `matrix:${m.id}`, recordId: m.id, source: 'matrix', kinds, date: m.date.toISOString().slice(0, 10),
        people: [m.employeeId], agencyId: m.agencyId, customer: m.customerName?.trim() || null,
        written: ['Ticked on the Agency Matrix', ...typed].join('\n'), reportState: typed.length ? 'written' : 'missing',
      });
    }
    for (const v of visits) {
      items.push({
        ...BLANK, id: `visit:${v.id}`, recordId: v.id, source: 'office_visit', kinds: officeVisitKinds(v), date: bangkokToday(v.visitAt), time: clock.format(v.visitAt),
        people: ofUsers(sellerIdsOf(v)), agencyId: v.agencyId, agencyText: v.newAgencyName, customer: v.customerName, leadId: v.leadId,
        project: v.interestedProjects?.join(', ') || null, room: v.unitNo, written: texts ? officeVisitWritten(v) : null,
      });
    }
    for (const c of calls) {
      items.push({
        ...BLANK, id: `call:${c.id}`, recordId: c.id, source: 'phone', kinds: [c.direction === 'inbound' ? 'agency_called_us' : 'call_agency'],
        date: bangkokToday(c.startedAt!), time: clock.format(c.startedAt!), people: c.employeeId ? [c.employeeId] : [], sellerText: c.employeeId ? null : c.deviceName,
        agencyId: c.agencyId, customer: c.contactName,
        written: texts ? [c.durationSec ? `Phone call, ${c.durationSec >= 60 ? `${Math.floor(c.durationSec / 60)} min ` : ''}${c.durationSec % 60} sec` : 'Phone call', c.summary?.trim(), c.followUp?.trim() && `Follow-up: ${c.followUp.trim()}`].filter(Boolean).join('\n') : null,
      });
    }

    const board = await this.boardItems(moves, stages, rooms, ofUsers, reads);
    items.push(...board);
    for (const r of rooms.moves) {
      const kind: WorkKind = r.state === 'on_hold' || r.state === 'reserved' ? 'holding' : 'cancel_holding';
      // the team keeps the same hold on the deal board: that row has the customer and the deal, so it stays
      if (board.some((b) => b.kinds[0] === kind && sameRoom({ project: b.project, unit: b.room }, { project: r.project, building: r.building, room: r.roomNo ?? '' }))) continue;
      items.push(this.roomItem(r, kind, 'booking', ofUsers));
    }
    for (const r of rooms.sold) items.push(this.roomItem(r, 'sold', 'mango', ofUsers));
    for (const r of rooms.cancelled) items.push(this.roomItem(r, 'cancelled_sale', 'mango', ofUsers));
    return { from, to, today, items: withoutRepeats(items).filter((i) => i.date >= from && i.date <= to), people, personOfUser, rooms, status: reads.status };
  }

  private roomItem(r: RoomRow, kind: WorkKind, source: 'booking' | 'mango', ofUsers: (ids: (string | null)[]) => string[]): WorkItem {
    const people = ofUsers([r.userId]);
    return {
      ...BLANK, id: `${source}:${r.id}`, recordId: r.id, source, kinds: [kind], date: r.date ?? '', people, sellerText: people.length ? null : r.seller,
      agencyId: r.agencyId, agencyText: r.agencyId ? null : r.agency, customer: r.customer, project: r.project, room: r.room, size: r.size, value: r.value,
      written: [r.state === 'reserved' ? 'Reserved in Booking' : r.state === 'on_hold' ? 'On hold in Booking' : r.state === 'reservation_cancelled' ? 'Reservation cancelled in Booking'
        : r.state === 'hold_released' ? 'Hold released in Booking' : null, r.number, r.again && 'The same customer and room also has another contract'].filter(Boolean).join(' · ') || null,
      bookingId: r.bookingId, url: r.url,
    };
  }

  /** Holds made and given up on the deal board; and the sales too, only while Mango is not connected. */
  private async boardItems(
    moves: { bookingId: string; oldStage: string | null; oldSubStatus: string | null; newStage: string; newSubStatus: string | null; changedAt: Date; reason: string | null }[],
    stages: { key: string; isWon: boolean }[], { mangoOn, findRoom }: RoomSales, ofUsers: (ids: (string | null)[]) => string[], reads: ReadTally,
  ): Promise<WorkItem[]> {
    const won = new Set(stages.filter((s) => s.isWon).map((s) => s.key));
    if (!won.size) won.add('completed');
    // the latest move of each kind: a deal held twice in the period is one deal on hold
    const last = new Map<string, { kind: 'holding' | 'cancel_holding' | 'sold'; m: (typeof moves)[number] }>();
    for (const m of moves) {
      const kind = dealKind(m, won) ?? (!mangoOn && won.has(m.newStage) && !won.has(m.oldStage ?? '') ? 'sold' as const : null);
      if (kind) last.set(`${m.bookingId}|${kind}`, { kind, m });
    }
    const ids = [...new Set([...last.values()].map((x) => x.m.bookingId))];
    if (!ids.length) return [];
    const deals = new Map((await this.prisma.booking.findMany({
      where: { id: { in: ids }, deletedAt: null, dataScope: { not: 'legacy' } },
      select: {
        id: true, status: true, subStatus: true, customerName: true, leadId: true, projectName: true, interestedProjects: true, unit: true, saleId: true,
        agencyId: true, agentName: true, dealType: true, sellingPrice: true, discount: true, rentMonthly: true, rentMonths: true, importedSellerName: true,
      },
    }).catch(reads.emptyOn('the deals that moved'))).map((d) => [d.id, d]));
    const out: WorkItem[] = [];
    for (const { kind, m } of last.values()) {
      const d = deals.get(m.bookingId);
      if (!d) continue;
      if (kind === 'cancel_holding' && holdingSideOf(d.status, d.subStatus)) continue; // put back on hold since
      if (kind === 'sold' && (isRental(d) || !won.has(d.status))) continue;
      const people = ofUsers([d.saleId]);
      const project = d.projectName || d.interestedProjects?.[0] || null;
      out.push({
        ...BLANK, id: `deal:${d.id}:${kind}`, recordId: d.id, source: 'deal', kinds: [kind], date: bangkokToday(m.changedAt), time: clock.format(m.changedAt),
        people, sellerText: people.length ? null : d.importedSellerName || 'No seller on the deal', agencyId: d.agencyId, agencyText: d.agencyId ? null : d.agentName,
        customer: d.customerName, leadId: d.leadId, project, room: d.unit, size: findRoom.typed(project, d.unit)?.size ?? null, value: salesValueOf(d) || null,
        written: m.reason?.trim() || null, bookingId: d.id,
      });
    }
    return out;
  }

  // ─── the pages ───────────────────────────────────────────────────────────────────────────────

  /** The employee ids this reader may see, or null for everyone. */
  private async scopeOf(user: RequestUser): Promise<string[] | null> {
    const level = await this.visibility.levelFor(user);
    if (level === 'company') return null;
    if (level === 'team') {
      const ids = await this.visibility.teamEmployeeIds(user);
      if (!ids) throw new ForbiddenException(NO_TEAM_MESSAGE);
      return ids;
    }
    const me = await this.visibility.employeeIdFor(user);
    return me ? [me] : [];
  }

  private async read(scope: string[] | null, q: LedgerQuery, texts = false) {
    if (scope && q.employeeId && !scope.includes(q.employeeId)) throw new ForbiddenException('You can only open the work of your own team.');
    const ledger = await this.load(q, texts);
    const teamOf = new Map(ledger.people.map((p) => [p.id, p.teamId]));
    const items = ledger.items.filter((i) =>
      (!scope || i.people.some((p) => scope.includes(p)))
      && (!q.employeeId || (q.employeeId === 'none' ? !i.people.length : i.people.includes(q.employeeId)))
      && (!q.teamId || i.people.some((p) => teamOf.get(p) === q.teamId))
      && (!q.agencyId || i.agencyId === q.agencyId));
    return { ledger, items };
  }

  private sourcesOf(l: Ledger) {
    return { booking: l.rooms.booking, mango: { connected: l.rooms.mangoOn, syncedAt: l.rooms.mangoSyncedAt } };
  }

  /** The sellers a reader may choose from: everyone they may see, whatever is chosen now. */
  private choicesOf(l: Ledger, scope: string[] | null) {
    return l.people.filter((p) => sells(p) && (!scope || scope.includes(p.id))).map((p) => ({ employeeId: p.id, name: p.name, teamId: p.teamId, team: p.team?.name ?? null }));
  }

  /** "Seller report performance": each seller, and how many of each kind of work. */
  async sellers(user: RequestUser, q: LedgerQuery) {
    const scope = await this.scopeOf(user);
    const { ledger, items } = await this.read(scope, q);
    const worked = new Set(items.flatMap((i) => i.people));
    // everyone who sells, and anybody else who has work in the period (a manager who went along)
    const shown = ledger.people.filter((p) => (sells(p) || worked.has(p.id)) && (!scope || scope.includes(p.id))
      && (!q.employeeId || p.id === q.employeeId) && (!q.teamId || p.teamId === q.teamId));
    const { by, rest, restNames } = byPerson(items, new Set(shown.map((p) => p.id)));
    const empty = sumOf([]);
    return {
      range: { from: ledger.from, to: ledger.to, today: ledger.today }, ...ledger.status, sources: this.sourcesOf(ledger),
      kinds: WORK_KINDS.map((key) => ({ key, ...WORK_KIND_INFO[key] })),
      totals: sumOf(items),
      sellers: shown.map((p) => ({
        employeeId: p.id, name: p.name, code: p.code, position: p.position, team: p.team?.name ?? null, teamId: p.teamId, photoUrl: photoOf(p), ...(by.get(p.id) ?? empty),
      })),
      /** Work whose record names nobody in the list, so the columns and the totals can be compared. */
      rest: { ...rest, names: restNames.slice(0, 20) },
      choices: this.choicesOf(ledger, scope),
      sees: scope === null ? 'company' as const : scope.length > 1 ? 'team' as const : 'self' as const,
    };
  }

  /** Agency Performance: each agency, and what passed between us in the period. */
  async agencies(user: RequestUser, q: LedgerQuery) {
    const scope = await this.scopeOf(user);
    const { ledger, items } = await this.read(scope, q);
    const by = byAgency(items);
    const assigned = scope || q.employeeId || q.teamId;
    // every active agency for a reader of everyone; otherwise the ones with work, and the ones assigned to them
    const assignees = q.employeeId && q.employeeId !== 'none' ? [q.employeeId]
      : ledger.people.filter((p) => (!scope || scope.includes(p.id)) && (!q.teamId || p.teamId === q.teamId)).map((p) => p.id);
    const agencies = await this.prisma.agency.findMany({
      where: q.agencyId ? { id: q.agencyId } : {
        OR: [{ id: { in: [...by.keys()] } }, { status: 'active', ...(assigned ? { assignments: { some: { isActive: true, employeeId: { in: assignees } } } } : {}) }],
      },
      select: {
        id: true, code: true, name: true, status: true, zone: true, province: true, tier: true, level: true,
        assignments: { where: { isActive: true }, select: { employee: { select: { id: true, name: true } } } },
      },
      orderBy: { name: 'asc' },
      take: 10_000,
    });
    const nameOf = new Map(ledger.people.map((p) => [p.id, p.name]));
    const empty = sumOf([]);
    const rows = agencies.map((a) => {
      const s = by.get(a.id);
      const { people, ...sum } = s ?? { ...empty, people: new Set<string>() };
      return {
        agencyId: a.id, code: a.code, name: a.name, active: a.status === 'active', zone: a.zone || a.province || null, level: a.level ?? a.tier ?? null,
        assigned: a.assignments.map((x) => x.employee?.name).filter(Boolean) as string[],
        assignedIds: a.assignments.map((x) => x.employee?.id).filter(Boolean) as string[],
        workedBy: [...people].map((p) => nameOf.get(p)).filter(Boolean) as string[],
        ...sum,
      };
    });
    return {
      range: { from: ledger.from, to: ledger.to, today: ledger.today }, ...ledger.status, sources: this.sourcesOf(ledger),
      kinds: WORK_KINDS.map((key) => ({ key, ...WORK_KIND_INFO[key] })),
      totals: sumOf(items.filter((i) => i.agencyId)),
      rows,
      choices: this.choicesOf(ledger, scope),
      sees: scope === null ? 'company' as const : scope.length > 1 ? 'team' as const : 'self' as const,
    };
  }

  /** The records behind one number, for the people this reader may see. */
  async items(user: RequestUser, q: ItemQuery) {
    return this.list(q, await this.scopeOf(user));
  }

  /**
   * The records behind one number, newest first, a page at a time; `search` looks at everything on the
   * row. `scope` is who the reader may see, null for everyone: a caller that passes null (the Manager
   * Report) has checked that the reader may see the whole team.
   */
  async list(q: ItemQuery, scope: string[] | null) {
    const kinds = (q.kind ?? '').split(',').map((k) => k.trim()).filter(Boolean);
    if (!kinds.every(isWorkKind)) throw new BadRequestException('That is not a kind of work in this report.');
    const skip = Math.max(0, Math.floor(Number(q.skip ?? 0)) || 0);
    const { ledger, items } = await this.read(scope, q, true);
    const wanted = items.filter((i) => (!kinds.length || i.kinds.some((k) => kinds.includes(k)))
      && (q.agenciesOnly !== 'true' || !!i.agencyId) && (!q.report || i.reportState === q.report));
    const rows = await this.describe(wanted.sort(newestFirst), ledger);
    const found = rows.filter((r) => matchesWords(q.search, [
      r.agency, r.agencyCode, r.customer, r.project, r.room, r.written, r.date, ...r.sellers.map((s) => s.name), r.sellerText, ...r.kinds.map((k) => WORK_KIND_INFO[k].label),
    ]));
    return {
      range: { from: ledger.from, to: ledger.to, today: ledger.today }, ...ledger.status, sources: this.sourcesOf(ledger),
      total: found.length, all: rows.length, skip, soldValue: sumOf(found).soldValue, rows: found.slice(skip, skip + ITEM_PAGE),
    };
  }

  /** The names of the agencies and sellers on each item. */
  async describe(items: WorkItem[], ledger: Ledger) {
    const ids = [...new Set(items.map((i) => i.agencyId).filter(Boolean))] as string[];
    const agencies = new Map((ids.length ? await this.prisma.agency.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true } }) : []).map((a) => [a.id, a]));
    const person = new Map(ledger.people.map((p) => [p.id, p]));
    return items.map((i) => ({
      ...i,
      agency: (i.agencyId && agencies.get(i.agencyId)?.name) || i.agencyText,
      agencyCode: (i.agencyId && agencies.get(i.agencyId)?.code) || null,
      /** The kinds in words, so every page names them the same way. */
      what: i.kinds.map((k) => WORK_KIND_INFO[k].label),
      sellers: i.people.map((p) => person.get(p)).filter((p): p is Person => !!p).map((p) => ({ id: p.id, name: p.name, photoUrl: photoOf(p) })),
    }));
  }
}
