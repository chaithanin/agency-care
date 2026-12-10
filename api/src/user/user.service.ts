import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountChange, assertMayChangeAccount } from '../common/role-assignment';
import * as argon2 from 'argon2';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { LineService } from '../notification/line.service';
import { CreateUserDto, ResetPasswordDto, UpdateUserDto } from './dto/user.dto';
import { WorkVisibilityService, workVisibility } from '../common/work-visibility';
import { PROBLEM_TEXT, PhotoProblem, PhotoState, isLinePhoto, photoAlive, photoProblem, photoState } from './line-photo.rules';

/**
 * `role` narrows `GET /users/options` — the exact counterpart of `positionWhere` for
 * `GET /employees/options`, and deliberately written the same way.
 *
 * It adds a FILTER, not a field. `role` is never returned, so this endpoint still shows an
 * external agency login exactly what it showed before: id and name of active accounts. That
 * matters because pickers which used to fetch the admin-only full list and filter on `u.role`
 * client-side cannot be moved onto `options` unless the filtering moves to the server — and
 * returning `role` to every authenticated caller is the one thing the `/employees/options`
 * decision (owner's choice, 2026-10-07) ruled out.
 *
 * Asked for roles, none of which exist -> nobody, not everybody. Dropping an unrecognised filter
 * is how the ignored `position` parameter once turned a Closer dropdown into the whole staff list.
 * The value also cannot be passed through: `role` is an enum column and Prisma rejects an
 * out-of-enum value at RUNTIME, so a typo in a query string would become a 500.
 */
export function roleWhere(role?: string): Prisma.UserWhereInput {
  const asked = String(role ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!asked.length) return {};
  const known = Object.values(UserRole) as string[];
  const values = asked.filter((v) => known.includes(v)) as UserRole[];
  if (!values.length) return { id: { in: [] } };
  return { role: { in: values } };
}

@Injectable()
export class UserService {
  constructor(
    private prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly line: LineService,
    private readonly visibility: WorkVisibilityService,
  ) {}

  // Backfill รูปโปรไฟล์จาก LINE ให้ทุกคนที่มี lineUserId (เป็นเพื่อนกับ bot)
  // ไม่ทับรูปที่ผู้ใช้อัปโหลดเอง (อัปเดตเฉพาะเมื่อยังไม่มีรูป หรือรูปเดิมมาจาก LINE)
  async syncLinePhotos(actorId?: string) {
    if (!this.line.enabled) {
      throw new BadRequestException('LINE channel access token is not configured');
    }
    const emps = await this.prisma.employee.findMany({
      where: { lineUserId: { not: null }, userId: { not: null } },
      select: { lineUserId: true, userId: true, user: { select: { id: true, photoUrl: true } } },
    });
    let updated = 0, skipped = 0, noProfile = 0;
    const details: { name?: string; result: string }[] = [];
    for (const e of emps) {
      const user = e.user;
      if (!user) { skipped++; continue; }
      const profile = await this.line.getProfile(e.lineUserId!);
      if (!profile?.pictureUrl) { noProfile++; details.push({ name: profile?.displayName, result: 'no-picture' }); continue; }
      const cur = user.photoUrl ?? '';
      // ไม่ทับรูปที่อัปโหลดเอง (GCS) — อัปเดตเฉพาะรูปว่าง/รูปจาก LINE เดิม
      if (cur && !cur.includes('line-scdn') && !cur.includes('line.me')) {
        skipped++; details.push({ name: profile.displayName, result: 'has-custom-photo' }); continue;
      }
      if (cur === profile.pictureUrl) { skipped++; continue; }
      await this.prisma.user.update({ where: { id: user.id }, data: { photoUrl: profile.pictureUrl } });
      updated++; details.push({ name: profile.displayName, result: 'updated' });
    }
    void this.audit.log(actorId ?? 'system', 'update', 'user', undefined, {
      action: 'sync-line-photos', total: emps.length, updated, skipped, noProfile,
    });
    return { total: emps.length, updated, skipped, noProfile, details };
  }

  /**
   * Active people whose profile picture does not show, each with what fixes it (owner, 2026-11-26).
   * Read only: nothing is updated. Uploaded photos are not checked; LINE pictures are fetched once
   * each to see whether LINE still serves them, and LINE is asked for a current profile only for
   * the ones that do not show.
   */
  async linePhotoProblems() {
    const users = await this.prisma.user.findMany({
      where: { isActive: true },
      select: { id: true, name: true, email: true, photoUrl: true, employee: { select: { lineUserId: true } } },
      orderBy: { name: 'asc' },
    });
    const states = new Map<string, PhotoState>();
    const lineUsers = users.filter((u) => isLinePhoto(u.photoUrl));
    for (let i = 0; i < lineUsers.length; i += 8) {
      await Promise.all(lineUsers.slice(i, i + 8).map(async (u) => {
        states.set(u.id, photoState(u.photoUrl, await photoAlive(u.photoUrl!)));
      }));
    }
    const problems: { userId: string; name: string; email: string; photo: PhotoState; problem: PhotoProblem; fix: string }[] = [];
    for (const u of users) {
      const state = states.get(u.id) ?? photoState(u.photoUrl, null);
      const linked = !!u.employee?.lineUserId;
      if (photoProblem(state, linked, true) === null) continue;
      const shares = linked && this.line.enabled ? !!(await this.line.getProfile(u.employee!.lineUserId!))?.pictureUrl : null;
      const problem = photoProblem(state, linked, shares);
      if (problem) problems.push({ userId: u.id, name: u.name, email: u.email, photo: state, problem, fix: PROBLEM_TEXT[problem] });
    }
    return {
      checked: users.length,
      lineChecked: lineUsers.length,
      lineEnabled: this.line.enabled,
      problems,
    };
  }

  /**
   * Names only, for a picker (2026-10-08). Active accounts, id and name, nothing else — no email,
   * no role, no status — because the pages that ask only label a dropdown with it. The endpoint
   * above it is open to any authenticated user, so this `select` IS the access control.
   */
  /**
   * `viewableBy` narrows the list to the people that user may actually open — their own team for a
   * closer, everyone for a manager, themselves for anybody else. See common/work-visibility.ts.
   *
   * Without it the picker offers names the server will refuse, which is the worst of the three
   * outcomes: the person tries, gets nothing useful back, and has no way to tell a permission
   * boundary from a bug. `null` from `teamScope` (a closer with no team) deliberately yields just
   * themselves rather than everyone.
   */
  async options(role?: string, viewableBy?: { id: string; role?: string | null; activeRole?: string | null }) {
    let ids: string[] | undefined;
    if (viewableBy) {
      // levelFor, not workVisibility: a closer by POSITION with login role `sales` is still a team
      // lead here, the same way agency-matrix has always treated them.
      const level = await this.visibility.levelFor(viewableBy);
      if (level === 'team') ids = (await this.visibility.teamScope(viewableBy.id)) ?? [viewableBy.id];
      else if (level === 'self') ids = [viewableBy.id];
    }
    return this.prisma.user.findMany({
      where: { isActive: true, ...roleWhere(role), ...(ids ? { id: { in: ids } } : {}) },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
  }

  list(activeOnly = false) {
    return this.prisma.user.findMany({
      where: activeOnly ? { isActive: true } : undefined, // pickers pass active=true; admin page sees all
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        email: true,
        name: true,
        photoUrl: true,
        role: true,
        // What the account is CURRENTLY being read as. Parts of the system consult this before
        // the permanent role, so an account can be an admin that behaves like a salesperson —
        // and until now there was no screen anywhere that showed it.
        activeRole: true,
        additionalRoles: true,
        isActive: true,
        createdAt: true,
        employee: { select: { id: true, code: true, name: true } },
      },
    });
  }

  /**
   * The actor may change this account and give these roles (common/role-assignment.ts). A call with
   * no actor is the system itself (seed, migration) and is not checked; every route passes one.
   */
  private async assertActorMay(actorId: string | undefined, change: Omit<AccountChange, 'actorId' | 'actorRole'>) {
    if (!actorId) return;
    const actor = await this.prisma.user.findUnique({ where: { id: actorId }, select: { role: true } });
    assertMayChangeAccount({ ...change, actorId, actorRole: actor?.role ?? null });
  }

  private async getOrThrow(id: string) {
    const u = await this.prisma.user.findUnique({ where: { id } });
    if (!u) throw new NotFoundException('User not found');
    return u;
  }

  async create(dto: CreateUserDto, actorId?: string) {
    // Convert username to email if no @ symbol
    const email = dto.email.includes('@') ? dto.email : `${dto.email}@agencycare.local`;

    const dup = await this.prisma.user.findUnique({ where: { email } });
    if (dup) throw new BadRequestException(`User ${dto.email} is already in use`);
    const passwordHash = await argon2.hash(dto.password);
    const role = dto.role ?? 'sales';
    await this.assertActorMay(actorId, { newRole: role });
    const u = await this.prisma.user.create({
      data: { email, name: dto.name, role, activeRole: role, passwordHash, photoUrl: dto.photoUrl },
    });
    await this.audit.log(actorId, 'create', 'user', u.id, {
      after: { email: u.email, name: u.name, role: u.role },
    });
    return { id: u.id, email: u.email, name: u.name, role: u.role, isActive: u.isActive };
  }

  /** A login email: no '@' gets the local domain; not another account's. Also used by the one staff page. */
  async checkEmail(id: string, raw: string): Promise<string> {
    const email = raw.includes('@') ? raw.trim() : `${raw.trim()}@agencycare.local`;
    const dup = await this.prisma.user.findFirst({ where: { email, NOT: { id } } });
    if (dup) throw new BadRequestException(`Email ${email} is already in use`);
    return email;
  }

  /** The account, if the actor may make this change to it; throws if not. Also used by the one staff page. */
  async checkMayUpdate(id: string, dto: Pick<UpdateUserDto, 'role' | 'additionalRoles'>, actorId?: string) {
    const before = await this.getOrThrow(id);
    await this.assertActorMay(actorId, {
      targetId: id, targetRole: before.role, targetAdditionalRoles: before.additionalRoles,
      newRole: dto.role, newAdditionalRoles: dto.additionalRoles,
    });
    return before;
  }

  async update(id: string, dto: UpdateUserDto, actorId?: string) {
    const before = await this.checkMayUpdate(id, dto, actorId);

    // แก้ email — normalize (ไม่มี @ → เติม domain) + กันซ้ำกับ user คนอื่น
    const email = dto.email !== undefined && dto.email.trim() !== '' ? await this.checkEmail(id, dto.email) : undefined;

    const u = await this.prisma.user.update({
      where: { id },
      data: {
        name: dto.name,
        ...(email ? { email } : {}),
        ...(dto.photoUrl !== undefined ? { photoUrl: dto.photoUrl } : {}),
        role: dto.role,
        additionalRoles: dto.additionalRoles,
        isActive: dto.isActive,
        // sync activeRole when primary role changes
        ...(dto.role !== undefined ? { activeRole: dto.role } : {}),
      },
    });

    // sync name + active status to the linked employee so the two records stay consistent — a
    // deactivated user's employee also goes inactive and drops out of staff pickers (/employees).
    const empSync: Record<string, unknown> = {};
    if (dto.name !== undefined) empSync.name = dto.name;
    if (dto.isActive !== undefined) empSync.isActive = dto.isActive;
    if (Object.keys(empSync).length) {
      await this.prisma.employee.updateMany({ where: { userId: id }, data: empSync });
    }

    // fields ที่ถูกส่งมาแก้ (dto keys ที่ไม่ใช่ undefined)
    const changes = Object.keys(dto).filter((k) => (dto as Record<string, unknown>)[k] !== undefined);
    await this.audit.log(actorId, 'update', 'user', id, {
      changes,
      before: { email: before.email, name: before.name, role: before.role },
    });

    return { id: u.id, email: u.email, name: u.name, role: u.role, isActive: u.isActive };
  }

  async resetPassword(id: string, dto: ResetPasswordDto, actorId?: string) {
    const target = await this.getOrThrow(id);
    await this.assertActorMay(actorId, { targetId: id, targetRole: target.role, targetAdditionalRoles: target.additionalRoles });
    const passwordHash = await argon2.hash(dto.password);
    await this.prisma.user.update({ where: { id }, data: { passwordHash } });
    await this.audit.log(actorId, 'update', 'user', id, { changes: ['password'] });
    return { ok: true };
  }

  async delete(id: string, actorId?: string) {
    const before = await this.getOrThrow(id);
    await this.assertActorMay(actorId, { targetId: id, targetRole: before.role, targetAdditionalRoles: before.additionalRoles });
    await this.prisma.user.delete({ where: { id } });
    await this.audit.log(actorId, 'delete', 'user', id, {
      before: { email: before.email, name: before.name },
    });
    return { ok: true };
  }
}
