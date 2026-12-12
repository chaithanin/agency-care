import {
  BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, Res,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { HelpRequestService, HELP_CATEGORIES, HELP_PRIORITIES, HELP_STATUSES } from './help-request.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { StorageService } from '../storage/storage.service';

// ชนิดไฟล์ที่ยอมรับ: รูป + เอกสารสำนักงาน + zip
const ALLOWED = /^(image\/(png|jpe?g|webp|gif)|application\/pdf|application\/zip|application\/x-zip-compressed|application\/msword|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)|application\/vnd\.ms-excel|text\/plain)$/i;

@Controller('help-requests')
export class HelpRequestController {
  constructor(private svc: HelpRequestService, private storage: StorageService) {}

  /** อัปโหลดไฟล์แนบ 1 ไฟล์ → คืน metadata ให้ฟอร์มถือไว้ แล้วส่งพร้อม create */
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', {
    storage: memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => cb(null, ALLOWED.test(file.mimetype)),
  }))
  async upload(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Please attach a PDF, Office file, ZIP, or image');
    const { path } = await this.storage.savePrivate(file, 'help-requests');
    return { path, name: file.originalname, type: file.mimetype, size: file.size };
  }

  /** ดาวน์โหลด/พรีวิวไฟล์แนบ — proxy ผ่าน backend, ยืนยันว่า path เป็นของ request นี้ */
  @Get(':id/attachment')
  async attachment(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Query('path') path: string,
    @Res() res: Response,
  ) {
    if (!path) throw new BadRequestException('missing path');
    await this.svc.assertAttachmentBelongs(user, id, path);
    const { buffer, contentType } = await this.storage.getPrivate(path);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.send(buffer);
  }

  /** ตัวเลือกสำหรับฟอร์ม (category / priority / status) */
  @Get('options')
  options() {
    return { categories: HELP_CATEGORIES, priorities: HELP_PRIORITIES, statuses: HELP_STATUSES };
  }

  /** widget: pending / in progress / completed / urgent */
  @Get('dashboard')
  dashboard(@CurrentUser() user: RequestUser) {
    return this.svc.dashboard(user);
  }

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
    @Query('mine') mine?: string,
    @Query('agencyId') agencyId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.list(user, { status, mine, agencyId, limit });
  }

  // #activity-overhaul — manager ↔ seller thread on a plan (declared before ':id' routes)
  @Get('plan-threads')
  planThreads(@CurrentUser() user: RequestUser, @Query('planIds') planIds?: string) {
    return this.svc.planThreads(user, (planIds ?? '').split(',').filter(Boolean));
  }

  @Post('plan-message')
  planMessage(@CurrentUser() user: RequestUser, @Body() body: { planId: string; message: string; mentionedUserIds?: string[] }) {
    return this.svc.sendPlanMessage(user, String(body?.planId ?? ''), body?.message, Array.isArray(body?.mentionedUserIds) ? body.mentionedUserIds.map(String) : []);
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.get(user, id);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: any) {
    return this.svc.create(user, body);
  }

  @Post(':id/accept')
  accept(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.accept(user, id);
  }

  @Post(':id/reject')
  reject(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.svc.reject(user, id, body?.reason);
  }

  @Patch(':id/status')
  status(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { status: string }) {
    return this.svc.updateStatus(user, id, body?.status);
  }

  @Post(':id/comments')
  comment(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { message: string; mentionedUserIds?: string[] }) {
    return this.svc.comment(user, id, body?.message, Array.isArray(body?.mentionedUserIds) ? body.mentionedUserIds.map(String) : []);
  }
}
