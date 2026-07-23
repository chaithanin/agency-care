import {
  BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query,
  Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { PromotionService, PROMO_CATEGORIES, PROMO_PRIORITIES } from './promotion.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('promotions')
export class PromotionController {
  constructor(private svc: PromotionService) {}

  /** ตัวเลือกสำหรับฟอร์ม */
  @Get('options')
  options() {
    return { categories: PROMO_CATEGORIES, priorities: PROMO_PRIORITIES };
  }

  /** Promotion Feed — ทุก role ดูได้ (Sales/Agency Support ดูอย่างเดียว) */
  @Get()
  feed(
    @CurrentUser() user: RequestUser,
    @Query('category') category?: string,
    @Query('status') status?: string,
    @Query('projectId') projectId?: string,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.feed(user, { category, status, projectId, search, from, to, limit });
  }

  /** โปรฯ ที่ใช้ได้ตอนนี้ — สำหรับปุ่ม Apply Promotion ในหน้า Lead / Booking */
  @Get('active')
  active(@CurrentUser() user: RequestUser, @Query('projectId') projectId?: string) {
    return this.svc.active(user, projectId);
  }

  @Get('dashboard')
  dashboard(@CurrentUser() user: RequestUser) {
    return this.svc.dashboard(user);
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.get(user, id);
  }

  // ── สร้าง/แก้ไข/เผยแพร่: Admin · IT · Management · Marketing ────────────────
  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: any) {
    return this.svc.create(user, body);
  }

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: any) {
    return this.svc.update(user, id, body);
  }

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Post(':id/publish')
  publish(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.publish(user, id);
  }

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Post(':id/cancel')
  cancel(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.cancel(user, id);
  }

  @Roles('admin', 'super_admin')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.remove(user, id);
  }

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } }))
  upload(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('A file is required');
    return this.svc.upload({ buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype });
  }

  /**
   * แนบเอกสาร (เช่น สำเนาโปรโมชันที่เซ็นแล้ว) — เก็บใน private bucket
   * คืน { path, name, size, mime } ให้ฟอร์มถือไว้ แล้วบันทึกพร้อมตัวโปรโมชัน
   */
  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Post('upload-file')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } }))
  async uploadFile(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('A file is required');
    return this.svc.uploadFile({
      buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype, size: file.size,
    });
  }

  /** ดาวน์โหลดไฟล์แนบ — path อ่านจาก record เอง ไม่รับจาก client (กัน path traversal) */
  @Get(':id/attachments/:index/download')
  async downloadAttachment(@Param('id') id: string, @Param('index') index: string, @Res() res: Response) {
    const a = await this.svc.readAttachment(id, Number(index));
    if (a.kind === 'redirect') return res.redirect(a.url);
    res.setHeader('Content-Type', a.contentType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(a.name)}"`);
    res.send(a.buffer);
  }
}
