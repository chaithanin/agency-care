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
    // Visibility (บังคับฝั่ง server):
    //   manager/super_admin/admin → เห็นทั้งหมด (เลือก scope me/team/company ได้)
    //   คนอื่น (sales/staff/closer) → เห็นเฉพาะ lead ที่ถูก assign ให้ตัวเอง (ownerIds)
    const role = req.user.role ?? req.user.activeRole ?? 'sales';
    const isManager = role === 'manager' || role === 'super_admin' || role === 'admin';
    let scope: string | undefined = q.scope;
    let employeeId: string | undefined; let teamId: string | undefined;

    if (isManager) {
      if (q.scope === 'me' || q.scope === 'team') {
        const emp = await this.prisma.employee.findFirst({ where: { userId: req.user.id }, select: { id: true, teamId: true } });
        employeeId = emp?.id; teamId = emp?.teamId ?? undefined;
      }
    } else {
      // เห็นเฉพาะที่ assign ให้ตัวเอง — '__none__' กันกรณีไม่มี employee (เห็นว่าง ปลอดภัยกว่าเห็นทั้งหมด)
      const emp = await this.prisma.employee.findFirst({ where: { userId: req.user.id }, select: { id: true } });
      scope = 'me'; employeeId = emp?.id ?? '__none__';
    }

    // non-manager ห้ามใช้ owner filter override (จะ bypass me-scope)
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
  get(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.get(id, req.user);
  }

  @Post()
  create(@Req() req: ReqUser, @Body() dto: any) {
    return this.svc.create(dto, req.user.id);
  }

  // เช็คว่าลูกค้าซ้ำกับ agency อื่น / walk-in ของเราไหม (เกณฑ์: ชื่อ+นามสกุล+เบอร์ 4 ตัวท้าย, สิทธิ์ 6 เดือน)
  @Post('check-duplicate')
  checkDuplicate(@Body() body: { firstName?: string; lastName?: string; phone?: string; mobile?: string; nationalId?: string; excludeId?: string }) {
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
    return this.svc.update(id, dto, req.user);
  }

  @Post(':id/log-contact')
  logContact(@Req() req: ReqUser, @Param('id') id: string, @Body() body: { nextFollowUpAt?: string }) {
    return this.svc.logContact(id, body.nextFollowUpAt, req.user);
  }

  // ── per-customer sub-records ──
  @Get(':id/records')
  records(@Req() req: ReqUser, @Param('id') id: string, @Query('kind') kind?: string) {
    return this.svc.listRecords(id, kind, req.user);
  }

  @Get(':id/record-counts')
  recordCounts(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.recordCounts(id, req.user);
  }

  @Post(':id/records')
  createRecord(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: { kind: string; data?: any; status?: string; dueDate?: string }) {
    return this.svc.createRecord(id, req.user.id, dto, req.user);
  }

  @Patch('records/:recordId')
  updateRecord(@Req() req: ReqUser, @Param('recordId') recordId: string, @Body() dto: any) {
    return this.svc.updateRecord(recordId, dto, req.user);
  }

  @Delete('records/:recordId')
  deleteRecord(@Req() req: ReqUser, @Param('recordId') recordId: string) {
    return this.svc.deleteRecord(recordId, req.user);
  }

  @Delete(':id')
  remove(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.delete(id, req.user);
  }

  @Post('import-venio')
  importVenio(@Req() req: ReqUser) {
    return this.svc.importFromVenio(req.user.id);
  }

  @Post('import-master')
  importMaster(@Req() req: ReqUser, @Body() body: { rows: any[] }) {
    return this.svc.importMaster(body.rows ?? [], req.user.id);
  }
}
