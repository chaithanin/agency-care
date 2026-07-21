import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { CustomerLeadService, Segment } from './customer-lead.service';
import { PrismaService } from '../prisma/prisma.service';

interface ReqUser { user: { id: string; role?: string; activeRole?: string } }

@Controller('customer-leads')
@UseGuards(JwtAuthGuard)
export class CustomerLeadController {
  constructor(private readonly svc: CustomerLeadService, private prisma: PrismaService) {}

  @Get()
  async list(@Req() req: ReqUser, @Query() q: any) {
    // RBAC enforcement (server-side, ignores client-supplied scope for non-managers):
    //   manager/super_admin → เห็นทั้งหมด (honor requested scope me/team/company)
    //   closer              → เห็นเฉพาะทีมตัวเอง
    //   sales/other         → เห็นเฉพาะของตัวเอง (ownerIds)
    const role = req.user.role ?? req.user.activeRole ?? 'sales';
    const isManager = role === 'manager' || role === 'super_admin' || role === 'admin';
    let scope: string | undefined = q.scope;
    let employeeId: string | undefined; let teamId: string | undefined;

    if (isManager) {
      // resolve emp only when the manager explicitly narrows to me/team
      if (q.scope === 'me' || q.scope === 'team') {
        const emp = await this.prisma.employee.findFirst({ where: { userId: req.user.id }, select: { id: true, teamId: true } });
        employeeId = emp?.id; teamId = emp?.teamId ?? undefined;
      }
    } else {
      const emp = await this.prisma.employee.findFirst({ where: { userId: req.user.id }, select: { id: true, teamId: true } });
      if (role === 'closer' && emp?.teamId) {
        scope = 'team'; teamId = emp.teamId;
      } else {
        // sales, หรือ closer ที่ไม่มีทีม → own only; '__none__' กันกรณีไม่มี employee (เห็นว่าง ปลอดภัยกว่าเห็นทั้งหมด)
        scope = 'me'; employeeId = emp?.id ?? '__none__';
      }
    }

    // non-managers ห้ามใช้ client owner filter (จะ overwrite ownerIds ของ me-scope = bypass)
    const passed = { ...q };
    if (!isManager) delete passed.owner;

    return this.svc.list({ ...passed, scope, employeeId, teamId, segment: q.segment as Segment });
  }

  // distinct filter option values (Type/Source/Group/Classification/Owner/Tags)
  @Get('all-contacts')
  allContacts(@Query('search') search?: string, @Query('owner') owner?: string) {
    return this.svc.allContacts({ search, owner });
  }

  @Get('filter-options')
  async filterOptions() {
    const rows = await this.prisma.customerLead.findMany({
      select: { companyType: true, source: true, group: true, languageTag: true, tags: true, interestedIn: true },
      take: 5000,
    });
    const uniq = (arr: (string | null | undefined)[]) => [...new Set(arr.filter(Boolean) as string[])].sort();
    return {
      types: uniq(rows.map((r) => r.companyType)),
      sources: uniq(rows.map((r) => r.source)),
      groups: uniq(rows.map((r) => r.group)),
      classifications: uniq(rows.map((r) => r.languageTag)), // Classification = language
      tags: uniq(rows.flatMap((r) => r.tags)),
      interestedIn: uniq(rows.map((r) => r.interestedIn)),
    };
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Post()
  create(@Req() req: ReqUser, @Body() dto: any) {
    return this.svc.create(dto, req.user.id);
  }

  // เช็คว่าลูกค้าซ้ำกับ agency อื่น / walk-in ของเราไหม (เกณฑ์: ชื่อ+นามสกุล+เบอร์ 4 ตัวท้าย, สิทธิ์ 6 เดือน)
  @Post('check-duplicate')
  checkDuplicate(@Body() body: { firstName?: string; lastName?: string; phone?: string; mobile?: string; excludeId?: string }) {
    return this.svc.checkDuplicate(body ?? {});
  }

  // ขออนุมัติผู้จัดการเพื่อลงทะเบียนลูกค้าที่ชนสิทธิ์
  @Post('duplicate-override')
  requestOverride(@Req() req: ReqUser, @Body() body: any) {
    return this.svc.requestOverride(req.user.id, body ?? {});
  }

  @Get('duplicate-override/list')
  listOverrides(@Req() req: ReqUser, @Query('status') status?: string, @Query('scope') scope?: string) {
    const isManager = ['manager', 'super_admin', 'admin', 'closer'].includes(req.user.activeRole ?? req.user.role ?? '');
    return this.svc.listOverrides({ status, requestedById: !isManager || scope === 'mine' ? req.user.id : undefined });
  }

  @Patch('duplicate-override/:id')
  decideOverride(@Req() req: ReqUser, @Param('id') id: string, @Body() body: { approve: boolean; note?: string }) {
    const isManager = ['manager', 'super_admin', 'admin', 'closer'].includes(req.user.activeRole ?? req.user.role ?? '');
    if (!isManager) throw new ForbiddenException('Only managers can approve');
    return this.svc.decideOverride(req.user.id, id, !!body?.approve, body?.note);
  }

  @Patch(':id')
  update(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: any) {
    return this.svc.update(id, dto, req.user.id);
  }

  @Post(':id/log-contact')
  logContact(@Param('id') id: string, @Body() body: { nextFollowUpAt?: string }) {
    return this.svc.logContact(id, body.nextFollowUpAt);
  }

  // ── per-customer sub-records ──
  @Get(':id/records')
  records(@Param('id') id: string, @Query('kind') kind?: string) {
    return this.svc.listRecords(id, kind);
  }

  @Get(':id/record-counts')
  recordCounts(@Param('id') id: string) {
    return this.svc.recordCounts(id);
  }

  @Post(':id/records')
  createRecord(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: { kind: string; data?: any; status?: string; dueDate?: string }) {
    return this.svc.createRecord(id, req.user.id, dto);
  }

  @Patch('records/:recordId')
  updateRecord(@Param('recordId') recordId: string, @Body() dto: any) {
    return this.svc.updateRecord(recordId, dto);
  }

  @Delete('records/:recordId')
  deleteRecord(@Param('recordId') recordId: string) {
    return this.svc.deleteRecord(recordId);
  }

  @Delete(':id')
  remove(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.delete(id, req.user.id);
  }

  @Post('import-venio')
  importVenio() {
    return this.svc.importFromVenio();
  }

  @Post('import-master')
  importMaster(@Body() body: { rows: any[] }) {
    return this.svc.importMaster(body.rows ?? []);
  }
}
