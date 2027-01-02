import {
  BadRequestException, Body, Controller, Get, Param, Patch, Post, Query,
  Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { StorageService } from '../storage/storage.service';
import { AgencyOnboardingService } from './agency-onboarding.service';
import { AgreementStage } from './onboarding-catalogue';

/**
 * Agency Onboarding — 7 phases
 *
 * ทุก endpoint ตรวจสิทธิ์ฝั่ง server ใน service (assertCan) ไม่พึ่ง @Roles อย่างเดียว
 * เพราะสิทธิ์บางข้อขึ้นกับ Employee.position (Agency Support) ไม่ใช่ role
 *
 * Since the owner's rule of 2026-12-10 every route about one agency also asks whether the caller may
 * see it (`actorFor` / `assertSees`): a manager every onboarding, anybody else those of their own
 * agencies and those they run or took part in.
 *
 * ไม่มี endpoint สำหรับลบหรือแก้รายการใน audit log — อ่านได้อย่างเดียว
 */
@UseGuards(JwtAuthGuard)
@Controller('agency-onboarding')
export class AgencyOnboardingController {
  constructor(
    private readonly svc: AgencyOnboardingService,
    private readonly storage: StorageService,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
    @Query('sellerId') sellerId?: string,
    @Query('phase') phase?: string,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    // the caller's sight: every onboarding for a manager, their own agencies' and their own for anybody
    // else (owner, 2026-12-10) - see AgencyOnboardingService.onboardingScope
    return this.svc.list(await this.svc.actorOf(user), { status, sellerId, phase, q, from, to }, user);
  }

  /**
   * Agencies → New Acquisition's board (owner, 2026-12-26): the onboardings by phase, with the
   * agencies added since `since` (default two months back) that have none yet. The same sight and
   * filters as the list above, which it is built from. Declared before `:agencyId`, which would
   * otherwise take 'pipeline' for an agency id.
   */
  @Get('pipeline')
  async pipeline(
    @CurrentUser() user: RequestUser,
    @Query('since') since?: string,
    @Query('q') q?: string,
    @Query('sellerId') sellerId?: string,
    // The Onboarding page's board (owner, 2026-12-31): `mode=onboarding` and the page's own filters
    @Query('mode') mode?: string,
    @Query('status') status?: string,
    @Query('phase') phase?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const page = mode === 'onboarding' ? { mode, status, phase, from, to } : {};
    return this.svc.pipeline(await this.svc.actorOf(user), { since, q, sellerId, ...page }, user);
  }

  /**
   * The Onboarding page's Calendar view (owner, 2026-12-31): its onboardings on their next follow-up,
   * start, phase-finished and completion days, through the page's filters and the caller's sight.
   * Declared before `:agencyId`, like `pipeline`.
   */
  @Get('calendar')
  async calendar(
    @CurrentUser() user: RequestUser,
    @Query('q') q?: string,
    @Query('sellerId') sellerId?: string,
    @Query('status') status?: string,
    @Query('phase') phase?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.svc.calendar(await this.svc.actorOf(user), { q, sellerId, status, phase, from, to }, user);
  }

  /** agency ที่ยังไม่มี onboarding — สำหรับกล่อง Start Onboarding. The caller's own agencies. */
  @Get('startable')
  startable(@CurrentUser() user: RequestUser, @Query('q') q?: string) {
    return this.svc.startable(q, user);
  }

  @Get(':agencyId')
  async detail(@CurrentUser() user: RequestUser, @Param('agencyId') agencyId: string) {
    return this.svc.detail(await this.svc.actorFor(user, agencyId), agencyId);
  }

  @Get(':agencyId/audit')
  async audit(@CurrentUser() user: RequestUser, @Param('agencyId') agencyId: string, @Query('limit') limit?: string) {
    await this.svc.assertSees(user, agencyId);
    return this.svc.auditTrail(agencyId, limit ? Number(limit) : undefined);
  }

  @Get(':agencyId/activities')
  async activities(@CurrentUser() user: RequestUser, @Param('agencyId') agencyId: string) {
    await this.svc.assertSees(user, agencyId);
    return this.svc.activities(agencyId);
  }

  /** The agency's chats in the Inbox, as links (2026-12-15, #44). Whoever may open this onboarding. */
  @Get(':agencyId/chats')
  async chats(@CurrentUser() user: RequestUser, @Param('agencyId') agencyId: string) {
    await this.svc.assertSees(user, agencyId);
    return this.svc.chats(agencyId);
  }

  @Post(':agencyId/start')
  async start(
    @CurrentUser() user: RequestUser,
    @Param('agencyId') agencyId: string,
    @Body() body: { employeeId?: string },
  ) {
    return this.svc.start(await this.svc.actorFor(user, agencyId), agencyId, body?.employeeId);
  }

  @Patch(':agencyId/seller')
  async seller(
    @CurrentUser() user: RequestUser,
    @Param('agencyId') agencyId: string,
    @Body() body: { employeeId: string | null },
  ) {
    return this.svc.assignSeller(await this.svc.actorFor(user, agencyId), agencyId, body?.employeeId ?? null);
  }

  /** FR13 - the other sellers who took part. Replaces the whole list. */
  @Patch(':agencyId/participants')
  async participants(
    @CurrentUser() user: RequestUser,
    @Param('agencyId') agencyId: string,
    @Body() body: { participants?: { employeeId: string; role?: string | null }[] },
  ) {
    return this.svc.setParticipants(await this.svc.actorFor(user, agencyId), agencyId, body?.participants);
  }

  @Patch(':agencyId/checklist')
  async checklist(
    @CurrentUser() user: RequestUser,
    @Param('agencyId') agencyId: string,
    @Body() body: { key: string; done: boolean },
  ) {
    return this.svc.toggleChecklist(await this.svc.actorFor(user, agencyId), agencyId, body?.key, !!body?.done);
  }

  @Patch(':agencyId/phase/:phase')
  async phase(
    @CurrentUser() user: RequestUser,
    @Param('agencyId') agencyId: string,
    @Param('phase') phase: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.svc.savePhaseData(await this.svc.actorFor(user, agencyId), agencyId, Number(phase), body ?? {});
  }

  // ── documents ────────────────────────────────────────────────
  @Post(':agencyId/documents/:docKey')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  async upload(
    @CurrentUser() user: RequestUser,
    @Param('agencyId') agencyId: string,
    @Param('docKey') docKey: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Please attach a file');
    const actor = await this.svc.actorFor(user, agencyId); // before the file is stored
    // เอกสารประจำตัว/สมุดบัญชี = ข้อมูลอ่อนไหว → private bucket เท่านั้น ไม่เปิด public URL
    const { path } = await this.storage.savePrivate(file, 'agency-onboarding');
    return this.svc.recordUpload(actor, agencyId, docKey, {
      path, name: file.originalname,
    });
  }

  @Patch(':agencyId/documents/:docKey/verify')
  async verifyDoc(
    @CurrentUser() user: RequestUser,
    @Param('agencyId') agencyId: string,
    @Param('docKey') docKey: string,
    @Body() body: { status: 'verified' | 'rejected'; note?: string },
  ) {
    return this.svc.verifyDocument(await this.svc.actorFor(user, agencyId), agencyId, docKey, body);
  }

  /** ดาวน์โหลดเอกสาร — proxy ผ่าน backend (auth-gated) ไม่เปิด path ให้เดา */
  @Get(':agencyId/documents/:docKey/download')
  async download(
    @CurrentUser() user: RequestUser,
    @Param('agencyId') agencyId: string,
    @Param('docKey') docKey: string,
    @Res() res: Response,
  ) {
    // ID documents and bank books: whoever may open this onboarding, no one else (2026-12-10)
    await this.svc.assertSees(user, agencyId);
    const { path, name } = await this.svc.filePathOf(agencyId, docKey);
    const { buffer, contentType } = await this.storage.getPrivate(path);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(name)}"`);
    res.send(buffer);
  }

  // ── bank ─────────────────────────────────────────────────────
  @Patch(':agencyId/bank')
  async bank(
    @CurrentUser() user: RequestUser,
    @Param('agencyId') agencyId: string,
    @Body() body: { accountType?: string; bankName?: string; accountName?: string; accountNumber?: string },
  ) {
    return this.svc.saveBank(await this.svc.actorFor(user, agencyId), agencyId, body ?? {});
  }

  @Patch(':agencyId/bank/verify')
  async verifyBank(@CurrentUser() user: RequestUser, @Param('agencyId') agencyId: string) {
    return this.svc.verifyBank(await this.svc.actorFor(user, agencyId), agencyId);
  }

  // ── agreement ────────────────────────────────────────────────
  @Patch(':agencyId/agreement')
  async agreement(
    @CurrentUser() user: RequestUser,
    @Param('agencyId') agencyId: string,
    @Body() body: { stage?: AgreementStage },
  ) {
    return this.svc.saveAgreement(await this.svc.actorFor(user, agencyId), agencyId, { stage: body?.stage });
  }

  @Post(':agencyId/agreement/file')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  async agreementFile(
    @CurrentUser() user: RequestUser,
    @Param('agencyId') agencyId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Please attach a file');
    const actor = await this.svc.actorFor(user, agencyId); // before the file is stored
    const { path } = await this.storage.savePrivate(file, 'agency-onboarding');
    return this.svc.saveAgreement(actor, agencyId, {
      file: { path, name: file.originalname },
    });
  }

  @Patch(':agencyId/agreement/verify')
  async verifyAgreement(@CurrentUser() user: RequestUser, @Param('agencyId') agencyId: string) {
    return this.svc.verifyAgreement(await this.svc.actorFor(user, agencyId), agencyId);
  }

  // ── phase 7 ──────────────────────────────────────────────────
  @Post(':agencyId/activities')
  async addActivity(
    @CurrentUser() user: RequestUser,
    @Param('agencyId') agencyId: string,
    @Body() body: { type: string; notes?: string; customerName?: string; value?: number; nextFollowUp?: string },
  ) {
    return this.svc.addActivity(await this.svc.actorFor(user, agencyId), agencyId, body);
  }

  /** ปุ่ม Complete Onboarding — Manager ขึ้นไป และต่อเมื่อรายการบังคับครบ (ตรวจใน service) */
  @Post(':agencyId/complete')
  async complete(@CurrentUser() user: RequestUser, @Param('agencyId') agencyId: string) {
    return this.svc.complete(await this.svc.actorFor(user, agencyId), agencyId);
  }
}
