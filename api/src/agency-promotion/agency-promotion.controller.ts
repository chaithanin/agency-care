import {
  Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req, UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { AgencyPromotionService, Actor } from './agency-promotion.service';
import {
  ApprovePromotionDto, AudienceDto, BulkCreatePromotionDto, CancelPromotionDto,
  CreatePromotionDto, DuplicatePromotionDto, ListQueryDto, TemplateDto,
  TermsTemplateDto, UpdatePromotionDto,
} from './dto';
import { effectiveRole } from '../common/role-access';
import { isExternalReader } from './terms.rules';

type ReqUser = {
  user: { id: string; name?: string; activeRole?: string; role?: string; employeeId?: string };
};

@Controller('agency-promotions')
@UseGuards(JwtAuthGuard)
export class AgencyPromotionController {
  constructor(private readonly svc: AgencyPromotionService) {}

  /** The more privileged of the two roles - the switcher is a view, not a way to drop rights. */
  private actor(req: ReqUser): Actor {
    return {
      id: req.user.id,
      name: req.user.name,
      role: effectiveRole(req.user),
    };
  }

  // ── ข้อมูลประกอบฟอร์ม ────────────────────────────────────────────────
  @Get('meta/projects')
  projects() {
    return this.svc.projects();
  }

  // The reads below are the caller's sight (owner, 2026-12-10): a manager every agency, anybody else
  // their own agencies' - see AgencyPromotionService.agencyScope.
  @Get('meta/agencies')
  agencies(@Req() req: ReqUser, @Query('search') search?: string) {
    return this.svc.agencies(search, req.user);
  }

  @Get('meta/branding')
  branding() {
    return this.svc.branding();
  }

  /** The terms a new promotion gets, and whether they come from a template or the built-in set. */
  @Get('meta/default-terms')
  defaultTerms() {
    return this.svc.defaultTermsInfo();
  }

  // ── แม่แบบ ────────────────────────────────────────────────────────────
  @Get('templates')
  templates() {
    return this.svc.templates();
  }

  @Post('templates')
  createTemplate(@Req() req: ReqUser, @Body() dto: TemplateDto) {
    return this.svc.createTemplate(dto, this.actor(req));
  }

  @Put('templates/:id')
  updateTemplate(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: TemplateDto) {
    return this.svc.updateTemplate(id, dto, this.actor(req));
  }

  @Delete('templates/:id')
  deleteTemplate(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.deleteTemplate(id, this.actor(req));
  }

  @Get('terms-templates')
  termsTemplates(@Query('includeArchived') includeArchived: string | undefined, @Req() req: ReqUser) {
    // the permanent role, as `assertInternal` reads it: an agency's login cannot switch out of it
    return this.svc.termsTemplates(includeArchived === 'true', { external: isExternalReader(req.user.role) });
  }

  /** One set, opened to be read - recorded as received by whoever opened it (owner, 2026-12-15). */
  @Get('terms-templates/:id')
  openTerms(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.openTermsTemplate(id, { ...this.actor(req), external: isExternalReader(req.user.role) });
  }

  /** Who received - opened - a set, and when. The people who manage the terms only. */
  @Get('terms-templates/:id/reads')
  termsReads(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.termsReads(id, this.actor(req));
  }

  @Post('terms-templates')
  createTerms(@Req() req: ReqUser, @Body() dto: TermsTemplateDto) {
    return this.svc.saveTermsTemplate(dto, this.actor(req));
  }

  @Put('terms-templates/:id')
  updateTerms(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: TermsTemplateDto) {
    return this.svc.saveTermsTemplate(dto, this.actor(req), id);
  }

  // ── รายการ / สถิติ ────────────────────────────────────────────────────
  @Get('stats')
  stats() {
    return this.svc.stats();
  }

  @Get()
  list(@Req() req: ReqUser, @Query() q: ListQueryDto) {
    return this.svc.list(q, this.actor(req), req.user);
  }

  @Get(':id')
  findOne(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.findOne(id, req.user);
  }

  // ── CRUD + workflow ───────────────────────────────────────────────────
  @Post()
  create(@Req() req: ReqUser, @Body() dto: CreatePromotionDto) {
    return this.svc.create(dto, this.actor(req));
  }

  /**
   * FR15 - what a bulk issue would do, before it is done.
   *
   * Declared above the `:id` routes. Nest matches in declaration order, and a literal path placed
   * after a parameterised one is a route that silently never runs - this project has been caught by
   * that before.
   */
  @Post('audience/preview')
  previewAudience(@Req() req: ReqUser, @Body() dto: AudienceDto) {
    return this.svc.previewAudience(dto, this.actor(req));
  }

  /** FR15 - one promotion per agency in the audience, resolved on the server. */
  @Post('bulk')
  createBulk(@Req() req: ReqUser, @Body() dto: BulkCreatePromotionDto) {
    return this.svc.createBulk(dto, this.actor(req));
  }

  @Put(':id')
  update(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: UpdatePromotionDto) {
    return this.svc.update(id, dto, this.actor(req));
  }

  @Post(':id/submit')
  submit(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.submit(id, this.actor(req));
  }

  @Post(':id/approve')
  approve(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: ApprovePromotionDto) {
    return this.svc.approve(id, dto, this.actor(req));
  }

  @Post(':id/publish')
  publish(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.publish(id, this.actor(req));
  }

  /** ไม่มี DELETE — ประวัติโปรโมชันต้องอยู่ถาวร ใช้ยกเลิกแทน */
  @Patch(':id/cancel')
  cancel(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: CancelPromotionDto) {
    return this.svc.cancel(id, dto, this.actor(req));
  }

  @Post(':id/duplicate')
  duplicate(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: DuplicatePromotionDto) {
    return this.svc.duplicate(id, dto, this.actor(req));
  }

  @Post(':id/track/:action')
  track(
    @Req() req: ReqUser,
    @Param('id') id: string,
    @Param('action') action: 'printed' | 'pdf_downloaded',
  ) {
    return this.svc.trackDocument(id, action === 'printed' ? 'printed' : 'pdf_downloaded', this.actor(req));
  }
}

/** เส้นทางฝั่ง Agency profile: GET /agencies/:id/promotions */
@Controller('agencies')
@UseGuards(JwtAuthGuard)
export class AgencyPromotionByAgencyController {
  constructor(private readonly svc: AgencyPromotionService) {}

  @Get(':id/promotions')
  byAgency(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.byAgency(id, req.user);
  }
}
