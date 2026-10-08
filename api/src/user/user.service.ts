import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { LineService } from '../notification/line.service';
import { CreateUserDto, ResetPasswordDto, UpdateUserDto } from './dto/user.dto';

@Injectable()
export class UserService {
  constructor(
    private prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly line: LineService,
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
   * Names only, for a picker (2026-10-08). Active accounts, id and name, nothing else — no email,
   * no role, no status — because the pages that ask only label a dropdown with it. The endpoint
   * above it is open to any authenticated user, so this `select` IS the access control.
   */
  options() {
    return this.prisma.user.findMany({
      where: { isActive: true },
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
        additionalRoles: true,
        isActive: true,
        createdAt: true,
        employee: { select: { id: true, code: true, name: true } },
      },
    });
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
    const u = await this.prisma.user.create({
      data: { email, name: dto.name, role, activeRole: role, passwordHash, photoUrl: dto.photoUrl },
    });
    await this.audit.log(actorId, 'create', 'user', u.id, {
      after: { email: u.email, name: u.name, role: u.role },
    });
    return { id: u.id, email: u.email, name: u.name, role: u.role, isActive: u.isActive };
  }

  async update(id: string, dto: UpdateUserDto, actorId?: string) {
    const before = await this.getOrThrow(id);

    // แก้ email — normalize (ไม่มี @ → เติม domain) + กันซ้ำกับ user คนอื่น
    let email: string | undefined;
    if (dto.email !== undefined && dto.email.trim() !== '') {
      email = dto.email.includes('@') ? dto.email.trim() : `${dto.email.trim()}@agencycare.local`;
      const dup = await this.prisma.user.findFirst({ where: { email, NOT: { id } } });
      if (dup) throw new BadRequestException(`Email ${email} is already in use`);
    }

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
    await this.getOrThrow(id);
    const passwordHash = await argon2.hash(dto.password);
    await this.prisma.user.update({ where: { id }, data: { passwordHash } });
    await this.audit.log(actorId, 'update', 'user', id, { changes: ['password'] });
    return { ok: true };
  }

  async delete(id: string, actorId?: string) {
    const before = await this.getOrThrow(id);
    await this.prisma.user.delete({ where: { id } });
    await this.audit.log(actorId, 'delete', 'user', id, {
      before: { email: before.email, name: before.name },
    });
    return { ok: true };
  }
}
