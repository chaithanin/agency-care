import { Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards, Optional } from '@nestjs/common';
import { CurrentUser, JwtAuthGuard, Roles } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditSnapshot, recordAudit } from '../audit/audit-changes';

/** Audit entity strings for the Master Data page's four record types (History, owner 2026-12-01). */
export const REGION_ENTITY = 'region';
export const BRANCH_ENTITY = 'branch';
export const DEPARTMENT_ENTITY = 'department';
export const MASTER_ITEM_ENTITY = 'master_data_item';

type Who = { id?: string } | undefined;
type Kind = 'region' | 'branch' | 'department' | 'item';
const ENTITY: Record<Kind, string> = { region: REGION_ENTITY, branch: BRANCH_ENTITY, department: DEPARTMENT_ENTITY, item: MASTER_ITEM_ENTITY };
/** The short facts a History row names; `nameTh` is left out (the History is in English). */
const FIELDS: Record<Kind, string[]> = {
  region: ['code', 'name', 'isActive'],
  branch: ['code', 'name', 'regionId', 'isActive'],
  department: ['code', 'name', 'managerId', 'sortOrder', 'isActive'],
  item: ['category', 'code', 'nameEn', 'sortOrder', 'isActive'],
};
/** The record's name for the sentence: "Updated region North". */
const labelOf = (row: Record<string, unknown> | null | undefined) =>
  row ? { name: (row.name ?? row.nameEn ?? row.code) as unknown } : {};

// เขียน (POST/PATCH/DELETE) = admin/closer เท่านั้น; อ่าน (GET) เปิดทุก role — override ราย GET ด้านล่าง
@Controller('master-data')
@UseGuards(JwtAuthGuard)
@Roles('admin', 'closer')
export class MasterDataController {
  constructor(
    private readonly db: PrismaService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** One History row per write; never awaited, never able to fail the write. */
  private created(kind: Kind, user: Who, row: Record<string, unknown> & { id: string }) {
    recordAudit(this.audit, user?.id, 'create', ENTITY[kind], row.id, { after: { ...labelOf(row), ...auditSnapshot(row, FIELDS[kind]) } });
    return row;
  }
  private updated(kind: Kind, user: Who, before: Record<string, unknown> | null, row: Record<string, unknown> & { id: string }) {
    const meta = auditChanges(before, row, FIELDS[kind], labelOf(row));
    if (meta.changes.length) recordAudit(this.audit, user?.id, 'update', ENTITY[kind], row.id, meta);
    return row;
  }
  private deleted(kind: Kind, user: Who, row: Record<string, unknown> & { id: string }) {
    recordAudit(this.audit, user?.id, 'delete', ENTITY[kind], row.id, { before: { ...labelOf(row), ...auditSnapshot(row, FIELDS[kind]) } });
    return row;
  }

  // ── Regions ─────────────────────────────────────────────────────
  @Roles('admin', 'closer', 'sales')
  @Get('regions')
  regions() {
    return this.db.region.findMany({ orderBy: { code: 'asc' }, include: { branches: true } });
  }
  @Post('regions')
  async createRegion(@Body() b: { code: string; name: string }, @CurrentUser() user?: Who) {
    return this.created('region', user, await this.db.region.create({ data: b }));
  }
  @Patch('regions/:id')
  async updateRegion(@Param('id') id: string, @Body() b: Record<string, unknown>, @CurrentUser() user?: Who) {
    const before = await this.db.region.findUnique({ where: { id } });
    return this.updated('region', user, before, await this.db.region.update({ where: { id }, data: b }));
  }
  @Delete('regions/:id')
  async deleteRegion(@Param('id') id: string, @CurrentUser() user?: Who) {
    return this.deleted('region', user, await this.db.region.delete({ where: { id } }));
  }

  // ── Branches ─────────────────────────────────────────────────────
  @Roles('admin', 'closer', 'sales')
  @Get('branches')
  branches(@Query('regionId') regionId?: string) {
    return this.db.branch.findMany({
      where: regionId ? { regionId } : {},
      orderBy: { code: 'asc' },
      include: { region: true },
    });
  }
  @Post('branches')
  async createBranch(@Body() b: { code: string; name: string; regionId?: string }, @CurrentUser() user?: Who) {
    return this.created('branch', user, await this.db.branch.create({ data: b }));
  }
  @Patch('branches/:id')
  async updateBranch(@Param('id') id: string, @Body() b: Record<string, unknown>, @CurrentUser() user?: Who) {
    const before = await this.db.branch.findUnique({ where: { id } });
    return this.updated('branch', user, before, await this.db.branch.update({ where: { id }, data: b }));
  }
  @Delete('branches/:id')
  async deleteBranch(@Param('id') id: string, @CurrentUser() user?: Who) {
    return this.deleted('branch', user, await this.db.branch.delete({ where: { id } }));
  }

  // ── Departments ──────────────────────────────────────────────────
  @Roles('admin', 'closer', 'sales')
  @Get('departments')
  departments() {
    return this.db.department.findMany({ orderBy: { code: 'asc' } });
  }
  @Post('departments')
  async createDept(@Body() b: { code: string; name: string; managerId?: string }, @CurrentUser() user?: Who) {
    return this.created('department', user, await this.db.department.create({ data: b }));
  }
  @Patch('departments/:id')
  async updateDept(@Param('id') id: string, @Body() b: Record<string, unknown>, @CurrentUser() user?: Who) {
    const before = await this.db.department.findUnique({ where: { id } });
    return this.updated('department', user, before, await this.db.department.update({ where: { id }, data: b }));
  }
  @Delete('departments/:id')
  async deleteDept(@Param('id') id: string, @CurrentUser() user?: Who) {
    return this.deleted('department', user, await this.db.department.delete({ where: { id } }));
  }

  // ── Generic MasterData (visit_type, task_type, etc.) ─────────────
  @Roles('admin', 'closer', 'sales')
  @Get('items')
  items(@Query('category') category?: string) {
    return this.db.masterData.findMany({
      where: category ? { category } : {},
      orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }],
    });
  }
  @Roles('admin', 'closer', 'sales')
  @Get('items/:category')
  itemsByCategory(@Param('category') category: string) {
    return this.db.masterData.findMany({
      where: { category, isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
  }
  @Post('items')
  async createItem(@Body() b: { category: string; code: string; nameEn: string; nameTh: string; sortOrder?: number }, @CurrentUser() user?: Who) {
    return this.created('item', user, await this.db.masterData.create({ data: b }));
  }
  @Patch('items/:id')
  async updateItem(@Param('id') id: string, @Body() b: Record<string, unknown>, @CurrentUser() user?: Who) {
    const before = await this.db.masterData.findUnique({ where: { id } });
    return this.updated('item', user, before, await this.db.masterData.update({ where: { id }, data: b }));
  }
  @Delete('items/:id')
  async deleteItem(@Param('id') id: string, @CurrentUser() user?: Who) {
    return this.deleted('item', user, await this.db.masterData.delete({ where: { id } }));
  }

}
