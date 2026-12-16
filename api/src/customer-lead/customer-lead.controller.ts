import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query,
  Req, Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards';
import { CustomerLeadService, Segment } from './customer-lead.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { can, ADMIN_OR_CLOSER_ROLES } from '../common/role-access';
import { TagService } from '../tag/tag.service';
import type { RequestUser } from '../common/current-user.decorator';
import { CreateTaskDto } from '../task/dto/task.dto';

interface ReqUser { user: { id: string; role?: string; activeRole?: string } }

@Controller('customer-leads')
@UseGuards(JwtAuthGuard)
export class CustomerLeadController {
  constructor(
    private readonly svc: CustomerLeadService,
    private prisma: PrismaService,
    private storage: StorageService,
    private readonly tags: TagService,
  ) {}

  @Get()
  async list(@Req() req: ReqUser, @Query() q: any) {
    // Visibility (บังคับฝั่ง server):
    //   manager/super_admin/admin → เห็นทั้งหมด (เลือก scope me/team/company ได้)
    //   คนอื่น → ลูกค้าและเอเจนซี่ของตัวเอง, หัวหน้าทีมเห็นของทีม, และของดีลที่ถูกเพิ่มเข้าไป
    //   (owner, 2026-12-10 — common/customer-sight.ts). ก่อนหน้านี้เห็นแค่ ownerIds และไม่เห็นเอเจนซี่เลย
    const role = req.user.role ?? req.user.activeRole ?? 'sales';
    const isManager = role === 'manager' || role === 'super_admin' || role === 'admin';
    let scope: string | undefined = q.scope;
    let employeeId: string | undefined; let teamId: string | undefined;
    const sight = isManager ? undefined : await this.svc.sightFor(req.user);

    if (isManager || q.scope === 'me') {
      if (q.scope === 'me' || q.scope === 'team') {
        const emp = await this.prisma.employee.findFirst({ where: { userId: req.user.id }, select: { id: true, teamId: true } });
        // '__none__' กันกรณีไม่มี employee (เห็นว่าง ปลอดภัยกว่าเห็นทั้งหมด)
        employeeId = emp?.id ?? '__none__'; teamId = emp?.teamId ?? undefined;
      }
    } else {
      // a seller's whole view is their sight; "team" means nothing more for them
      scope = undefined;
    }

    // The owner filter only narrows now: the sight is applied on top of it, so it cannot widen a
    // seller's view the way it could when 'me' was the only fence.
    return this.svc.list({ ...q, scope, employeeId, teamId, sight, viewerId: req.user.id, segment: q.segment as Segment });
  }

  // distinct filter option values (Type/Source/Group/Classification/Owner/Tags)
  /**
   * The Contacts page. Customers' contact people follow the customer list's rule: managers and
   * admins see every one; anyone else those of the customers in their sight (owner, 2026-12-10 —
   * common/customer-sight.ts: their own, their team's if they lead one, and their deals'). Agency
   * contacts follow the same sight now: they were every agency's phone and email for anybody.
   */
  @Get('all-contacts')
  async allContacts(@Req() req: ReqUser, @Query('search') search?: string, @Query('owner') owner?: string) {
    const role = req.user.role ?? req.user.activeRole ?? 'sales';
    const isManager = role === 'manager' || role === 'super_admin' || role === 'admin';
    if (isManager) return this.svc.allContacts({ search, owner });
    // no employee record → only the deals they are on (safer than all)
    return this.svc.allContacts({ search, sight: await this.svc.sightFor(req.user) });
  }

  @Get('filter-options')
  async filterOptions() {
    const rows = await this.prisma.customerLead.findMany({
      select: { companyType: true, source: true, group: true, languageTag: true, tags: true, interestedIn: true },
      take: 5000,
    });
    const uniq = (arr: (string | null | undefined)[]) => [...new Set(arr.filter(Boolean) as string[])].sort();
    // The tag filter offers the whole vocabulary, not only what some lead already carries: a tag an
    // administrator just added is filterable before anybody has used it, and one still on old rows
    // but no longer offered stays filterable so those rows can be found and cleaned up.
    const defined = await this.tags.list({ scope: 'lead' }).catch(() => []);
    return {
      types: uniq(rows.map((r) => r.companyType)),
      sources: uniq(rows.map((r) => r.source)),
      groups: uniq(rows.map((r) => r.group)),
      classifications: uniq(rows.map((r) => r.languageTag)), // Classification = language
      tags: uniq([...defined.map((t) => t.label), ...rows.flatMap((r) => r.tags)]),
      tagColors: Object.fromEntries(defined.map((t) => [t.label, t.color])),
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
  // Still answers for every customer — that is the protection — but another seller's customer comes
  // back as a name, an owner and a date, never their number (owner, 2026-12-10).
  @Post('check-duplicate')
  async checkDuplicate(@Req() req: ReqUser, @Body() body: { firstName?: string; lastName?: string; phone?: string; mobile?: string; nationalId?: string; excludeId?: string }) {
    return this.svc.checkDuplicate(body ?? {}, await this.svc.sightFor(req.user));
  }

  // ขออนุมัติผู้จัดการเพื่อลงทะเบียนลูกค้าที่ชนสิทธิ์
  @Post('duplicate-override')
  requestOverride(@Req() req: ReqUser, @Body() body: any) {
    return this.svc.requestOverride(req.user.id, body ?? {});
  }

  @Get('duplicate-override/list')
  listOverrides(@Req() req: ReqUser, @Query('status') status?: string, @Query('scope') scope?: string) {
    const isManager = can(req.user, ADMIN_OR_CLOSER_ROLES);
    return this.svc.listOverrides({ status, requestedById: !isManager || scope === 'mine' ? req.user.id : undefined });
  }

  @Patch('duplicate-override/:id')
  decideOverride(@Req() req: ReqUser, @Param('id') id: string, @Body() body: { approve: boolean; note?: string }) {
    const isManager = can(req.user, ADMIN_OR_CLOSER_ROLES);
    if (!isManager) throw new ForbiddenException('Only managers can approve');
    return this.svc.decideOverride(req.user.id, id, !!body?.approve, body?.note);
  }

  /** FR09 - which projects this customer was presented or taken to, from their appointments. */
  @Get(':id/projects-shown')
  projectsShown(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.projectsShown(id, req.user);
  }

  /** Marketing consent (2026-11-27, Meta phase 5): its own route, so who and when are always kept. */
  @Patch(':id/marketing-consent')
  marketingConsent(@Req() req: ReqUser, @Param('id') id: string, @Body() body: { consent?: unknown }) {
    return this.svc.setMarketingConsent(id, body?.consent, req.user);
  }

  /**
   * The customer's further numbers (owner, 2026-12-15, #11): add, change (number, kind, label, primary)
   * and remove. Whoever may edit the customer may (the rule of PATCH :id below); each answers with the
   * customer's numbers as they now are. They are read with the customer (GET :id, `phones`).
   */
  @Post(':id/phones')
  addPhone(@Req() req: ReqUser, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.addPhone(id, body, req.user);
  }

  @Patch(':id/phones/:phoneId')
  updatePhone(@Req() req: ReqUser, @Param('id') id: string, @Param('phoneId') phoneId: string, @Body() body: unknown) {
    return this.svc.updatePhone(id, phoneId, body, req.user);
  }

  @Delete(':id/phones/:phoneId')
  removePhone(@Req() req: ReqUser, @Param('id') id: string, @Param('phoneId') phoneId: string) {
    return this.svc.removePhone(id, phoneId, req.user);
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

  /** Online Sale phase 1: "Contacted" — method, note, next follow-up. The first one meets the 1-hour target. */
  @Post(':id/contacts')
  recordContact(@Req() req: ReqUser, @Param('id') id: string, @Body() body: { method?: unknown; note?: unknown; nextFollowUpAt?: unknown }) {
    return this.svc.recordContact(id, body, req.user);
  }

  /** Online Sale phase 1: the customer's WhatsApp conversation, read-only. */
  @Get(':id/whatsapp')
  whatsapp(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.whatsappMessages(id, req.user);
  }

  /** Make one of those messages into a task about this customer (owner, 2026-12-07). */
  @Post(':id/whatsapp/:messageId/task')
  whatsappTask(@Req() req: ReqUser, @Param('id') id: string, @Param('messageId') messageId: string, @Body() dto: CreateTaskDto) {
    return this.svc.whatsappTask(id, messageId, dto, req.user as RequestUser);
  }

  /** The tasks about this customer: the same ones their people have on My Day & Tasks. */
  @Get(':id/tasks')
  tasks(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.customerTasks(id, req.user);
  }

  /** Zoho stage 3: the customer's Zoho calls, meetings, tasks, notes and deals, read-only. */
  @Get(':id/zoho-history')
  zohoHistory(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.zohoHistory(id, req.user);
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

  // ── Photo Evidence ──
  // Upload a lead evidence image to the PRIVATE bucket → returns the object path (not a public URL).
  // Lead-agnostic (registration uploads before the lead exists); the caller then stores a `photo` record.
  @Post('photo-upload')
  @UseInterceptors(FileInterceptor('file', {
    storage: memoryStorage(),
    limits: { fileSize: 2 * 1024 * 1024 }, // 2 MB per photo
    fileFilter: (_req, file, cb) => cb(null, /^image\/(jpe?g|png|webp)$/i.test(file.mimetype)),
  }))
  async photoUpload(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Please attach a JPG, PNG or WEBP image (max 2 MB)');
    const { path } = await this.storage.savePrivate(file, 'lead-evidence');
    return { path, name: file.originalname, type: file.mimetype, size: file.size };
  }

  // Auth-gated proxy — stream a photo record's private object (verifies access to the parent lead).
  @Get('records/:recordId/photo')
  async photoDownload(@Req() req: ReqUser, @Param('recordId') recordId: string, @Res() res: Response) {
    const { path, type } = await this.svc.getPhotoRecord(recordId, req.user);
    const { buffer, contentType } = await this.storage.getPrivate(path);
    res.setHeader('Content-Type', type || contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(buffer);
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
