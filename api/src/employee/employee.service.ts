import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { EmployeePosition, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateEmployeeDto, UpdateEmployeeDto } from './dto/employee.dto';
import { businessInstants, dayRangeFilter } from '../common/day-range';
import { isTaskOverdue } from '../task/task-overdue.rules';
import { buildStaffGroups } from './staff-groups.rules';
import { seenBy } from '../task/task-private.rules';
import { addSeller, sellerRoles } from '../assignment/agency-sellers.rules';
import { applySellerChange, readSellerRows } from '../assignment/agency-sellers';

/**
 * A `position` query turned into a where-clause, or nothing at all.
 *
 * `GET /employees?position=closer` has been sent by the Add Agency form since it was written, and
 * `list()` took no query parameter — so it was ignored in silence and the Closer dropdown was really
 * the whole staff list. A param an endpoint quietly drops is worse than one it rejects, because the
 * screen looks plausible. Accepts a comma list for a picker that wants more than one.
 *
 * Unknown values are passed through to the filter rather than mapped: they then match nothing, which
 * is the honest answer to "give me the people whose position is X" when there are none.
 */
/**
 * "Not linked to LINE" is NULL, never an empty string (2026-10-11).
 *
 * The employee form sends `lineUserId: ''` when the field is left blank, and it was written
 * through verbatim - `teamId` was normalised right beside it and this was not. Eight staff rows
 * ended up holding `''`, and the rich-menu reconcile counted each of them as a malformed id,
 * warning about the same eight every 30 minutes for days:
 *
 *   rich menu reconcile: skipped 8 record(s) whose LINE id is blank or malformed
 *     - 10791, 10813, 10817, 10822, 10825, Agent Ploy, Osman, test
 *
 * `partitionLineUserIds` treats NULL as "nobody to link" and silently ignores it, which is the
 * right answer for somebody who has simply not linked LINE yet. An empty string is a different
 * thing to the database and a different thing to that function, but it means exactly the same to
 * a person - so it is normalised here, at the one place the value is written.
 *
 * Trimmed as well, because "  " reaches `partitionLineUserIds` as a non-null value and would be
 * reported as malformed for the same reason.
 */
export function normaliseLineUserId<T>(v: T): T | null {
  return typeof v === 'string' && v.trim() === '' ? null : v;
}

export function positionWhere(position?: string): Prisma.EmployeeWhereInput {
  const asked = String(position ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!asked.length) return {};
  const known = Object.values(EmployeePosition) as string[];
  const values = asked.filter((v) => known.includes(v)) as EmployeePosition[];
  /**
   * Asked for positions, none of which exist. The honest answer is "nobody", not "everybody" —
   * dropping the filter is how the ignored parameter behaved, and it is the reason the Closer
   * dropdown was silently the whole staff list. The value also cannot simply be passed through:
   * `position` is an enum column, and Prisma rejects a value outside it at RUNTIME, which would
   * turn a harmless typo in a query string into a 500.
   */
  if (!values.length) return { id: { in: [] } };
  return { position: { in: values } };
}

@Injectable()
export class EmployeeService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  list(position?: string) {
    return this.prisma.employee.findMany({
      where: positionWhere(position),
      orderBy: { code: 'asc' },
      include: {
        user: { select: { id: true, email: true, role: true, additionalRoles: true, isActive: true, photoUrl: true } },
        team: { select: { id: true, name: true } },
        // นับเฉพาะร้านที่ยัง active (ที่ดูแลอยู่จริง) — ให้ตรงกับปุ่ม reset/disable
        _count: { select: { assignments: { where: { isActive: true } } } },
      },
    });
  }

  /**
   * Minimal roster for name resolution + assignment pickers — id/name/code only.
   * Safe for any authenticated user (no email/role/status), unlike the full list().
   *
   * `position` narrows it ('closer', or 'sales,closer' for a picker that wants both). It adds a
   * FILTER, not a field: the position itself is never returned, so this endpoint still shows an
   * external agency login exactly what it showed before — names and codes (owner's choice (ก),
   * 2026-10-07). Pickers that used to fetch the manager-only full list to filter client-side now ask
   * for the slice they want instead, which is why a salesperson's Closer and Seller dropdowns were
   * empty: the full list answers 403 to everyone but admin/closer/manager.
   */
  options(position?: string) {
    return this.prisma.employee.findMany({
      // exclude resigned/disabled staff (matches the Disable button)
      where: { isActive: true, ...positionWhere(position) },
      orderBy: { code: 'asc' },
      select: { id: true, name: true, code: true },
    });
  }

  /**
   * Whole groups of active staff - departments, teams, positions, management, the sales team - as
   * lists of employee ids, for the "add a whole group" pickers on meetings and tasks (2026-12-06).
   * Internal staff only (the controller refuses external logins): unlike `options`, it says who is in
   * which department.
   */
  async groups() {
    const members = await this.prisma.employee.findMany({
      where: { isActive: true },
      select: {
        id: true, position: true,
        department: { select: { id: true, name: true, isActive: true } },
        team: { select: { id: true, name: true, isActive: true } },
        user: { select: { role: true } },
      },
    });
    return buildStaffGroups(members);
  }

  async get(id: string) {
    const emp = await this.prisma.employee.findUnique({
      where: { id },
      include: { user: { select: { email: true, role: true, photoUrl: true } } },
    });
    if (!emp) throw new NotFoundException('Employee not found');
    return emp;
  }

  /**
   * งานของ seller คนนี้ — เขาทำอะไรไปแล้ว และมีแผนอะไรต่อ
   * รวมจากหลายตารางเพราะงานของ seller กระจายอยู่คนละที่ (แผนเยี่ยม / task / เข้าออฟฟิศ)
   */
  async activity(id: string, q: { from?: string; to?: string } = {}, viewerId?: string) {
    // Checked FIRST, before the employee lookup: a request that cannot be answered should not spend
    // a read finding that out. A malformed `from`/`to` is also refused rather than falling back to
    // the default window — a 400 says the date could not be read, where the default would quietly
    // answer a different question.
    const asked = dayRangeFilter(q.from, q.to, 'The activity date range');
    const from = asked?.gte ?? new Date(Date.now() - 30 * 86400000);
    const toExcl = asked?.lt ?? new Date(Date.now() + 30 * 86400000);
    const visitWindow = businessInstants(asked);

    const emp = await this.prisma.employee.findUnique({
      where: { id },
      select: { id: true, name: true, code: true, position: true, teamId: true, userId: true, user: { select: { photoUrl: true, email: true } } },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    const seenTasks = await seenBy(this.prisma, viewerId);
    const [plans, tasks, officeVisits, agencies] = await Promise.all([
      this.prisma.visitPlan.findMany({
        where: { employeeId: id, planDate: { gte: from, lt: toExcl } },
        select: {
          id: true, planDate: true, status: true, actionType: true, note: true,
          agency: { select: { id: true, name: true } },
          checkin: { select: { checkinAt: true, distanceMeters: true, withinRadius: true } },
        },
        orderBy: { planDate: 'desc' }, take: 300,
      }).catch(() => [] as any[]),
      this.prisma.task.findMany({
        where: {
          OR: [{ assignedToId: id }, { assigneeIds: { has: id } }], // งานที่แชร์ก็เป็นงานของเขา
          AND: [seenTasks],
          dueDate: { gte: from, lt: toExcl },
        },
        select: { id: true, title: true, status: true, priority: true, dueDate: true, carryCount: true, tag: true, agency: { select: { id: true, name: true } } },
        orderBy: { dueDate: 'desc' }, take: 300,
      }).catch(() => [] as any[]),
      this.prisma.officeVisit.findMany({
        // `visitAt` is a timestamp: an asked-for day is its Bangkok instants. `planDate` and `dueDate`
        // above are `@db.Date` and keep the keys. The ±30-day default is a rolling window, not a day.
        where: { deletedAt: null, saleId: emp.userId ?? '__none__', visitAt: { gte: visitWindow?.gte ?? from, lt: visitWindow?.lt ?? toExcl } },
        select: { id: true, visitAt: true, purpose: true, customerName: true, agencyId: true, note: true },
        orderBy: { visitAt: 'desc' }, take: 100,
      }).catch(() => [] as any[]),
      this.prisma.agencyAssignment.findMany({
        where: { employeeId: id, isActive: true },
        select: { agency: { select: { id: true, name: true, code: true } } },
      }).catch(() => [] as any[]),
    ]);

    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    const isDay = (d: Date | string, day: string) => new Date(d).toISOString().slice(0, 10) === day;
    const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });

    return {
      employee: emp,
      agencies: agencies.map((a: any) => a.agency).filter(Boolean),
      summary: {
        plansTotal: plans.length,
        plansDone: plans.filter((p: any) => p.status === 'done').length,
        checkins: plans.filter((p: any) => p.checkin).length,
        tasksTotal: tasks.length,
        tasksDone: tasks.filter((t: any) => t.status === 'done').length,
        // the one definition of overdue (task-overdue.rules.ts, owner 2026-12-01)
        tasksOverdue: tasks.filter((t: any) => isTaskOverdue(t, today)).length,
        officeVisits: officeVisits.length,
        // "วันนี้ทำอะไร / เมื่อวานทำอะไร / แผนต่อไป" ตามที่สเปกขอ
        today: plans.filter((p: any) => isDay(p.planDate, today)).length,
        yesterday: plans.filter((p: any) => isDay(p.planDate, yesterday)).length,
        upcoming: plans.filter((p: any) => p.planDate.toISOString().slice(0, 10) > today && p.status !== 'done').length,
      },
      plans, tasks, officeVisits,
    };
  }

  async create(dto: CreateEmployeeDto) {
    const dup = await this.prisma.employee.findUnique({ where: { code: dto.code } });
    if (dup) throw new BadRequestException(`Employee code ${dto.code} is already in use`);

    let userId: string | undefined;

    if (dto.userId) {
      // เชื่อมกับ User ที่มีอยู่แล้ว
      const user = await this.prisma.user.findUnique({ where: { id: dto.userId } });
      if (!user) throw new BadRequestException('Specified user not found');
      const already = await this.prisma.employee.findUnique({ where: { userId: dto.userId } });
      if (already) throw new BadRequestException(`This user is already linked to employee ${already.code}`);
      userId = dto.userId;
    } else if (dto.email && dto.password) {
      // สร้างบัญชี login ใหม่
      const dupUser = await this.prisma.user.findUnique({ where: { email: dto.email } });
      if (dupUser) throw new BadRequestException(`Email ${dto.email} is already in use`);
      const passwordHash = await argon2.hash(dto.password);
      const user = await this.prisma.user.create({
        data: { email: dto.email, passwordHash, name: dto.name, role: 'sales' },
      });
      userId = user.id;
    } else if (dto.email || dto.password) {
      throw new BadRequestException('Both email and password are required to create a login account');
    }

    return this.prisma.employee.create({
      data: {
        code: dto.code,
        name: dto.name,
        phone: dto.phone,
        zone: dto.zone,
        lineUserId: normaliseLineUserId(dto.lineUserId),
        ...(dto.position ? { position: dto.position } : {}),
        userId,
      },
    });
  }

  /** A staff code: not empty, not another person's. Returns it trimmed. Also used by the one staff page. */
  async checkCode(id: string, raw: string): Promise<string> {
    const code = raw.trim();
    if (!code) throw new BadRequestException('Employee code cannot be empty');
    const dup = await this.prisma.employee.findFirst({ where: { code, NOT: { id } } });
    if (dup) throw new BadRequestException(`Employee code ${code} is already in use`);
    return code;
  }

  async update(id: string, dto: UpdateEmployeeDto, actorId?: string) {
    const emp = await this.get(id);
    // switching someone off here also switches their login off (below), so the same guard as the row
    // toggle: never the primary admin, never yourself (review, 2026-11-27)
    if (dto.isActive === false) this.assertCanDisable(emp, 'disable', actorId);
    const { email, userId: linkUserId, ...rest } = dto;

    // แก้ CODE — กันซ้ำกับพนักงานคนอื่น (code เป็น unique)
    if (rest.code !== undefined) rest.code = await this.checkCode(id, rest.code);

    if (email) {
      if (!emp.userId) throw new BadRequestException('This employee has no login account yet');
      const dup = await this.prisma.user.findFirst({ where: { email, NOT: { id: emp.userId } } });
      if (dup) throw new BadRequestException(`Email ${email} is already in use`);
      await this.prisma.user.update({ where: { id: emp.userId }, data: { email } });
    }

    // เชื่อม / ยกเลิกเชื่อม User ที่มีอยู่
    let resolvedUserId: string | null | undefined;
    if (linkUserId !== undefined) {
      if (linkUserId === '' || linkUserId === null) {
        resolvedUserId = null; // unlink
      } else {
        const user = await this.prisma.user.findUnique({ where: { id: linkUserId } });
        if (!user) throw new BadRequestException('Specified user not found');
        const already = await this.prisma.employee.findFirst({
          where: { userId: linkUserId, NOT: { id } },
        });
        if (already) throw new BadRequestException(`This user is already linked to employee ${already.code}`);
        resolvedUserId = linkUserId;
      }
    }

    // sync ชื่อไป user ที่ผูกกัน เพื่อให้ตรงกับหน้า /users (ข้ามถ้ากำลัง unlink)
    const nameSyncUserId = resolvedUserId !== undefined ? resolvedUserId : emp.userId;
    if (rest.name !== undefined && nameSyncUserId) {
      await this.prisma.user.update({ where: { id: nameSyncUserId }, data: { name: rest.name } });
    }
    // Active switches the LOGIN too, as the row toggle (setActive) does — this path used to switch the
    // staff record off and leave the account able to sign in (review, 2026-11-27)
    if (rest.isActive !== undefined && nameSyncUserId) {
      await this.prisma.user.update({ where: { id: nameSyncUserId }, data: { isActive: rest.isActive } });
    }

    // teamId and lineUserId: '' -> null (see normaliseLineUserId for why the second one matters)
    const data = {
      ...rest,
      teamId: dto.teamId === '' ? null : dto.teamId,
      ...(dto.lineUserId !== undefined ? { lineUserId: normaliseLineUserId(dto.lineUserId) } : {}),
      ...(resolvedUserId !== undefined ? { userId: resolvedUserId } : {}),
    };
    return this.prisma.employee.update({ where: { id }, data });
  }

  // กันล็อกเอาต์: ห้ามปิด/ลบเฉพาะ (1) บัญชี admin หลักสำหรับกู้คืน (2) ตัวเอง
  /** The primary admin and your own account cannot be switched off or deleted. Also used by the one staff page. */
  assertCanDisable(
    emp: { userId?: string | null; user?: { email?: string } | null },
    action: string,
    currentUserId?: string,
  ) {
    const primaryAdminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@example.com';
    if (emp.user?.email === primaryAdminEmail) {
      throw new BadRequestException(`Cannot ${action} the primary admin account (${primaryAdminEmail})`);
    }
    if (currentUserId && emp.userId && emp.userId === currentUserId) {
      throw new BadRequestException(`Cannot ${action} your own account`);
    }
  }

  // เปิด/ปิดการใช้งาน sale (soft disable) — ปิดทั้ง employee และบัญชี login
  // Disable/enable = ACCOUNT status only. Assignments are intentionally NOT touched here:
  // disabling someone no longer silently returns their agencies to the pool (that was the bug that
  // wiped a resigned seller's list). To return agencies to the pool, use the explicit Reset button
  // (releaseAgencies); to restore a released list, use restoreAgencies.
  async setActive(id: string, isActive: boolean, currentUserId?: string) {
    const emp = await this.get(id);
    if (!isActive) this.assertCanDisable(emp, 'disable', currentUserId);
    await this.prisma.$transaction(async (tx) => {
      await tx.employee.update({ where: { id }, data: { isActive } });
      if (emp.userId) {
        await tx.user.update({ where: { id: emp.userId }, data: { isActive } });
      }
    });
    return { ok: true, id, isActive, returnedAgencies: 0 };
  }

  // ปลด agency ทั้งหมดของพนักงานคืน pool (ใน transaction) — คืนจำนวนที่ปลด + log audit ต่อร้าน
  private async releaseAgenciesTx(tx: any, id: string, via: 'reset' | 'disable' = 'reset'): Promise<number> {
    // Snapshot which agencies are being released BEFORE flipping them, so we can audit each one —
    // AgencyAssignment only keeps the current flag, so without this the release leaves no trace.
    const releasing: Array<{ agencyId: string; agency: { name: string | null } | null }> =
      await tx.agencyAssignment.findMany({
        where: { employeeId: id, isActive: true },
        select: { agencyId: true, agency: { select: { name: true } } },
      });
    if (releasing.length) {
      await tx.agencyAssignment.updateMany({
        where: { employeeId: id, isActive: true },
        data: { isActive: false },
      });
      const emp = await tx.employee.findUnique({ where: { id }, select: { name: true } });
      for (const a of releasing) {
        void this.audit.log(id, 'unassign', 'agency', a.agencyId, {
          agencyName: a.agency?.name ?? null, employeeId: id, employeeName: emp?.name ?? null, releasedVia: via,
        });
      }
    }
    // ลบแผนเยี่ยม auto-gen ที่ยังไม่ได้ทำ + task อัตโนมัติที่ยัง pending (ไม่ทิ้ง residue)
    await tx.visitPlan.deleteMany({
      where: { employeeId: id, status: 'pending', note: { contains: '[AssignmentPlan:' } },
    });
    await tx.task.deleteMany({
      where: { assignedToId: id, tag: 'visit', status: 'pending' },
    });
    return releasing.length;
  }

  // ── รายการ agency ที่เคยถูกปลด (isActive=false) ของพนักงานคนนี้ — สำหรับกู้คืน ──
  // แต่ละร้านมี flag `conflict` = ตอนนี้ถูก assign ให้คนอื่นอยู่หรือยัง (กัน double-assign ตอน restore)
  async releasedAgencies(id: string) {
    const emp = await this.get(id);
    const rows = await this.prisma.agencyAssignment.findMany({
      where: { employeeId: id, isActive: false },
      select: { agencyId: true, assignedAt: true, agency: { select: { id: true, name: true, code: true } } },
      orderBy: { agency: { name: 'asc' } },
    });
    const agencyIds = rows.map((r) => r.agencyId);
    // Main and co-sellers (owner, 2026-12-22; several co-sellers 2026-12-28): an agency always takes
    // this person back - as main seller if it has none, as a co-seller beside its main seller. Nothing
    // is a conflict any more; `conflict`/`conflictWith` stay in the answer for the page's sake.
    const current = agencyIds.length ? await readSellerRows(this.prisma, agencyIds) : [];
    const holders = current.length
      ? await this.prisma.employee.findMany({ where: { id: { in: [...new Set(current.map((r) => r.employeeId))] } }, select: { id: true, name: true } })
      : [];
    const nameOf = new Map(holders.map((h) => [h.id, h]));
    const conflictBy = new Map<string, { id: string; name: string } | null>();
    const seatOf = new Map<string, 'main' | 'co'>();
    for (const agencyId of agencyIds) {
      const before = current.filter((r) => r.agencyId === agencyId && r.employeeId !== id);
      const change = addSeller(before, { employeeId: id, position: (emp as { position?: string | null }).position ?? null });
      if ('error' in change) conflictBy.set(agencyId, nameOf.get(sellerRoles(before).main?.employeeId ?? '') ?? null);
      else seatOf.set(agencyId, change.set.find((w) => w.employeeId === id)?.role ?? 'main');
    }

    // Audit-log reconstruction of the employee's ACTUAL book: a released row is a permanent
    // historical marker (any past assign→unassign/auto-assign churn leaves one), so the raw list is
    // polluted. Instead, replay assign/unassign audit events for this employee per agency — an agency
    // whose most-recent event is 'assign' (with no later 'unassign') was part of the book when it was
    // released. `suggested` flags those so the UI can pre-select the real set, not every stale row.
    // Note: only the manual assign/unassign path writes audit — purely auto-assigned agencies won't be
    // suggested (they'd need manual selection).
    const events = await this.prisma.auditLog.findMany({
      where: {
        entity: 'agency',
        action: { in: ['assign', 'unassign'] as never },
        metadata: { path: ['employeeId'], equals: id },
      },
      select: { action: true, entityId: true },
      orderBy: { createdAt: 'asc' },
    });
    const lastAction = new Map<string, string>();
    for (const e of events) if (e.entityId) lastAction.set(e.entityId, e.action);
    const suggested = new Set(
      [...lastAction.entries()].filter(([, a]) => a === 'assign').map(([aid]) => aid),
    );

    return rows.map((r) => ({
      agencyId: r.agencyId,
      agencyName: r.agency?.name ?? null,
      agencyCode: r.agency?.code ?? null,
      releasedAt: r.assignedAt,
      conflict: conflictBy.has(r.agencyId),
      conflictWith: conflictBy.get(r.agencyId) ?? null,
      seat: seatOf.get(r.agencyId) ?? null,
      suggested: suggested.has(r.agencyId),
    }));
  }

  // ── กู้คืน agency ที่ถูกปลดกลับให้พนักงานคนนี้ (isActive=true) ──
  // ข้ามร้านที่ตอนนี้ถูก assign ให้คนอื่นอยู่ (conflict) เสมอ — ไม่สร้าง double-assign
  async restoreAgencies(id: string, agencyIds?: string[], currentUserId?: string) {
    const emp = await this.get(id);
    const inactive = await this.prisma.agencyAssignment.findMany({
      where: {
        employeeId: id,
        isActive: false,
        ...(agencyIds && agencyIds.length ? { agencyId: { in: agencyIds } } : {}),
      },
      select: { agencyId: true, agency: { select: { name: true } } },
    });
    // Each agency takes this person back as main seller if it has none, as co-seller if it has a
    // main seller only, and not at all when it has both (owner, 2026-12-22: two people per agency).
    // Before, any other active seller made it a conflict.
    const conflictSet = new Set<string>();
    let restored = 0;
    for (const r of inactive) {
      const before = await readSellerRows(this.prisma, r.agencyId);
      const change = addSeller(before, { employeeId: id, position: (emp as { position?: string | null }).position ?? null });
      if ('error' in change) { conflictSet.add(r.agencyId); continue; }
      await this.prisma.$transaction((tx) => applySellerChange(tx, r.agencyId, change, before));
      restored++;
      void this.audit.log(currentUserId ?? id, 'restore', 'agency', r.agencyId, {
        agencyName: r.agency?.name ?? null, employeeId: id, employeeName: emp.name,
        role: change.set.find((w) => w.employeeId === id)?.role ?? 'main',
      });
    }
    return { ok: true, restored, skipped: Array.from(conflictSet) };
  }

  // Reset/ปลด agency ทั้งหมดของเซลคืน pool โดยไม่ปิดใช้งาน (เซลยัง active)
  async releaseAgencies(id: string) {
    await this.get(id);
    let returnedAgencies = 0;
    await this.prisma.$transaction(async (tx) => {
      returnedAgencies = await this.releaseAgenciesTx(tx, id);
      // ล้าง residue ที่ถูก cancel ค้าง
      await tx.visitPlan.deleteMany({
        where: { employeeId: id, status: 'cancelled', note: { contains: '[AssignmentPlan:' } },
      });
    });
    return { ok: true, id, returnedAgencies };
  }

  async delete(id: string, currentUserId?: string) {
    const emp = await this.get(id);
    this.assertCanDisable(emp, 'delete', currentUserId);

    // ลบ child records ที่ FK ไม่มี cascade ก่อน (best-effort — ข้ามตารางที่ยังไม่มีจริงใน DB)
    // (ที่มี cascade: assignments, visitPlans, checkins, tasks, monthlyPlans, kpiTargets,
    //  dailySchedules, planVersionItems, leaveRequests, notificationLogs → ลบอัตโนมัติ;
    //  Agency addedBy/closer, PR responsible, lead assignedTo → SetNull)
    const clear = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (e: any) {
        // P2021 = ตารางไม่มีในฐานข้อมูล (ไม่มี FK มา block อยู่แล้ว) → ข้ามได้
        if (e?.code === 'P2021' || /does not exist/i.test(String(e?.message))) return;
        throw e;
      }
    };
    await clear(() => this.prisma.documentRecord.deleteMany({ where: { employeeId: id } }));
    await clear(() => this.prisma.expenseReport.deleteMany({ where: { employeeId: id } }));
    await clear(() => this.prisma.trainingRecord.deleteMany({ where: { employeeId: id } }));
    await clear(() => this.prisma.employeeEvaluation.deleteMany({ where: { employeeId: id } }));
    await clear(() => this.prisma.broadcastRecipient.deleteMany({ where: { employeeId: id } }));
    await clear(() => this.prisma.calendarEvent.deleteMany({ where: { employeeId: id } }));
    await clear(() => this.prisma.goFiveAppointment.deleteMany({ where: { employeeId: id } }));

    try {
      await this.prisma.employee.delete({ where: { id } });
    } catch (e: any) {
      if (e?.code === 'P2003') {
        throw new BadRequestException(
          'This employee cannot be deleted because other records refer to them. Use the Disable button instead.',
        );
      }
      throw e;
    }
    // ลบบัญชี login ที่ผูกไว้ (ถ้ามี) เพื่อไม่ให้ล็อกอินได้อีก
    if (emp.userId) {
      await this.prisma.user.delete({ where: { id: emp.userId } }).catch(() => {});
    }
    return { ok: true };
  }
}
