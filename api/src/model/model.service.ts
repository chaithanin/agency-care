import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import { ModelStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { assertVisitAccess } from '../common/visit-ownership';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditSnapshot, recordAudit } from '../audit/audit-changes';

/** History (owner, 2026-12-01): the audit entity a display model writes; the page is /models. */
export const DISPLAY_MODEL_ENTITY = 'display_model';

export class CreateModelDto {
  @IsString()
  code!: string;

  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  category?: string;
}

export class MoveModelDto {
  @IsString()
  modelId!: string;

  // ปลายทาง (deploy) — ไม่ต้องใส่ตอน return
  @IsOptional()
  @IsString()
  agencyId?: string;

  @IsOptional()
  @IsString()
  visitPlanId?: string;

  @IsOptional()
  @IsString()
  note?: string;
}

export class UpdateModelStatusDto {
  @IsEnum(ModelStatus)
  status!: ModelStatus;
}

export class UpdateModelDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  category?: string;
}

@Injectable()
export class ModelService {
  constructor(private prisma: PrismaService, @Optional() private readonly audit?: AuditService) {}

  list() {
    return this.prisma.model.findMany({
      orderBy: { code: 'asc' },
      include: { currentAgency: { select: { code: true, name: true } } },
    });
  }

  async create(dto: CreateModelDto, userId?: string) {
    const dup = await this.prisma.model.findUnique({ where: { code: dto.code } });
    if (dup) throw new BadRequestException(`Code ${dto.code} is already in use`);
    const created = await this.prisma.model.create({ data: dto });
    recordAudit(this.audit, userId, 'create', DISPLAY_MODEL_ENTITY, created.id, { after: auditSnapshot(created, ['code', 'name', 'category']) });
    return created;
  }

  // ส่งอุปกรณ์ไปติดตั้งที่ร้าน
  async deploy(user: RequestUser, dto: MoveModelDto) {
    if (!dto.agencyId) throw new BadRequestException('A destination store is required');
    if (dto.visitPlanId) await assertVisitAccess(this.prisma, user, dto.visitPlanId);
    const model = await this.prisma.model.findUnique({ where: { id: dto.modelId } });
    if (!model) throw new NotFoundException('Device not found');

    await this.prisma.modelTransaction.create({
      data: {
        modelId: dto.modelId,
        agencyId: dto.agencyId,
        visitPlanId: dto.visitPlanId,
        action: 'deploy',
        note: dto.note,
      },
    });
    const updated = await this.prisma.model.update({
      where: { id: dto.modelId },
      data: { currentAgencyId: dto.agencyId, status: 'deployed' },
      include: { currentAgency: { select: { code: true, name: true } } },
    });
    recordAudit(this.audit, user?.id, 'update', DISPLAY_MODEL_ENTITY, dto.modelId, {
      ...auditChanges(model, { currentAgencyId: dto.agencyId, status: 'deployed' }, ['currentAgencyId', 'status'], { name: model.name, code: model.code }),
      note: updated?.currentAgency?.name ? `deployed to ${updated.currentAgency.name}` : 'deployed',
    });
    return updated;
  }

  // รับอุปกรณ์กลับคลัง
  async returnToStock(user: RequestUser, dto: MoveModelDto) {
    if (dto.visitPlanId) await assertVisitAccess(this.prisma, user, dto.visitPlanId);
    const model = await this.prisma.model.findUnique({ where: { id: dto.modelId } });
    if (!model) throw new NotFoundException('Device not found');

    await this.prisma.modelTransaction.create({
      data: {
        modelId: dto.modelId,
        agencyId: model.currentAgencyId,
        visitPlanId: dto.visitPlanId,
        action: 'return',
        note: dto.note,
      },
    });
    const updated = await this.prisma.model.update({
      where: { id: dto.modelId },
      data: { currentAgencyId: null, status: 'in_stock' },
    });
    recordAudit(this.audit, user?.id, 'update', DISPLAY_MODEL_ENTITY, dto.modelId, {
      ...auditChanges(model, { currentAgencyId: null, status: 'in_stock' }, ['currentAgencyId', 'status'], { name: model.name, code: model.code }),
      note: 'returned to stock',
    });
    return updated;
  }

  async update(id: string, dto: UpdateModelDto, userId?: string) {
    const model = await this.prisma.model.findUnique({ where: { id } });
    if (!model) throw new NotFoundException('Device not found');
    const updated = await this.prisma.model.update({ where: { id }, data: dto });
    const meta = auditChanges(model, { ...dto }, ['name', 'category'], { name: model.name, code: model.code });
    if (meta.changes.length) recordAudit(this.audit, userId, 'update', DISPLAY_MODEL_ENTITY, id, meta);
    return updated;
  }

  async setStatus(id: string, dto: UpdateModelStatusDto, userId?: string) {
    const model = await this.prisma.model.findUnique({ where: { id } });
    if (!model) throw new NotFoundException('Device not found');
    const updated = await this.prisma.model.update({ where: { id }, data: { status: dto.status } });
    const meta = auditChanges(model, { status: dto.status }, ['status'], { name: model.name, code: model.code });
    if (meta.changes.length) recordAudit(this.audit, userId, 'update', DISPLAY_MODEL_ENTITY, id, meta);
    return updated;
  }
}
