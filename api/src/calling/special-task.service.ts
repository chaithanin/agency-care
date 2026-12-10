import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { businessInstants, dayRangeFilter, zoneOffsetMs } from '../common/day-range';
import { WorkVisibilityService, NO_TEAM_MESSAGE, NOT_YOUR_TEAM_MESSAGE } from '../common/work-visibility';
import { AuditService } from '../audit/audit.service';
import { recordAudit } from '../audit/audit-record';
import { CallingService, CALL_HISTORY_ENTITY } from './calling.service';
import { CAMPAIGN_RESPONSES, mayTagCall, readGuestCount, readResponse, takesGuestCount } from './call-campaign.rules';
import {
  CALL_STATUSES, MAX_TARGET_ROWS, NO_ACCESS_MESSAGE, attemptStatus, foldByAgency, foldSpecialTask, isPendingFollowUp, mayRecordAttempt,
  otherNumber, phoneKey, phoneStatusFor, readCallStatus, readTargetRow, specialTaskLevel,
  type CustomerState, type InviteeAgency, type TaskCall, type TaskLevel, type TaskTarget, type TargetRowInput,
} from './special-task.rules';

/** Audit entity for the customer list of a special task: customers added, reassigned, removed. */
export const CALL_TARGET_ENTITY = 'call_campaign_target';

export interface SpecialTaskQuery {
  employeeId?: string; from?: string; to?: string; callStatus?: string; result?: string;
}

interface Scope {
  level: TaskLevel;
  /** This account's employee id, or null. */
  me: string | null;
  /** Whose work may be read: null = everyone. */
  employeeIds: string[] | null;
  note: string | null;
}

const statusLabel = (k: string | null) => CALL_STATUSES.find((s) => s.key === k)?.label ?? '';
const resultLabel = (k: string | null) => CAMPAIGN_RESPONSES.find((r) => r.key === k)?.label ?? '';
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * Special tasks (owner's spec, 2026-12-06): the customer list of a call campaign, the call attempts
 * on it, and the dashboard / per-salesperson report / Excel file built from both. Counting rules are
 * in special-task.rules.ts; campaigns themselves (create, rename, close) stay in CallingService.
 *
 * Every read and write starts from `scope()`: it refuses anyone the spec gives no access, and says
 * whose customers and calls the rest may see - admin and management everyone, a team lead their
 * team, a salesperson their own.
 */
@Injectable()
export class SpecialTaskService {
  constructor(
    private prisma: PrismaService,
    private calling: CallingService,
    @Optional() private visibility?: WorkVisibilityService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  // ── who may see what ────────────────────────────────────────────────────

  private async myEmployee(user: RequestUser) {
    const select = { id: true, position: true } as const;
    if (user.employeeId) {
      const byId = await this.prisma.employee.findUnique({ where: { id: user.employeeId }, select }).catch(() => null);
      if (byId) return byId;
    }
    return this.prisma.employee.findFirst({ where: { userId: user.id }, select }).catch(() => null);
  }

  async scope(user: RequestUser): Promise<Scope> {
    const emp = await this.myEmployee(user);
    const level = specialTaskLevel(user, emp?.position ?? null);
    if (level === 'none') throw new ForbiddenException(NO_ACCESS_MESSAGE);
    const me = emp?.id ?? null;
    if (level === 'admin' || level === 'all') return { level, me, employeeIds: null, note: null };
    if (level === 'team') {
      const team = this.visibility ? await this.visibility.teamEmployeeIds(user).catch(() => null) : null;
      if (team) return { level, me, employeeIds: team, note: null };
      return { level, me, employeeIds: me ? [me] : [], note: NO_TEAM_MESSAGE };
    }
    return { level, me, employeeIds: me ? [me] : [], note: me ? null : 'Your login has no employee record yet' };
  }

  /** Whose work this request reads: the scope, narrowed to one person when asked and allowed. */
  private whose(s: Scope, requested?: string): string[] | null {
    if (!requested) return s.employeeIds;
    if (s.employeeIds === null) return [requested];
    if (s.employeeIds.includes(requested)) return [requested];
    if (s.level === 'team') throw new ForbiddenException(NOT_YOUR_TEAM_MESSAGE);
    return s.employeeIds; // a salesperson asking for someone else simply gets their own
  }

  private assertAdmin(s: Scope) {
    if (s.level !== 'admin') throw new ForbiddenException('Only an admin or manager can change the customer list');
  }

  private async campaign(id: string) {
    const c = await this.prisma.callCampaign.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Campaign not found');
    return c;
  }

  private async assertEmployee(id: string) {
    const e = await this.prisma.employee.findUnique({ where: { id }, select: { id: true } });
    if (!e) throw new BadRequestException('That salesperson no longer exists');
    return e.id;
  }

  // ── the report ─────────────────────────────────────────────────────────

  /**
   * The report by agency (owner, 2026-12-10: "how many agency we invited, their name, how many people
   * will attened under each agency"). A customer's agency is the one they were listed under (for a
   * call that is not on the list, the agency the call or its number matched); else the agency on
   * their CRM customer record - picked from the list of agencies, or typed when the agency is not in
   * the system; else none, a direct customer. Counting is in special-task.rules.ts foldByAgency.
   */
  private async invitationsByAgency(
    customers: Array<{ key: string; listed: boolean; agencyId: string | null; customerLeadId: string | null }>,
    states: Map<string, CustomerState>,
  ) {
    const leadIds = [...new Set(customers.filter((c) => !c.agencyId && c.customerLeadId).map((c) => c.customerLeadId as string))];
    const leads = leadIds.length
      ? await this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, agencyId: true, agencyName: true } }).catch(() => [])
      : [];
    const leadOf = new Map(leads.map((l) => [l.id, l]));
    const resolved = customers.map((c) => {
      const lead = !c.agencyId && c.customerLeadId ? leadOf.get(c.customerLeadId) : undefined;
      return { c, lead, agencyId: c.agencyId ?? lead?.agencyId ?? null };
    });
    const agencyIds = [...new Set(resolved.map((r) => r.agencyId).filter(Boolean) as string[])];
    const agencies = agencyIds.length
      ? await this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }).catch(() => [])
      : [];
    const agencyName = new Map(agencies.map((a) => [a.id, a.name]));
    return foldByAgency(resolved.map(({ c, lead, agencyId }) => {
      const agency: InviteeAgency = agencyId
        ? { agencyId, name: agencyName.get(agencyId) ?? lead?.agencyName ?? null }
        : { agencyId: null, name: lead?.agencyName ?? null };
      return { agency, listed: c.listed, state: states.get(c.key) ?? { result: null, answered: false, guests: null } };
    }));
  }

  async report(user: RequestUser, id: string, q: SpecialTaskQuery) {
    const s = await this.scope(user);
    const campaign = await this.campaign(id);
    const people = this.whose(s, q.employeeId || undefined);
    const callStatus = q.callStatus ? readCallStatus(q.callStatus) : null;
    if (q.callStatus && !callStatus) throw new BadRequestException(`Unknown call status: ${q.callStatus}`);
    const result = q.result === 'none' ? 'none' : q.result ? readResponse(q.result) : null;
    if (q.result && !result) throw new BadRequestException(`Unknown invitation result: ${q.result}`);

    const targets = await this.prisma.callCampaignTarget.findMany({
      where: { campaignId: id, removedAt: null, ...(people ? { assignedEmployeeId: { in: people } } : {}) },
      orderBy: [{ createdAt: 'asc' }],
    });
    // A call day is a Bangkok day, as on the Call Log.
    const started = businessInstants(dayRangeFilter(q.from, q.to));
    const rows = await this.prisma.callHistory.findMany({
      where: { campaignId: id, ...(people ? { employeeId: { in: people } } : {}), ...(started ? { startedAt: started } : {}) },
      orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
      take: 10000,
    });
    const decorated = await this.calling.decorate(rows);
    const calls: TaskCall[] = decorated.map((c) => ({
      id: c.id, employeeId: c.employeeId, campaignTargetId: c.campaignTargetId ?? null,
      leadId: c.leadId ?? c.matchedLeadId ?? null, agencyId: c.agencyId ?? c.matchedAgencyId ?? null,
      direction: c.direction, fromNumber: c.fromNumber, toNumber: c.toNumber, contactName: c.contactName,
      status: c.status, campaignCallStatus: c.campaignCallStatus ?? null, campaignResponse: c.campaignResponse ?? null,
      guestCount: c.campaignGuestCount ?? null,
      at: c.startedAt ?? c.createdAt,
    }));
    const taskTargets: TaskTarget[] = targets.map((t) => ({
      id: t.id, customerLeadId: t.customerLeadId, agencyId: t.agencyId, name: t.name, phone: t.phone, assignedEmployeeId: t.assignedEmployeeId,
    }));
    const fold = foldSpecialTask(taskTargets, calls);

    // Names and faces of everybody on the page; who recorded each attempt.
    const empIds = new Set<string>();
    for (const t of targets) if (t.assignedEmployeeId) empIds.add(t.assignedEmployeeId);
    for (const c of decorated) if (c.employeeId) empIds.add(c.employeeId);
    const emps = empIds.size
      ? await this.prisma.employee.findMany({ where: { id: { in: [...empIds] } }, select: { id: true, name: true, code: true, userId: true, photoUrl: true } }).catch(() => [])
      : [];
    const emp = new Map(emps.map((e) => [e.id, e]));
    const userIds = [...new Set(decorated.map((c) => c.createdById).filter(Boolean) as string[])];
    const users = userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }).catch(() => []) : [];
    const userName = new Map(users.map((u) => [u.id, u.name]));
    const byCall = new Map(decorated.map((c) => [c.id, c]));

    const everyCustomer = fold.customers.map(({ key, target, state, sample }) => {
      const last = state.lastCallId ? byCall.get(state.lastCallId) : undefined;
      const any = sample ? byCall.get(sample.id) : undefined;
      return {
        key,
        targetId: target?.id ?? null,
        listed: !!target,
        name: target?.name ?? any?.matchedName ?? any?.contactName ?? (any ? otherNumber(any) : null) ?? 'Unknown',
        phone: target?.phone ?? (any ? otherNumber(any) : null),
        customerLeadId: target?.customerLeadId ?? any?.matchedLeadId ?? any?.leadId ?? null,
        agencyId: target?.agencyId ?? any?.matchedAgencyId ?? any?.agencyId ?? null,
        assignedEmployeeId: target?.assignedEmployeeId ?? null,
        assignedName: target?.assignedEmployeeId ? emp.get(target.assignedEmployeeId)?.name ?? null : null,
        attempts: state.attempts,
        firstAt: state.firstAt, lastAt: state.lastAt,
        lastStatus: state.lastStatus, result: state.result,
        // the newest headcount anybody recorded; it counts as people coming only while Confirmed
        guests: state.guests,
        answered: state.answered, pendingFollowUp: isPendingFollowUp(state),
        lastEmployeeId: state.lastEmployeeId,
        lastEmployeeName: state.lastEmployeeId ? emp.get(state.lastEmployeeId)?.name ?? null : null,
        lastRemark: last?.summary ?? null,
        mayRecord: !!target && campaign.active && mayRecordAttempt(s.level, target, s.me),
      };
    });
    const customers = everyCustomer
      .filter((c) => (!callStatus || c.lastStatus === callStatus) && (!result || (result === 'none' ? !c.result : c.result === result)));
    // By agency, from every customer - the status and result filters narrow the lists, not the figures.
    const byAgency = await this.invitationsByAgency(everyCustomer, new Map(fold.customers.map((c) => [c.key, c.state])));

    const callRows = decorated.map((c) => {
      const key = fold.keyOf.get(c.id) ?? '';
      const st = attemptStatus({ campaignCallStatus: c.campaignCallStatus, campaignResponse: c.campaignResponse, status: c.status });
      const target = key.startsWith('t:') ? targets.find((t) => t.id === key.slice(2)) : undefined;
      return {
        id: c.id, at: c.startedAt ?? c.createdAt, customerKey: key,
        targetId: target?.id ?? null,
        customerName: target?.name ?? c.matchedName ?? c.contactName ?? otherNumber(c) ?? 'Unknown',
        phone: target?.phone ?? otherNumber(c),
        customerLeadId: target?.customerLeadId ?? c.matchedLeadId ?? null,
        agencyId: target?.agencyId ?? c.matchedAgencyId ?? null,
        employeeId: c.employeeId, employeeName: c.employeeName,
        employeeCode: c.employeeId ? emp.get(c.employeeId)?.code ?? null : null,
        employeeUserId: c.employeeId ? emp.get(c.employeeId)?.userId ?? null : null,
        employeePhotoUrl: c.employeeId ? emp.get(c.employeeId)?.photoUrl ?? null : null,
        callStatus: st, result: readResponse(c.campaignResponse), guestCount: c.campaignGuestCount ?? null, remark: c.summary ?? null,
        source: c.provider === 'manual' ? 'recorded' : 'phone',
        createdById: c.createdById, createdByName: c.createdById ? userName.get(c.createdById) ?? null : null,
        createdAt: c.createdAt, updatedAt: c.updatedAt,
        mayEdit: s.level !== 'all' && mayTagCall(c, { userId: user.id, employeeId: s.me, isManager: s.level === 'admin' }),
      };
    }).filter((c) => (!callStatus || c.callStatus === callStatus) && (!result || (result === 'none' ? !c.result : c.result === result)));

    const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
    return {
      campaign: { id: campaign.id, name: campaign.name, active: campaign.active, startsOn: day(campaign.startsOn), endsOn: day(campaign.endsOn) },
      access: { level: s.level, mayManage: s.level === 'admin', mayRecord: s.level === 'admin' || s.level === 'own' || s.level === 'team', note: s.note },
      totals: fold.totals,
      byAgency,
      people: fold.people.map((p) => {
        const e = p.employeeId ? emp.get(p.employeeId) : undefined;
        return { ...p, name: e?.name ?? (p.employeeId ? 'Unknown' : 'Not assigned'), code: e?.code ?? null, userId: e?.userId ?? null, photoUrl: e?.photoUrl ?? null };
      }),
      customers,
      calls: callRows,
      capped: rows.length >= 10000,
    };
  }

  /** The report as an Excel file: one sheet per customer, one per call attempt (the full history). */
  async exportWorkbook(user: RequestUser, id: string, q: SpecialTaskQuery): Promise<{ name: string; buffer: Buffer }> {
    const r = await this.report(user, id, q);
    const wb = new ExcelJS.Workbook();
    wb.created = new Date();
    // Excel has no time zones: a date cell is the wall-clock time. ExcelJS writes a Date's UTC
    // fields, so shift each instant to Bangkok's clock first - a call at 14:00 in Bangkok reads 14:00.
    const fmt = (v: unknown) => {
      if (!v) return null;
      const d = new Date(String(v));
      return Number.isNaN(d.getTime()) ? null : new Date(d.getTime() + zoneOffsetMs(d));
    };
    const style = (ws: ExcelJS.Worksheet) => {
      ws.getRow(1).font = { bold: true };
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };
    };

    const sum = wb.addWorksheet('Summary');
    sum.columns = [{ header: 'Figure', key: 'k', width: 34 }, { header: 'Value', key: 'v', width: 18 }];
    const t = r.totals;
    for (const [k, v] of [
      ['Event', r.campaign.name], ['Event ID', r.campaign.id],
      ['Customers assigned', t.assigned], ['Customers contacted', t.contacted], ['Call attempts', t.attempts],
      ['Successful contacts', t.successful], ['Confirmed', t.confirmed], ['Interested', t.interested],
      ['Declined', t.declined], ['Pending follow-ups', t.pending], ['Not contacted yet', t.notContacted],
      ['Contacted, not on the list', t.unlisted], ['Contact completion %', t.completionPct],
      ['Agencies invited', r.byAgency.agencies], ['People coming (Confirmed)', r.byAgency.totals.guests],
      ['Confirmed without a headcount', r.byAgency.totals.confirmedWithoutCount],
      ['Possible guests (Interested)', r.byAgency.totals.possibleGuests],
    ] as Array<[string, string | number]>) sum.addRow({ k, v });
    sum.getRow(1).font = { bold: true };

    // Who was invited under which agency, and how many people each is bringing (owner, 2026-12-10),
    // under the figures on the first sheet - the page a manager opens. The same rows as the page's
    // "By agency" tab. The four sheets keep their names and order, so nothing reading them breaks.
    sum.addRow([]);
    sum.addRow(['By agency']).font = { bold: true };
    sum.addRow([
      'Agency', 'Agency ID', 'Customers invited', 'On the list', 'Confirmed', 'Interested', 'Declined', 'Pending', 'Not reached',
      'People coming (Confirmed)', 'Confirmed without a headcount', 'Possible guests (Interested)',
    ]).font = { bold: true };
    const agencyCells = (f: typeof r.byAgency.totals) => [
      f.invited, f.listed, f.confirmed, f.interested, f.declined, f.pending, f.notReached, f.guests, f.confirmedWithoutCount, f.possibleGuests,
    ];
    for (const row of r.byAgency.rows) {
      const label = row.key === 'none' ? 'No agency (direct customers)' : row.name ?? 'Agency not found';
      sum.addRow([label, row.agencyId ?? '', ...agencyCells(row)]);
    }
    sum.addRow([`Total - ${r.byAgency.agencies} ${r.byAgency.agencies === 1 ? 'agency' : 'agencies'}`, '', ...agencyCells(r.byAgency.totals)])
      .font = { bold: true };
    sum.getColumn(2).width = 26;
    for (let c = 3; c <= 12; c += 1) sum.getColumn(c).width = 14;

    const sp = wb.addWorksheet('Sales performance');
    sp.columns = [
      { header: 'Sales Employee ID', key: 'id', width: 26 }, { header: 'Code', key: 'code', width: 12 }, { header: 'Sales Employee', key: 'name', width: 26 },
      { header: 'Assigned Customers', key: 'assigned', width: 12 }, { header: 'Unique Customers Contacted', key: 'contacted', width: 14 },
      { header: 'Call Attempts', key: 'attempts', width: 10 }, { header: 'Successful Contacts', key: 'successful', width: 12 },
      { header: 'Confirmed', key: 'confirmed', width: 10 }, { header: 'Interested', key: 'interested', width: 10 },
      { header: 'Declined', key: 'declined', width: 10 }, { header: 'Pending Follow-ups', key: 'pending', width: 12 },
      { header: 'Completion Rate %', key: 'completionPct', width: 12 },
    ];
    for (const p of r.people) sp.addRow({ ...p, id: p.employeeId ?? '' });
    style(sp);

    const cs = wb.addWorksheet('Customers');
    cs.columns = [
      { header: 'Event ID', key: 'eventId', width: 26 }, { header: 'Customer ID', key: 'customerLeadId', width: 26 },
      { header: 'Customer Name', key: 'name', width: 28 }, { header: 'Customer Phone', key: 'phone', width: 16 },
      { header: 'On the list', key: 'listed', width: 10 }, { header: 'Assigned To', key: 'assignedName', width: 22 },
      { header: 'Call Attempts', key: 'attempts', width: 10 }, { header: 'First Call', key: 'firstAt', width: 18 },
      { header: 'Last Call', key: 'lastAt', width: 18 }, { header: 'Last Call Status', key: 'lastStatus', width: 14 },
      { header: 'Invitation Result', key: 'result', width: 14 }, { header: 'People Coming', key: 'guests', width: 10 },
      { header: 'Pending Follow-up', key: 'pending', width: 12 },
      { header: 'Last Called By', key: 'lastEmployeeName', width: 22 }, { header: 'Last Remark', key: 'lastRemark', width: 40 },
    ];
    for (const c of r.customers) {
      cs.addRow({
        ...c, eventId: r.campaign.id, listed: c.listed ? 'Yes' : 'No', firstAt: fmt(c.firstAt), lastAt: fmt(c.lastAt),
        lastStatus: statusLabel(c.lastStatus), result: resultLabel(c.result), pending: c.pendingFollowUp ? 'Yes' : '',
        // only beside an answer that takes a headcount - a Declined customer's old number is not "coming"
        guests: takesGuestCount(c.result) ? c.guests ?? '' : '',
      });
    }
    for (const col of ['firstAt', 'lastAt']) cs.getColumn(col).numFmt = 'dd/mm/yyyy hh:mm';
    style(cs);

    const ch = wb.addWorksheet('Call history');
    ch.columns = [
      { header: 'Event ID', key: 'eventId', width: 26 }, { header: 'Customer ID', key: 'customerLeadId', width: 26 },
      { header: 'Customer Name', key: 'customerName', width: 28 }, { header: 'Customer Phone', key: 'phone', width: 16 },
      { header: 'Sales Employee ID', key: 'employeeId', width: 26 }, { header: 'Sales Employee Name', key: 'employeeName', width: 22 },
      { header: 'Call Date and Time', key: 'at', width: 18 }, { header: 'Call Status', key: 'callStatus', width: 14 },
      { header: 'Invitation Result', key: 'result', width: 14 }, { header: 'Remark', key: 'remark', width: 40 },
      { header: 'Recorded / from the phone', key: 'source', width: 12 }, { header: 'Created By', key: 'createdByName', width: 22 },
      { header: 'Created At', key: 'createdAt', width: 18 }, { header: 'Updated At', key: 'updatedAt', width: 18 },
    ];
    for (const c of r.calls) {
      ch.addRow({
        ...c, eventId: r.campaign.id, at: fmt(c.at), createdAt: fmt(c.createdAt), updatedAt: fmt(c.updatedAt),
        callStatus: statusLabel(c.callStatus), result: resultLabel(c.result), source: c.source === 'recorded' ? 'Recorded' : 'Phone',
      });
    }
    for (const col of ['at', 'createdAt', 'updatedAt']) ch.getColumn(col).numFmt = 'dd/mm/yyyy hh:mm';
    style(ch);

    const buf = await wb.xlsx.writeBuffer();
    const safe = r.campaign.name.replace(/[^\w-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'special-task';
    return { name: `${safe}.xlsx`, buffer: Buffer.from(buf as ArrayBuffer) };
  }

  // ── the customer list ──────────────────────────────────────────────────

  /**
   * Add customers to the list: CRM customers by id, agencies by id, or typed / pasted name + phone,
   * each with the salesperson who calls them (an id, or a code or name from a pasted list, else the
   * default given). A customer already on the list is skipped, not added twice.
   */
  async addTargets(user: RequestUser, id: string, body: { rows?: TargetRowInput[]; assignedEmployeeId?: string | null }) {
    const s = await this.scope(user);
    this.assertAdmin(s);
    const campaign = await this.campaign(id);
    const rows = Array.isArray(body?.rows) ? body.rows : [];
    if (!rows.length) throw new BadRequestException('No customers to add');
    if (rows.length > MAX_TARGET_ROWS) throw new BadRequestException(`At most ${MAX_TARGET_ROWS} customers at a time`);
    const defaultEmp = body?.assignedEmployeeId ? await this.assertEmployee(body.assignedEmployeeId) : null;

    const read = rows.map((r) => readTargetRow(r ?? {}));
    const ok = read.filter((r): r is Exclude<typeof r, { error: string }> => !('error' in r));
    const leadIds = [...new Set(ok.map((r) => r.customerLeadId).filter(Boolean) as string[])];
    const agencyIds = [...new Set(ok.map((r) => r.agencyId).filter(Boolean) as string[])];
    const [leads, agencies, employees, existing] = await Promise.all([
      leadIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true, phone: true, mobile: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true, phone: true } }) : [],
      this.prisma.employee.findMany({ where: { isActive: true }, select: { id: true, name: true, code: true } }),
      this.prisma.callCampaignTarget.findMany({ where: { campaignId: id, removedAt: null }, select: { customerLeadId: true, agencyId: true, phoneKey: true } }),
    ]);
    const lead = new Map(leads.map((l) => [l.id, l]));
    const agency = new Map(agencies.map((a) => [a.id, a]));
    const empById = new Map(employees.map((e) => [e.id, e.id]));
    const empByWord = new Map<string, string>();
    for (const e of employees) {
      if (e.code) empByWord.set(e.code.trim().toLowerCase(), e.id);
      if (e.name && !empByWord.has(e.name.trim().toLowerCase())) empByWord.set(e.name.trim().toLowerCase(), e.id);
    }
    const seenLead = new Set(existing.map((e) => e.customerLeadId).filter(Boolean) as string[]);
    const seenAgency = new Set(existing.filter((e) => !e.customerLeadId).map((e) => e.agencyId).filter(Boolean) as string[]);
    const seenPhone = new Set(existing.map((e) => e.phoneKey).filter(Boolean) as string[]);

    const data: Array<Record<string, unknown>> = [];
    const skipped: Array<{ row: number; reason: string }> = [];
    let duplicates = 0;
    read.forEach((r, i) => {
      if ('error' in r) { skipped.push({ row: i + 1, reason: r.error }); return; }
      let name = r.name;
      let phone = r.phone;
      if (r.customerLeadId) {
        const l = lead.get(r.customerLeadId);
        if (!l) { skipped.push({ row: i + 1, reason: 'Customer not found' }); return; }
        name = name || l.name;
        phone = phone || l.mobile || l.phone || null;
      } else if (r.agencyId) {
        const a = agency.get(r.agencyId);
        if (!a) { skipped.push({ row: i + 1, reason: 'Agency not found' }); return; }
        name = name || a.name;
        phone = phone || a.phone || null;
      }
      const key = phoneKey(phone);
      if ((r.customerLeadId && seenLead.has(r.customerLeadId)) || (!r.customerLeadId && r.agencyId && seenAgency.has(r.agencyId)) || (key && seenPhone.has(key))) {
        duplicates += 1; return;
      }
      let employeeId = defaultEmp;
      if (r.employeeId) employeeId = empById.get(r.employeeId) ?? null;
      else if (r.employee) employeeId = empByWord.get(r.employee.toLowerCase()) ?? null;
      if ((r.employeeId || r.employee) && !employeeId) { skipped.push({ row: i + 1, reason: `Salesperson not found: ${r.employee || r.employeeId}` }); return; }
      if (r.customerLeadId) seenLead.add(r.customerLeadId);
      if (!r.customerLeadId && r.agencyId) seenAgency.add(r.agencyId);
      if (key) seenPhone.add(key);
      data.push({
        campaignId: id, customerLeadId: r.customerLeadId, agencyId: r.agencyId, name: name || phone || 'Unknown',
        phone, phoneKey: key, assignedEmployeeId: employeeId, createdById: user.id,
      });
    });
    const created = data.length ? await this.prisma.callCampaignTarget.createMany({ data: data as never, skipDuplicates: true }) : { count: 0 };
    duplicates += data.length - created.count;
    if (created.count) {
      recordAudit(this.audit, user.id, 'create', CALL_TARGET_ENTITY, id, { after: { campaign: campaign.name, customersAdded: created.count } });
    }
    return { added: created.count, duplicates, skipped: skipped.slice(0, 200), skippedCount: skipped.length };
  }

  /** Every CRM customer of these salespeople (with a phone number), each assigned to its own salesperson. */
  async addFromOwners(user: RequestUser, id: string, body: { employeeIds?: string[] }) {
    const s = await this.scope(user);
    this.assertAdmin(s);
    const ids = Array.isArray(body?.employeeIds) ? body.employeeIds.filter((x) => typeof x === 'string' && x) : [];
    if (!ids.length) throw new BadRequestException('Pick at least one salesperson');
    const leads = await this.prisma.customerLead.findMany({
      where: { ownerIds: { hasSome: ids }, OR: [{ phone: { not: null } }, { mobile: { not: null } }] },
      select: { id: true, ownerIds: true },
      take: MAX_TARGET_ROWS,
    });
    if (!leads.length) return { added: 0, duplicates: 0, skipped: [], skippedCount: 0 };
    return this.addTargets(user, id, {
      rows: leads.map((l) => ({ customerLeadId: l.id, employeeId: l.ownerIds.find((o) => ids.includes(o)) })),
    });
  }

  /** Reassign, correct the name / phone / note, remove from the list or put back. Admin only. */
  async updateTarget(user: RequestUser, id: string, targetId: string, body: Record<string, unknown>) {
    const s = await this.scope(user);
    this.assertAdmin(s);
    const before = await this.prisma.callCampaignTarget.findFirst({ where: { id: targetId, campaignId: id } });
    if (!before) throw new NotFoundException('That customer is not on this list');
    const data: Record<string, unknown> = {};
    if (body.assignedEmployeeId !== undefined) data.assignedEmployeeId = body.assignedEmployeeId ? await this.assertEmployee(String(body.assignedEmployeeId)) : null;
    if (body.name !== undefined) {
      const name = clean(body.name, 160);
      if (!name) throw new BadRequestException('The customer needs a name');
      data.name = name;
    }
    if (body.phone !== undefined) {
      const phone = clean(body.phone, 40) || null;
      if (phone && !phoneKey(phone)) throw new BadRequestException(`Not a phone number: ${phone}`);
      data.phone = phone; data.phoneKey = phoneKey(phone);
    }
    if (body.note !== undefined) data.note = clean(body.note, 1000) || null;
    if (typeof body.removed === 'boolean') data.removedAt = body.removed ? new Date() : null;
    if (!Object.keys(data).length) return before;
    const saved = await this.prisma.callCampaignTarget.update({ where: { id: targetId }, data: data as never }).catch((e: { code?: string }) => {
      if (e?.code === 'P2002') throw new BadRequestException('That customer or number is already on the list');
      throw e;
    });
    // Which fields changed; the salesperson and the removal are shown, the customer's name, phone and note are not copied.
    const changes = Object.keys(data).filter((k) => k !== 'phoneKey');
    recordAudit(this.audit, user.id, 'update', CALL_TARGET_ENTITY, targetId, {
      changes,
      before: { assignedEmployeeId: before.assignedEmployeeId, removed: !!before.removedAt },
      after: { assignedEmployeeId: saved.assignedEmployeeId, removed: !!saved.removedAt },
    });
    return saved;
  }

  // ── call attempts ──────────────────────────────────────────────────────

  private readWhen(v: unknown): Date {
    if (v == null || v === '') return new Date();
    const d = new Date(String(v));
    if (Number.isNaN(d.getTime())) throw new BadRequestException('Not a date and time');
    if (d.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('A call cannot be recorded in the future');
    return d;
  }

  /**
   * Record one call attempt on a listed customer. It is an ordinary call_history row - so it is on
   * the Call Log too - that names the customer, how the call went and what they answered.
   */
  async recordAttempt(user: RequestUser, id: string, targetId: string, body: Record<string, unknown>) {
    const s = await this.scope(user);
    const campaign = await this.campaign(id);
    if (!campaign.active) throw new BadRequestException('That campaign is closed');
    const target = await this.prisma.callCampaignTarget.findFirst({ where: { id: targetId, campaignId: id, removedAt: null } });
    if (!target) throw new NotFoundException('That customer is not on this list');
    if (!mayRecordAttempt(s.level, target, s.me)) throw new ForbiddenException('You can record calls only for the customers assigned to you');
    const callStatus = readCallStatus(body.callStatus);
    if (!callStatus) throw new BadRequestException('Pick how the call went');
    const result = body.result ? readResponse(body.result) : null;
    if (body.result && !result) throw new BadRequestException(`Unknown invitation result: ${String(body.result)}`);
    const guests = readGuestCount(body.guestCount, result);
    if ('error' in guests) throw new BadRequestException(guests.error);
    const employeeId = s.level === 'admin'
      ? (body.employeeId ? await this.assertEmployee(String(body.employeeId)) : target.assignedEmployeeId ?? s.me)
      : s.me;
    const remark = clean(body.remark, 2000);
    const call = await this.prisma.callHistory.create({
      data: {
        leadId: target.customerLeadId, agencyId: target.agencyId, employeeId,
        direction: 'outbound', toNumber: target.phone, contactName: target.name,
        status: phoneStatusFor(callStatus), startedAt: this.readWhen(body.calledAt), provider: 'manual',
        summary: remark || null,
        campaignId: id, campaignTargetId: target.id, campaignCallStatus: callStatus, campaignResponse: result,
        campaignGuestCount: guests.value,
        createdById: user.id,
      },
    });
    recordAudit(this.audit, user.id, 'create', CALL_HISTORY_ENTITY, call.id, {
      after: { campaignId: id, campaignTargetId: target.id, campaignCallStatus: callStatus, campaignResponse: result, campaignGuestCount: guests.value, employeeId },
    });
    return call;
  }

  /**
   * Correct an attempt: how it went, the answer and its headcount, the remark, the time (recorded ones only - a call
   * from the phone keeps the phone's time), or which listed customer it was for. Its maker or an admin.
   */
  async updateAttempt(user: RequestUser, id: string, callId: string, body: Record<string, unknown>) {
    const s = await this.scope(user);
    const call = await this.prisma.callHistory.findFirst({ where: { id: callId, campaignId: id } });
    if (!call) throw new NotFoundException('That call is not in this campaign');
    if (s.level === 'all' || !mayTagCall(call, { userId: user.id, employeeId: s.me, isManager: s.level === 'admin' })) {
      throw new ForbiddenException('Only the person who made this call, or an admin, can change it');
    }
    const data: Record<string, unknown> = {};
    if (body.callStatus !== undefined) {
      const st = readCallStatus(body.callStatus);
      if (!st) throw new BadRequestException('Pick how the call went');
      data.campaignCallStatus = st;
      if (call.provider === 'manual') data.status = phoneStatusFor(st);
    }
    if (body.result !== undefined) {
      const r = body.result ? readResponse(body.result) : null;
      if (body.result && !r) throw new BadRequestException(`Unknown invitation result: ${String(body.result)}`);
      data.campaignResponse = r;
    }
    // The headcount is checked against the answer the attempt will hold after this change. An answer
    // changed to one that takes no headcount (Declined, Pending, none) drops the number it had.
    const answer = 'campaignResponse' in data ? (data.campaignResponse as ReturnType<typeof readResponse>) : readResponse(call.campaignResponse);
    if (body.guestCount !== undefined) {
      const guests = readGuestCount(body.guestCount, answer);
      if ('error' in guests) throw new BadRequestException(guests.error);
      data.campaignGuestCount = guests.value;
    } else if (call.campaignGuestCount != null && !takesGuestCount(answer)) {
      data.campaignGuestCount = null;
    }
    if (body.remark !== undefined) data.summary = clean(body.remark, 2000) || null;
    if (body.calledAt !== undefined && call.provider === 'manual') data.startedAt = this.readWhen(body.calledAt);
    if (body.targetId !== undefined) {
      if (body.targetId) {
        const t = await this.prisma.callCampaignTarget.findFirst({
          where: { id: String(body.targetId), campaignId: id, removedAt: null }, select: { id: true, assignedEmployeeId: true },
        });
        if (!t) throw new BadRequestException('That customer is not on this list');
        // A salesperson links their call only to a customer of their own; an admin to anyone's.
        if (!mayRecordAttempt(s.level, t, s.me)) throw new ForbiddenException('You can link calls only to the customers assigned to you');
        data.campaignTargetId = t.id;
      } else data.campaignTargetId = null;
    }
    if (!Object.keys(data).length) return call;
    const saved = await this.prisma.callHistory.update({ where: { id: callId }, data: data as never });
    const shown = ['campaignCallStatus', 'campaignResponse', 'campaignGuestCount', 'campaignTargetId'];
    const pick = (o: Record<string, unknown>) => Object.fromEntries(shown.filter((k) => k in data).map((k) => [k, o[k] ?? null]));
    recordAudit(this.audit, user.id, 'update', CALL_HISTORY_ENTITY, callId, {
      changes: Object.keys(data), before: pick(call as never), after: pick(saved as never),
    });
    return saved;
  }
}
