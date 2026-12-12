import { Injectable, Optional } from '@nestjs/common';
import { IsArray, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { PrismaService } from '../prisma/prisma.service';
import { FIELD_VISIT_POSITIONS } from '../common/positions';
import { AgencyOnboardingService } from '../agency-onboarding/agency-onboarding.service';
import { AuditService } from '../audit/audit.service';
import { auditAssignments } from '../assignment/assignment-audit';
import { assertMayAssign, assertMayUnassign, assignableAgencyWhere } from '../assignment/assignment-sight';
import { WorkVisibilityService } from '../common/work-visibility';
import { managesAssignments } from '../assignment/assignment.rules';
import type { RequestUser } from '../common/current-user.decorator';

class AssignPair {
  @IsString()
  agencyId!: string;

  @IsString()
  employeeId!: string;
}

export class ApplyAssignmentDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AssignPair)
  assignments!: AssignPair[];
}

@Injectable()
export class AutoAssignService {
  constructor(
    private prisma: PrismaService,
    // Both writes below hand agencies to sellers in bulk. Optional so a bare unit test can build
    // the service without it.
    @Optional() private onboarding?: AgencyOnboardingService,
    // History drawer (owner, 2026-12-01): one assign/unassign row per agency these bulk writes move.
    @Optional() private audit?: AuditService,
  ) {}

  /**
   * เสนอการแบ่ง agency — เฉพาะ Sales (ไม่รวม Closer), จำกัด maxPerSales/คน (Phase 5: 30)
   *
   * For anyone who is not a manager (2026-12-11, the owner's rule of 2026-12-10 - the closer role
   * alone is not company-wide): only the agencies they may assign, theirs to change or with no seller
   * yet (assignment-sight.ts), and never themselves as a seller - what `apply` would let through. It
   * used to propose every active agency in the company. The sellers stay everybody active; their
   * counts are of this proposal only, not of the agencies they already hold.
   */
  async propose(maxPerSales?: number, viewer?: RequestUser) {
    const cap = maxPerSales && maxPerSales > 0 ? maxPerSales : undefined;
    const scope = viewer ? await assignableAgencyWhere(this.prisma, viewer) : null;
    const me = scope && viewer ? await new WorkVisibilityService(this.prisma).employeeIdFor(viewer) : null;
    const [agencies, everyone] = await Promise.all([
      this.prisma.agency.findMany({
        where: scope ? { AND: [{ status: 'active' }, scope] } : { status: 'active' },
        select: { id: true, code: true, name: true, zone: true },
        orderBy: { code: 'asc' },
      }),
      // แจกร้านให้ทั้ง Sales และ Closer (เงื่อนไขเดียวกัน)
      this.prisma.employee.findMany({
        where: { isActive: true, position: { in: [...FIELD_VISIT_POSITIONS] as never } },
        select: { id: true, name: true, code: true, zone: true },
        orderBy: { code: 'asc' },
      }),
    ]);
    const employees = me ? everyone.filter((e) => e.id !== me) : everyone; // never themselves (non-manager)

    if (employees.length === 0) {
      return { proposal: [], summary: [], unassignedAgencies: [], note: 'There are no sales staff in the system yet' };
    }

    const load = new Map<string, number>(employees.map((e) => [e.id, 0]));
    const hasRoom = (e: { id: string }) => cap === undefined || (load.get(e.id) ?? 0) < cap;
    const unassignedAgencies: { id: string; code: string; name: string; zone?: string | null }[] = [];

    const proposal = agencies.map((a) => {
      // ผู้สมัครที่โซนตรง (ยังไม่เต็ม) ก่อน ถ้าไม่มีใช้ทุกคนที่ยังไม่เต็ม
      const sameZone = a.zone ? employees.filter((e) => e.zone === a.zone && hasRoom(e)) : [];
      const pool = sameZone.length ? sameZone : employees.filter(hasRoom);
      if (pool.length === 0) {
        // เต็มทุกคนแล้ว — เกินโควต้า เหลือไว้ไม่มอบหมาย
        unassignedAgencies.push({ id: a.id, code: a.code, name: a.name, zone: a.zone });
        return {
          agencyId: a.id, agencyCode: a.code, agencyName: a.name, zone: a.zone,
          employeeId: '', employeeName: '— Not assigned (over quota) —', matchedZone: false,
        };
      }
      const chosen = pool.reduce((best, e) => ((load.get(e.id) ?? 0) < (load.get(best.id) ?? 0) ? e : best));
      load.set(chosen.id, (load.get(chosen.id) ?? 0) + 1);
      return {
        agencyId: a.id, agencyCode: a.code, agencyName: a.name, zone: a.zone,
        employeeId: chosen.id, employeeName: chosen.name, matchedZone: sameZone.length > 0,
      };
    });

    const summary = employees.map((e) => ({
      employeeId: e.id, name: e.name, code: e.code, count: load.get(e.id) ?? 0,
    }));

    return {
      proposal,
      summary: summary.sort((a, b) => b.count - a.count),
      cap: cap ?? null,
      unassignedAgencies,
      note:
        unassignedAgencies.length > 0
          ? `Quota of ${cap} per person reached — ${unassignedAgencies.length} agencies left unassigned (add sales staff or raise the quota)`
          : undefined,
    };
  }

  /**
   * The closer role reaches `apply` and `set-exact` through this controller's `@Roles`, so the rules
   * of `POST /assignments` hold here too for anyone who is not a manager (owner, 2026-12-11 -
   * assignment/assignment.rules.ts): each agency theirs to change or without a seller, never to
   * themselves, only to active sellers. Managers are unchanged. Refuses before anything is written.
   */
  async assertMayApply(user: RequestUser, dto: ApplyAssignmentDto) {
    await assertMayAssign(this.prisma, user, (dto.assignments ?? []).filter((p) => p.employeeId));
  }

  /**
   * set-exact also takes from this person every agency they hold that is not on the list: for a
   * non-manager those must be theirs to change as well.
   */
  async assertMaySetExact(user: RequestUser, employeeId: string, agencyIds: string[]) {
    if (managesAssignments(user)) return;
    const ids = [...new Set(agencyIds.filter(Boolean))];
    await assertMayAssign(this.prisma, user, ids.map((agencyId) => ({ agencyId, employeeId })), [employeeId]);
    const held = await this.prisma.agencyAssignment.findMany({
      where: { employeeId, isActive: true },
      select: { agencyId: true },
    });
    await assertMayUnassign(this.prisma, user, held.map((h) => h.agencyId).filter((a) => !ids.includes(a)));
  }

  // ยืนยันการแบ่ง — bulk (เลี่ยง loop รายตัวที่ช้า/timeout กับข้อมูลจำนวนมาก)
  async apply(dto: ApplyAssignmentDto, userId?: string) {
    const pairs = (dto.assignments ?? []).filter((p) => p.employeeId); // ข้ามร้านที่ไม่มอบหมาย
    if (!pairs.length) return { applied: 0 };
    const agencyIds = [...new Set(pairs.map((p) => p.agencyId))];
    // Who held these agencies before - only a CHANGE is a History row (an unchanged pair is not).
    const before = userId && this.audit
      ? await this.prisma.agencyAssignment.findMany({ where: { agencyId: { in: agencyIds }, isActive: true }, select: { agencyId: true, employeeId: true } }).catch(() => [])
      : [];

    // 1) ปิด assignment เดิมของ agency เหล่านี้ทั้งหมด
    await this.prisma.agencyAssignment.updateMany({
      where: { agencyId: { in: agencyIds } },
      data: { isActive: false },
    });
    // 2) สร้างคู่ใหม่ที่ยังไม่มี (คู่ที่มีอยู่จะข้าม)
    await this.prisma.agencyAssignment.createMany({
      data: pairs.map((p) => ({ agencyId: p.agencyId, employeeId: p.employeeId, isActive: true })),
      skipDuplicates: true,
    });
    // 3) เปิดใช้คู่เป้าหมาย (รวมคู่ที่มีอยู่เดิม) — group ตามเซลส์ (~จำนวนเซลส์ query)
    const byEmp = new Map<string, string[]>();
    for (const p of pairs) {
      const arr = byEmp.get(p.employeeId) ?? [];
      arr.push(p.agencyId);
      byEmp.set(p.employeeId, arr);
    }
    for (const [employeeId, ids] of byEmp) {
      await this.prisma.agencyAssignment.updateMany({
        where: { employeeId, agencyId: { in: ids } },
        data: { isActive: true, assignedAt: new Date() },
      });
    }
    await this.onboarding?.onSellersAssigned(agencyIds);
    {
      const key = (x: { agencyId: string; employeeId: string }) => `${x.agencyId}|${x.employeeId}`;
      const now = new Set(pairs.map(key));
      const was = new Set((before ?? []).map(key));
      void auditAssignments(this.prisma, this.audit, userId, 'unassign', (before ?? []).filter((b) => !now.has(key(b))), 'auto_assign').catch(() => 0);
      void auditAssignments(this.prisma, this.audit, userId, 'assign', pairs.filter((p) => !was.has(key(p))), 'auto_assign').catch(() => 0);
    }
    return { applied: pairs.length };
  }

  // ตั้ง agency ของพนักงานให้ "ตรงตามรายการนี้เป๊ะ" — ล้างของเก่าที่ไม่อยู่ในลิสต์ออก
  async setExact(employeeId: string, agencyIds: string[], userId?: string) {
    const ids = [...new Set(agencyIds.filter(Boolean))];
    // Who held what before, so the History can say which agencies this person LOST, and which
    // agencies were taken from someone else - the two things "set exactly" does silently.
    const before = userId && this.audit
      ? await this.prisma.agencyAssignment.findMany({
        where: { isActive: true, OR: [{ employeeId }, ...(ids.length ? [{ agencyId: { in: ids } }] : [])] },
        select: { agencyId: true, employeeId: true },
      }).catch(() => [])
      : [];
    const logLater = () => {
      const kept = new Set(ids);
      const lost = (before ?? []).filter((b) => !(b.employeeId === employeeId && kept.has(b.agencyId)));
      const had = new Set((before ?? []).filter((b) => b.employeeId === employeeId).map((b) => b.agencyId));
      void auditAssignments(this.prisma, this.audit, userId, 'unassign', lost, 'set_exact').catch(() => 0);
      void auditAssignments(this.prisma, this.audit, userId, 'assign',
        ids.filter((a) => !had.has(a)).map((agencyId) => ({ agencyId, employeeId })), 'set_exact').catch(() => 0);
    };
    // 1) ปิด assignment ที่ active ทั้งหมดของพนักงานคนนี้
    await this.prisma.agencyAssignment.updateMany({
      where: { employeeId, isActive: true },
      data: { isActive: false },
    });
    if (!ids.length) { logLater(); return { employeeId, count: 0 }; }
    // 2) ปิด assignment ของ agency เหล่านี้ที่ผูกกับคนอื่น (บังคับ 1 agency = 1 เจ้าของ)
    await this.prisma.agencyAssignment.updateMany({
      where: { agencyId: { in: ids }, isActive: true },
      data: { isActive: false },
    });
    // 3) สร้างคู่ที่ยังไม่มี + เปิดใช้งานคู่เป้าหมาย
    await this.prisma.agencyAssignment.createMany({
      data: ids.map((agencyId) => ({ agencyId, employeeId, isActive: true })),
      skipDuplicates: true,
    });
    await this.prisma.agencyAssignment.updateMany({
      where: { employeeId, agencyId: { in: ids } },
      data: { isActive: true, assignedAt: new Date() },
    });
    await this.onboarding?.onSellersAssigned(ids);
    logLater();
    return { employeeId, count: ids.length };
  }

  /** Who looks after what now. For a non-manager, only the agencies they may assign (as `propose`). */
  async history(limit = 100, viewer?: RequestUser) {
    const scope = viewer ? await assignableAgencyWhere(this.prisma, viewer) : null;
    const assignments = await this.prisma.agencyAssignment.findMany({
      where: scope ? { isActive: true, agency: { is: scope } } : { isActive: true },
      orderBy: { assignedAt: 'desc' },
      take: limit,
      include: {
        agency: { select: { id: true, code: true, name: true, zone: true, province: true } },
        employee: { select: { id: true, name: true, code: true } },
      },
    });
    return { assignments };
  }

  // ── สร้างแผนเยี่ยมรายปี (Yearly Visit Plan Generator) ──────────────────
  // agencyTier → frequency/year: platinum=12, gold=6, silver=4, bronze=2, standard=2
  async generateYearlyPlans(year: number, userId?: string) {
    const FREQ: Record<string, number> = { platinum: 12, gold: 6, silver: 4, bronze: 2, standard: 2 };

    const assignments = await this.prisma.agencyAssignment.findMany({
      where: { isActive: true },
      include: {
        agency: { select: { id: true, code: true, name: true, tier: true } },
        employee: { select: { id: true, name: true } },
      },
    });

    const planData: { agencyId: string; employeeId: string; planDate: Date; actionType: string; note: string }[] = [];

    for (const asgn of assignments) {
      const freq = FREQ[asgn.agency.tier ?? 'standard'] ?? 2;
      const intervalDays = Math.floor(365 / freq);

      for (let i = 0; i < freq; i++) {
        const dayOfYear = Math.round(i * intervalDays + intervalDays / 2);
        const d = new Date(Date.UTC(year, 0, 1 + dayOfYear));
        // Skip Sundays (0)
        if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
        planData.push({
          agencyId: asgn.agency.id,
          employeeId: asgn.employeeId,
          planDate: d,
          actionType: 'visit',
          note: `[Yearly ${year}] Visit ${i + 1}/${freq}`,
        });
      }
    }

    const result = await this.prisma.visitPlan.createMany({
      data: planData.map((p) => ({
        agencyId: p.agencyId,
        employeeId: p.employeeId,
        planDate: p.planDate,
        actionType: p.actionType,
        note: p.note,
        isRecurring: true,
        priority: 'medium',
        status: 'pending',
      })),
      skipDuplicates: true,
    });

    // One row for the run - visit plans are written in bulk, and each one is a 'visit_plan'.
    if (userId) {
      void this.audit?.log(userId, 'create', 'visit_plan', undefined, {
        via: 'yearly_plans', year, agenciesProcessed: assignments.length, created: result.count,
      })?.catch(() => {});
    }
    return {
      year,
      agenciesProcessed: assignments.length,
      plansCreated: result.count,
    };
  }
}
