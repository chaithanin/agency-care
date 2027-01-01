import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { isAssignerPosition } from '../common/positions';
import { AgencyOnboardingService } from '../agency-onboarding/agency-onboarding.service';
import { AuditService } from '../audit/audit.service';
import { auditAssignments } from './assignment-audit';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import type { RequestUser } from '../common/current-user.decorator';
import { assertMayAssign, assertMayUnassign } from './assignment-sight';
import { BULK_MANAGERS_ONLY, NOT_YOUR_SELLER, managesAssignments, sellerInSight } from './assignment.rules';
import { sightService } from '../common/sight-ids';
import { addSeller, removeSeller, setSellers, type SellerRole } from './agency-sellers.rules';
import { applySellerChange, readSellerRows } from './agency-sellers';

@Injectable()
export class AssignmentService {
  constructor(
    private prisma: PrismaService,
    private onboarding: AgencyOnboardingService,
    private audit: AuditService,
    @Optional() private realtime?: RealtimeGateway,
  ) {}

  private readonly logger = new Logger(AssignmentService.name);

  /**
   * Tell open pages that who looks after an agency changed (2026-12-10).
   *
   * The agency list loads once and was never told: a seller given an agency kept showing as
   * "Not assigned" on a list opened before the change, while the agency's own page - loaded later -
   * named them. Same data, two ages; the owner read it as the list being wrong. The Master Agency
   * list now reloads on this event.
   */
  private changed(agencyIds: string[]) {
    this.realtime?.emitChange('agencies', { agencyIds: [...new Set(agencyIds)], reason: 'assignment' });
  }

  /**
   * Who may give an agency to somebody else (owner, 2026-10-27).
   *
   * Roles `admin` and `closer` always could — that is unchanged and is spelled out here rather than
   * left to the controller's `@Roles`, because the three write routes now admit `sales`/`staff` at
   * the guard so an Online Sale can reach them at all. Admitting them at the guard is only safe
   * because this runs first: a plain salesperson gets 403 from here, not from the decorator.
   *
   * That is the whole trade. The decorator cannot see `position` — it is a column on Employee, not
   * a claim on the token — which is the same reason `agency_support_manager` is checked in code
   * everywhere it appears.
   */
  async assertCanAssign(user: { id: string; role?: string | null }) {
    if (['admin', 'closer', 'manager', 'super_admin'].includes(user.role ?? '')) return;
    const emp = await this.prisma.employee
      .findFirst({ where: { userId: user.id }, select: { position: true } })
      .catch(() => null);
    if (isAssignerPosition(emp?.position)) return;
    throw new ForbiddenException('Only Online Sale, Closer or an administrator can assign an agency to a salesperson');
  }

  /**
   * Which agency to whom (owner, 2026-12-11 - see assignment.rules.ts): for a non-manager, an agency
   * that is theirs to change or has no seller yet, never to themselves, and only to an active seller.
   * After `assertCanAssign`, before anything is written.
   */
  assertMayAssign(user: RequestUser, agencyId: string, employeeId: string) {
    return assertMayAssign(this.prisma, user, [{ agencyId, employeeId }]);
  }

  /** Taking a seller off: for a non-manager, only an agency that is theirs to change. */
  assertMayUnassign(user: RequestUser, agencyId: string) {
    return assertMayUnassign(this.prisma, user, [agencyId]);
  }

  /**
   * The agency form's two sellers: each person named as an assignment (never yourself, only an active
   * seller, an agency theirs or without a seller), and, when the agency has sellers already, the
   * agency must be theirs to change - as for taking one off. Nothing for a manager.
   */
  async assertMaySetSellers(user: RequestUser, agencyId: string, employeeIds: (string | null | undefined)[]) {
    const held = new Set((await this.prisma.agencyAssignment.findMany({
      where: { agencyId, isActive: true }, select: { employeeId: true },
    })).map((r) => r.employeeId));
    // Only the people who are NEW to the agency are an assignment: saving the form with yourself
    // already on it as main seller is not assigning an agency to yourself.
    const added = [...new Set(employeeIds.filter(Boolean) as string[])].filter((id) => !held.has(id));
    if (added.length) await assertMayAssign(this.prisma, user, added.map((employeeId) => ({ agencyId, employeeId })));
    if (held.size) await assertMayUnassign(this.prisma, user, [agencyId]);
  }

  /** `POST /assignments/bulk` also rewrites every customer's seller at the agency: managers only. */
  assertMayBulkAssign(user: RequestUser) {
    if (!managesAssignments(user)) throw new ForbiddenException(BULK_MANAGERS_ONLY);
  }

  // Capacity Matrix — เซลแต่ละคนรับได้เท่าไร (capacity) / รับไปแล้วกี่ราย (assigned) / เหลือ (remaining)
  async capacityMatrix() {
    const emps = await this.prisma.employee.findMany({
      where: { isActive: true },
      select: { id: true, name: true, code: true, position: true, capacity: true, inTraining: true },
      orderBy: { name: 'asc' },
    });
    const counts = await this.prisma.agencyAssignment.groupBy({
      by: ['employeeId'],
      where: { isActive: true },
      _count: { _all: true },
    });
    const byEmp = new Map(counts.map((c) => [c.employeeId, c._count._all]));
    return emps.map((e) => {
      const assigned = byEmp.get(e.id) ?? 0;
      const capacity = e.capacity ?? 100;
      const remaining = capacity - assigned;
      const pct = capacity > 0 ? Math.round((assigned / capacity) * 100) : 0;
      return {
        employeeId: e.id, name: e.name, code: e.code, position: e.position,
        inTraining: e.inTraining, capacity, assigned, remaining, pct,
        status: remaining < 0 ? 'over' : pct >= 90 ? 'full' : pct >= 70 ? 'high' : 'ok',
      };
    });
  }

  async setCapacity(employeeId: string, capacity: number, userId?: string) {
    if (capacity == null || capacity < 0) throw new NotFoundException('Invalid capacity');
    const before = userId ? await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { capacity: true, name: true } }).catch(() => null) : null;
    const row = await this.prisma.employee.update({ where: { id: employeeId }, data: { capacity } });
    // History (owner, 2026-12-01): a seller's agency capacity is set on the Assignments page.
    if (userId) {
      void this.audit.log(userId, 'update', 'employee', employeeId, {
        name: row?.name ?? before?.name ?? null, via: 'assignment_capacity',
        changes: ['capacity'], before: { capacity: before?.capacity ?? null }, after: { capacity },
      })?.catch(() => {});
    }
    return row;
  }

  // มอบหมาย agency ให้ employee (upsert: ถ้าเคยมีแล้ว set active)
  // bulk assign agency→seller (จาก Excel import) + ตั้ง owner ให้ CustomerLead ที่ผูก agency นั้น
  async bulkAssign(items: { agencyId: string; employeeId: string }[], userId?: string) {
    let assigned = 0, ownersSet = 0, full = 0;
    const assignedIds: string[] = [];
    const added: { agencyId: string; employeeId: string }[] = [];
    const positions = new Map((await this.prisma.employee.findMany({
      where: { id: { in: [...new Set(items.map((i) => i.employeeId).filter(Boolean))] } },
      select: { id: true, position: true },
    }).catch(() => [] as { id: string; position: string | null }[])).map((e) => [e.id, e.position as string | null]));
    for (const it of items) {
      if (!it.agencyId || !it.employeeId) continue;
      try {
        // Added the way "Add seller" adds (owner, 2026-12-22: a main seller and co-sellers): main if
        // the agency has none, a co-seller otherwise - as many as are added (2026-12-28), so nothing
        // is skipped and `full` stays 0 (kept in the answer for pages opened before). It never takes
        // anybody off, as before.
        const before = await readSellerRows(this.prisma, it.agencyId);
        const change = addSeller(before, { employeeId: it.employeeId, position: positions.get(it.employeeId) ?? null });
        if ('error' in change) { full++; continue; }
        await this.prisma.$transaction((tx) => applySellerChange(tx, it.agencyId, change, before));
        // ร้านที่ map ให้เซล = ร้าน priority → ตั้ง focus (จัดตารางงานก่อน)
        await this.prisma.agency.update({ where: { id: it.agencyId }, data: { isFocus: true } }).catch(() => {});
        assigned++;
        assignedIds.push(it.agencyId);
        added.push(it);
        // The agency's customers go to its MAIN seller. A co-seller sees them through the agency
        // (common/customer-sight.ts) and must not take them away from the main seller.
        if (change.set.some((w) => w.employeeId === it.employeeId && w.role === 'main')) {
          const r = await this.prisma.customerLead.updateMany({
            where: { agencyId: it.agencyId },
            data: { ownerIds: [it.employeeId] },
          });
          ownersSet += r.count;
        }
      } catch { /* skip failed */ }
    }
    // This is the spreadsheet path - the one the owner's "new agencies come to Onboarding with
    // their seller" is about. `assign` below has always told the onboarding; this did not, so an
    // uploaded agency kept an onboarding with nobody on it and no tasks.
    await this.onboarding.onSellersAssigned(assignedIds, userId);
    // One 'assign' row per agency, the same shape `assign` writes: the agency's assignment history
    // (history() below) and its History drawer read these, so an uploaded mapping must not be the
    // one way to give an agency a seller that leaves no trace (owner, 2026-12-01).
    void auditAssignments(this.prisma, this.audit, userId, 'assign', added, 'bulk_assign').catch(() => 0);
    if (assignedIds.length) this.changed(assignedIds);
    return { assigned, ownersSet, full };
  }

  /**
   * Add somebody to the agency (owner, 2026-12-22): its main seller when it has none, else its
   * co-seller, refused when it has both (agency-sellers.rules.ts `addSeller`). `role: 'main'` makes
   * them the main seller and the main seller before them the co-seller; it is still refused when
   * the agency has two other people.
   */
  async assign(agencyId: string, employeeId: string, userId?: string, wanted?: SellerRole) {
    const [agency, employee] = await Promise.all([
      this.prisma.agency.findUnique({ where: { id: agencyId } }),
      this.prisma.employee.findUnique({ where: { id: employeeId } }),
    ]);
    if (!agency) throw new NotFoundException('Agency not found');
    if (!employee) throw new NotFoundException('Employee not found');

    const before = await readSellerRows(this.prisma, agencyId);
    const change = addSeller(before, { employeeId, position: employee.position }, wanted);
    if ('error' in change) throw new BadRequestException(change.error);
    await this.prisma.$transaction((tx) => applySellerChange(tx, agencyId, change, before));
    const res = await this.prisma.agencyAssignment.findUnique({ where: { agencyId_employeeId: { agencyId, employeeId } } });
    const role = change.set.find((w) => w.employeeId === employeeId)?.role ?? 'main';

    // ประวัติการมอบหมาย — AgencyAssignment เก็บแค่สถานะปัจจุบัน จึงต้อง log แยกไว้ที่ audit
    // ไม่งั้นย้าย seller แล้วรู้ไม่ได้เลยว่าใครเคยดูแลร้านนี้มาก่อน
    void this.audit.log(userId ?? employeeId, 'assign', 'agency', agencyId, {
      agencyName: agency.name, employeeId, employeeName: employee.name, role,
    });

    // A seller was given an agency: an onboarding with nobody on it gets this seller, and a new
    // agency without one gets its onboarding.
    //
    // This line used to call the OLD OnboardingService, which writes `agency_onboardings` - a
    // table no screen reads - behind a `.catch(() => {})`, and only for stages the column does not
    // default to. So it ran rarely, wrote somewhere invisible, and could not be seen failing.
    // Which agencies count as new is now decided in one place, inside `onSellerAssigned`.
    await this.onboarding.onSellerAssigned(agencyId, userId).catch((e) =>
      this.logger.warn(`onboarding onSellerAssigned(${agencyId}) failed: ${(e as Error).message}`),
    );
    this.changed([agencyId]);
    return res;
  }

  async unassign(agencyId: string, employeeId: string, userId?: string) {
    // Taking the main seller off makes the first co-seller the main seller (agency-sellers.rules.ts).
    const before = await readSellerRows(this.prisma, agencyId);
    await this.prisma.$transaction((tx) => applySellerChange(tx, agencyId, removeSeller(before, employeeId), before));
    const [agency, employee] = await Promise.all([
      this.prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true } }),
      this.prisma.employee.findUnique({ where: { id: employeeId }, select: { name: true } }),
    ]);
    void this.audit.log(userId ?? employeeId, 'unassign', 'agency', agencyId, {
      agencyName: agency?.name, employeeId, employeeName: employee?.name,
    });
    this.changed([agencyId]);
    return { ok: true };
  }

  /**
   * The agency form's "Main seller" and "Co-sellers" (owner, 2026-12-22; several co-sellers
   * 2026-12-28): exactly these people, or fewer, or none. Sellers not named are taken off; support
   * managers are left alone. One History row per person who came, went or changed seat.
   */
  async setSellers(agencyId: string, next: { mainId: string | null; coIds: string[] }, userId?: string) {
    const agency = await this.prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true, name: true } });
    if (!agency) throw new NotFoundException('Agency not found');
    const named = [...new Set([next.mainId, ...next.coIds].filter(Boolean) as string[])];
    const people = named.length
      ? await this.prisma.employee.findMany({ where: { id: { in: named } }, select: { id: true, name: true } })
      : [];
    if (people.length !== new Set(named).size) throw new NotFoundException('Employee not found');

    const before = await readSellerRows(this.prisma, agencyId);
    const change = setSellers(before, next);
    if ('error' in change) throw new BadRequestException(change.error);
    await this.prisma.$transaction((tx) => applySellerChange(tx, agencyId, change, before));

    const was = new Map(before.map((r) => [r.employeeId, r.role === 'co' ? 'co' : 'main']));
    const names = new Map(people.map((p) => [p.id, p.name]));
    const gone = change.end.length
      ? await this.prisma.employee.findMany({ where: { id: { in: change.end } }, select: { id: true, name: true } }).catch(() => [])
      : [];
    for (const g of gone) names.set(g.id, g.name);
    const log = (action: 'assign' | 'unassign', employeeId: string, role?: string) =>
      void this.audit.log(userId ?? employeeId, action, 'agency', agencyId, {
        agencyName: agency.name, employeeId, employeeName: names.get(employeeId) ?? null, via: 'agency_form', ...(role ? { role } : {}),
      })?.catch(() => {});
    for (const id of change.end) log('unassign', id);
    for (const w of change.set) if (was.get(w.employeeId) !== w.role) log('assign', w.employeeId, w.role);

    if (change.set.length) {
      await this.onboarding.onSellerAssigned(agencyId, userId).catch((e) =>
        this.logger.warn(`onboarding onSellerAssigned(${agencyId}) failed: ${(e as Error).message}`),
      );
    }
    this.changed([agencyId]);
    const coIds = change.set.filter((w) => w.role === 'co').map((w) => w.employeeId);
    return { ok: true, mainId: change.set.find((w) => w.role === 'main')?.employeeId ?? null, coIds, coId: coIds[0] ?? null };
  }

  /**
   * ประวัติการมอบหมายของ agency นี้ — ใครเคยดูแล มอบเมื่อไร ถอนเมื่อไร
   *
   * For whoever may open the agency (2026-12-11): the same sight as the agency's own page
   * (`GET /agencies/:id`, deals included), so the history of an agency nobody let you open is a 403
   * here as there. It used to answer any agency to the closer role.
   */
  async history(agencyId: string, viewer?: RequestUser) {
    if (viewer) await sightService(this.prisma).assertAgency(viewer, agencyId);
    const logs = await this.prisma.auditLog.findMany({
      where: { entity: 'agency', entityId: agencyId, action: { in: ['assign', 'unassign'] } },
      orderBy: { createdAt: 'desc' }, take: 200,
      include: { user: { select: { name: true } } },
    }).catch(() => [] as any[]);
    return logs.map((l: any) => ({
      id: l.id,
      action: l.action,
      at: l.createdAt,
      by: l.user?.name ?? '',
      employeeName: (l.metadata as any)?.employeeName ?? '',
      role: (l.metadata as any)?.role ?? null,
    }));
  }

  /**
   * agency ที่เซลส์คนนี้ดูแล
   *
   * For that seller, the leader set on their team (`Team.leaderId`) and managers (2026-12-11): the
   * people of the shared sight. It used to answer any seller's agencies to the closer role.
   */
  async byEmployee(employeeId: string, viewer?: RequestUser) {
    if (viewer && !sellerInSight(await sightService(this.prisma).sightFor(viewer, { deals: false }), employeeId)) {
      throw new ForbiddenException(NOT_YOUR_SELLER);
    }
    return this.prisma.agencyAssignment.findMany({
      where: { employeeId, isActive: true },
      include: { agency: true },
      orderBy: { assignedAt: 'desc' },
    });
  }

}
