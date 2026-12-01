import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { IsBoolean, IsNumber, IsOptional, IsString, IsUrl, Min } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditSnapshot, recordAudit } from '../audit/audit-changes';

/** History (owner, 2026-12-01): the audit entity a product writes; the page is /products. */
export const PRODUCT_ENTITY = 'product';
const PRODUCT_FIELDS = ['code', 'name', 'price', 'isActive', 'projectType', 'unit', 'quota', 'marketingLink'];

export class CreateProductDto {
  @IsString()
  code!: string;

  @IsString()
  name!: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  price?: number;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  projectType?: string;

  @IsOptional()
  @IsString()
  unit?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  quota?: number;

  @IsOptional()
  @IsString()
  marketingLink?: string;
}

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  price?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  projectType?: string;

  @IsOptional()
  @IsString()
  unit?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  quota?: number;

  @IsOptional()
  @IsString()
  marketingLink?: string;
}

@Injectable()
export class ProductService {
  constructor(private prisma: PrismaService, @Optional() private readonly audit?: AuditService) {}

  list() {
    return this.prisma.product.findMany({ orderBy: { code: 'asc' } });
  }

  async create(dto: CreateProductDto, userId?: string) {
    const dup = await this.prisma.product.findUnique({ where: { code: dto.code } });
    if (dup) throw new BadRequestException(`Code ${dto.code} is already in use`);
    const created = await this.prisma.product.create({ data: dto });
    recordAudit(this.audit, userId, 'create', PRODUCT_ENTITY, created.id, { after: auditSnapshot(created, PRODUCT_FIELDS) });
    return created;
  }

  async update(id: string, dto: UpdateProductDto, userId?: string) {
    const p = await this.prisma.product.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Product not found');
    const updated = await this.prisma.product.update({ where: { id }, data: dto });
    const meta = auditChanges(p, { ...dto }, [...PRODUCT_FIELDS, 'description'], { name: p.name, code: p.code });
    if (meta.changes.length) recordAudit(this.audit, userId, 'update', PRODUCT_ENTITY, id, meta);
    return updated;
  }

  /** "Delete" retires the product (isActive false) - History records it as a delete. */
  async remove(id: string, userId?: string) {
    const p = await this.prisma.product.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Product not found');
    const updated = await this.prisma.product.update({ where: { id }, data: { isActive: false } });
    recordAudit(this.audit, userId, 'delete', PRODUCT_ENTITY, id, { before: auditSnapshot(p, ['code', 'name']), note: 'deactivated' });
    return updated;
  }
}
