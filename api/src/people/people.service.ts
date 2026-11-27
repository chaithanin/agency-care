import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RequestUser } from '../common/current-user.decorator';
import { DEFAULT_PERMISSIONS, PERMISSION_KEYS, legacyPositionFor } from '../prisma/people-seed';

export interface CreateEmployeeDto {
  // User account
  existingUserId?: string; // link an existing user instead of creating a new one (pull email/name)
  email: string;
  password: string;
  systemRole?: string; // สิทธิ์เข้าระบบ — คนละเรื่องกับ position
  // Staff profile
  photoUrl?: string;
  code: string;
  name: string;
  nickname?: string;
  phone?: string;
  lineUserId?: string;
  departmentId?: string;
  positionId?: string;
  teamId?: string;
  zoneId?: string;
  reportsToId?: string;
  permissions?: Record<string, boolean>;
  isActive?: boolean;
}

/**
 * People — คนหนึ่งคน = User (บัญชี login) + Employee (โปรไฟล์พนักงาน)
 * สร้างพร้อมกันในทีเดียวจากหน้า Add Employee ไม่ต้องกรอกสองที่
 */
@Injectable()
export class PeopleService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  // ── master data ────────────────────────────────────────────────────────
  listDepartments() {
    return this.prisma.department.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { employees: true, positions: true } } },
    });
  }

  listPositions(departmentId?: string) {
    return this.prisma.jobPosition.findMany({
      where: departmentId ? { departmentId } : undefined,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { department: { select: { id: true, name: true } }, _count: { select: { employees: true } } },
    });
  }

  listZones() {
    return this.prisma.workZone.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { employees: true } } },
    });
  }

  listTeams() {
    return this.prisma.team.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      include: { _count: { select: { members: true } } },
    });
  }

  /** ตัวเลือกทั้งหมดของฟอร์ม Add Employee ในคำขอเดียว */
  async formOptions() {
    const [departments, positions, zones, teams, managers] = await Promise.all([
      this.listDepartments(), this.listPositions(), this.listZones(), this.listTeams(),
      this.prisma.employee.findMany({
        where: { isActive: true },
        select: { id: true, name: true, code: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return {
      departments, positions, zones, teams, managers,
      permissionKeys: PERMISSION_KEYS,
      defaultPermissions: DEFAULT_PERMISSIONS,
    };
  }

  private async upsertMaster(table: 'department' | 'jobPosition' | 'workZone', dto: any, id?: string) {
    const name = String(dto?.name ?? '').trim();
    if (!name) throw new BadRequestException('Name is required');
    const data: any = { name, isActive: dto.isActive ?? true };
    if (dto.sortOrder !== undefined) data.sortOrder = Number(dto.sortOrder) || 0;
    if (table === 'jobPosition' && dto.departmentId !== undefined) data.departmentId = dto.departmentId || null;
    const model = this.prisma[table] as any;
    if (id) return model.update({ where: { id }, data });
    const code = String(dto?.code ?? name).trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
    const dup = await model.findUnique({ where: { code } });
    if (dup) throw new BadRequestException(`Code "${code}" already exists`);
    return model.create({ data: { ...data, code } });
  }

  createDepartment(dto: any) { return this.upsertMaster('department', dto); }
  updateDepartment(id: string, dto: any) { return this.upsertMaster('department', dto, id); }
  createPosition(dto: any) { return this.upsertMaster('jobPosition', dto); }
  updatePosition(id: string, dto: any) { return this.upsertMaster('jobPosition', dto, id); }
  createZone(dto: any) { return this.upsertMaster('workZone', dto); }
  updateZone(id: string, dto: any) { return this.upsertMaster('workZone', dto, id); }

  /** ลบได้เฉพาะที่ไม่มีคนใช้อยู่ — ไม่งั้นพนักงานจะหลุดสังกัด */
  async removeMaster(kind: 'department' | 'position' | 'zone', id: string) {
    const where =
      kind === 'department' ? { departmentId: id }
        : kind === 'position' ? { positionId: id } : { zoneId: id };
    const used = await this.prisma.employee.count({ where });
    if (used > 0) throw new BadRequestException(`Cannot delete — ${used} employee(s) still use it`);
    const model = kind === 'department' ? this.prisma.department
      : kind === 'position' ? this.prisma.jobPosition : this.prisma.workZone;
    await (model as any).delete({ where: { id } });
    return { ok: true };
  }

  /** ตำแหน่งเดิมที่ต้องเซ็ตคู่กัน — ตรรกะสิทธิ์หลายที่ยังอ่านช่องนี้อยู่ */
  private async legacyPositionOf(positionId?: string | null) {
    if (!positionId) return undefined;
    const pos = await this.prisma.jobPosition.findUnique({
      where: { id: positionId }, select: { code: true },
    }).catch(() => null);
    return legacyPositionFor(pos?.code);
  }

  // ── สร้างพนักงาน = User + Employee ในทีเดียว ───────────────────────────
  async createEmployee(user: RequestUser, dto: CreateEmployeeDto) {
    // Link an existing user (pull their account) instead of creating a new one.
    const linkUser = dto.existingUserId
      ? await this.prisma.user.findUnique({ where: { id: String(dto.existingUserId) } })
      : null;
    if (dto.existingUserId && !linkUser) throw new BadRequestException('Selected user was not found');
    if (linkUser) {
      const already = await this.prisma.employee.findFirst({ where: { userId: linkUser.id }, select: { id: true } });
      if (already) throw new BadRequestException('This user already has a staff profile');
    }

    const email = String(dto.email ?? linkUser?.email ?? '').trim().toLowerCase();
    const code = String(dto.code ?? '').trim();
    const name = String(dto.name ?? linkUser?.name ?? '').trim();
    const missing: string[] = [];
    if (!email) missing.push('Email');
    if (!linkUser && (!dto.password || String(dto.password).length < 6)) missing.push('Password (at least 6 characters)');
    if (!name) missing.push('Full Name');
    if (!code) missing.push('Staff Code');
    if (!dto.departmentId) missing.push('Department');
    if (!dto.positionId) missing.push('Position');
    if (missing.length) {
      throw new BadRequestException({
        message: `Please complete: ${missing.join(', ')}`, code: 'EMPLOYEE_INCOMPLETE', missing,
      });
    }

    const [dupUser, dupEmp] = await Promise.all([
      linkUser ? Promise.resolve(null) : this.prisma.user.findUnique({ where: { email } }),
      this.prisma.employee.findUnique({ where: { code } }),
    ]);
    if (dupUser) throw new BadRequestException(`Email ${email} is already in use`);
    if (dupEmp) throw new BadRequestException(`Staff code ${code} is already in use`);

    const permissions = { ...DEFAULT_PERMISSIONS, ...(dto.permissions ?? {}) };
    const legacyPosition = await this.legacyPositionOf(dto.positionId);
    // System Role คนละเรื่องกับ Position — ค่าเริ่มต้นเป็น sales (สิทธิ์ต่ำสุดที่ใช้งานได้)
    const role = (dto.systemRole ?? 'sales') as never;
    const isActive = dto.isActive ?? true;

    // สร้าง User + Employee ในทรานแซกชันเดียว — ไม่ให้เหลือ user ลอยถ้า employee พัง
    const result = await this.prisma.$transaction(async (tx) => {
      const created = linkUser
        ? linkUser // reuse the existing user account
        : await tx.user.create({
            data: {
              email, name, passwordHash: await argon2.hash(String(dto.password)),
              role, activeRole: role, isActive, photoUrl: dto.photoUrl ?? null,
            },
          });
      const emp = await tx.employee.create({
        data: {
          userId: created.id, code, name,
          nickname: dto.nickname ?? null, phone: dto.phone ?? null,
          photoUrl: dto.photoUrl ?? null, lineUserId: dto.lineUserId ?? null,
          // '' → null: empty optional FKs must be null, otherwise Postgres FK violation
          departmentId: dto.departmentId || null, positionId: dto.positionId || null,
          teamId: dto.teamId || null, zoneId: dto.zoneId || null,
          reportsToId: dto.reportsToId || null,
          ...(legacyPosition ? { position: legacyPosition as never } : {}),
          permissions: permissions as never,
          isActive,
        },
      });
      return { user: created, employee: emp };
    });

    await this.audit.log(user.id, 'create', 'employee', result.employee.id, {
      after: { email, code, name, role },
      remark: 'Created user account + staff profile together',
    }).catch(() => {});

    return {
      employeeId: result.employee.id,
      userId: result.user.id,
      created: ['User account', 'Staff profile', 'Permissions', 'Employee record'],
    };
  }

  async updateEmployeeProfile(user: RequestUser, id: string, dto: Partial<CreateEmployeeDto>) {
    const emp = await this.prisma.employee.findUnique({ where: { id } });
    if (!emp) throw new NotFoundException('Employee not found');
    const data: any = {};
    for (const k of ['name', 'nickname', 'phone', 'lineUserId', 'photoUrl',
      'departmentId', 'positionId', 'teamId', 'zoneId', 'reportsToId'] as const) {
      if (dto[k] !== undefined) data[k] = (dto as any)[k] || null;
    }
    // Only when the position actually CHANGES (owner, 2026-11-27): the edit form sends positionId
    // with every save, and recomputing it then wrote 'sales' over a position set elsewhere (an
    // Online Sale person lost the tab and its reminders by having their phone number edited).
    if (dto.positionId !== undefined && (dto.positionId || null) !== emp.positionId) {
      const legacy = await this.legacyPositionOf(dto.positionId);
      if (legacy) data.position = legacy;
    }
    if (dto.permissions) data.permissions = { ...DEFAULT_PERMISSIONS, ...dto.permissions };
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    // กัน loop: ห้ามให้ตัวเองเป็นหัวหน้าตัวเอง
    if (data.reportsToId === id) throw new BadRequestException('An employee cannot report to themselves');

    const updated = await this.prisma.employee.update({ where: { id }, data });
    if (emp.userId && (dto.isActive !== undefined || dto.name || dto.systemRole)) {
      await this.prisma.user.update({
        where: { id: emp.userId },
        data: {
          ...(dto.name ? { name: dto.name } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.systemRole ? { role: dto.systemRole as never, activeRole: dto.systemRole as never } : {}),
        },
      }).catch(() => {});
    }
    await this.audit.log(user.id, 'update', 'employee', id, { changes: Object.keys(data) }).catch(() => {});
    return updated;
  }

  // ── ย้าย System Role ชุดเดิม → ชุดใหม่ ─────────────────────────────────
  /** ค่าเดิม → ค่าใหม่ (ค่าที่ไม่อยู่ในนี้ = ไม่ต้องย้าย) */
  private static readonly ROLE_MAP: Record<string, string> = {
    closer: 'staff', sales: 'staff', hr: 'staff', marketing: 'staff',
  };

  static readonly SYSTEM_ROLES = [
    { value: 'super_admin', label: 'Super Admin', desc: 'Everything, including system settings' },
    { value: 'admin', label: 'Admin', desc: 'Run the organisation' },
    { value: 'manager', label: 'Manager', desc: 'See all work and approve it' },
    { value: 'staff', label: 'Staff', desc: 'Own work only' },
    { value: 'read_only', label: 'Read Only', desc: 'Can look, cannot change anything' },
    { value: 'agency_user', label: 'Agency User', desc: 'Outside the company (agency side)' },
  ];

  /**
   * ดูก่อนย้าย — ใครจะเปลี่ยนเป็นอะไร และใครยังย้ายไม่ได้เพราะอะไร
   * ไม่แก้ข้อมูลใด ๆ
   */
  async roleMigrationPreview() {
    const users = await this.prisma.user.findMany({
      select: {
        id: true, email: true, name: true, role: true, isActive: true,
        employee: {
          select: {
            id: true, position: true,
            department: { select: { code: true, name: true } },
            jobPosition: { select: { code: true, name: true } },
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    const rows = users.map((u) => {
      const to = PeopleService.ROLE_MAP[u.role];
      const emp = u.employee;
      const blockers: string[] = [];
      if (to) {
        // closer เดิมได้สิทธิ์เห็นทีมจาก role — ย้ายแล้วต้องได้จากตำแหน่งแทน
        if (u.role === 'closer' && emp?.position !== 'closer') {
          blockers.push('Set their Position to Closer first, or they lose team visibility');
        }
        // hr/marketing เดิมได้สิทธิ์จาก role — ย้ายแล้วต้องได้จากแผนกแทน
        if (u.role === 'hr' && emp?.department?.code !== 'HR') {
          blockers.push('Set their Department to HR first, or they lose HR pages');
        }
        if (u.role === 'marketing' && emp?.department?.code !== 'MARKETING') {
          blockers.push('Set their Department to Marketing first, or they lose Marketing pages');
        }
        if (!emp) blockers.push('No staff profile linked — cannot carry department/position rights');
      }
      return {
        userId: u.id, name: u.name, email: u.email, isActive: u.isActive,
        from: u.role, to: to ?? null,
        department: emp?.department?.name ?? null,
        position: emp?.jobPosition?.name ?? null,
        legacyPosition: emp?.position ?? null,
        ready: !!to && blockers.length === 0,
        blockers,
      };
    });

    return {
      total: rows.length,
      toMigrate: rows.filter((r) => r.to).length,
      ready: rows.filter((r) => r.ready).length,
      blocked: rows.filter((r) => r.to && !r.ready).length,
      unchanged: rows.filter((r) => !r.to).length,
      rows,
      note: 'Nothing has been changed. Only rows marked ready are moved when you apply.',
    };
  }

  /** ย้ายจริง — เฉพาะแถวที่พร้อม เว้นแต่สั่ง force */
  async applyRoleMigration(user: RequestUser, opts: { force?: boolean; userIds?: string[] } = {}) {
    const preview = await this.roleMigrationPreview();
    let targets = preview.rows.filter((r) => r.to && (opts.force || r.ready));
    if (opts.userIds?.length) targets = targets.filter((r) => opts.userIds!.includes(r.userId));

    const moved: { name: string; from: string; to: string }[] = [];
    for (const r of targets) {
      await this.prisma.user.update({
        where: { id: r.userId },
        data: { role: r.to as never, activeRole: r.to as never },
      }).catch(() => null);
      moved.push({ name: r.name, from: r.from, to: r.to as string });
    }
    await this.audit.log(user.id, 'update', 'role_migration', 'bulk', {
      moved, force: !!opts.force,
    }).catch(() => {});
    return { movedCount: moved.length, moved, skipped: preview.blocked };
  }

  /** สรุป System Role + จำนวนผู้ใช้ต่อ role */
  async roleSummary() {
    const counts = await this.prisma.user.groupBy({ by: ['role'], _count: { _all: true } });
    const byRole = Object.fromEntries(counts.map((c) => [c.role, c._count._all]));
    const legacy = Object.entries(byRole)
      .filter(([r]) => !PeopleService.SYSTEM_ROLES.some((s) => s.value === r))
      .map(([role, count]) => ({ role, count }));
    return {
      roles: PeopleService.SYSTEM_ROLES.map((r) => ({ ...r, count: byRole[r.value] ?? 0 })),
      legacy,
    };
  }

  /** รายชื่อพนักงานพร้อมข้อมูลโครงสร้างใหม่ */
  async listEmployees() {
    const rows = await this.prisma.employee.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      include: {
        user: { select: { id: true, email: true, role: true, isActive: true, photoUrl: true } },
        department: { select: { id: true, name: true } },
        jobPosition: { select: { id: true, name: true } },
        workZone: { select: { id: true, name: true } },
        team: { select: { id: true, name: true } },
        reportsTo: { select: { id: true, name: true } },
      },
    });
    return rows.map((e) => ({
      id: e.id, code: e.code, name: e.name, nickname: e.nickname, phone: e.phone,
      // รูปเก็บอยู่ที่ User เป็นหลัก — Employee.photoUrl เพิ่งเพิ่มและยังว่าง
      photoUrl: e.photoUrl || e.user?.photoUrl || null, isActive: e.isActive,
      email: e.user?.email ?? null, systemRole: e.user?.role ?? null,
      department: e.department?.name ?? null, departmentId: e.departmentId,
      position: e.jobPosition?.name ?? null, positionId: e.positionId,
      zone: e.workZone?.name ?? e.zone ?? null, zoneId: e.zoneId,
      team: e.team?.name ?? null, teamId: e.teamId,
      reportsTo: e.reportsTo?.name ?? null, reportsToId: e.reportsToId,
      permissions: e.permissions ?? {},
      legacyPosition: e.position, // ตำแหน่งเดิมที่ RBAC ยังใช้อยู่
    }));
  }
}
