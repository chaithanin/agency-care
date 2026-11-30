import { Delete,
  BadRequestException, Body, Controller, Get, Param, Post, Query, Req,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request } from 'express';
import { RegulationService, REG_CATEGORIES } from './regulation.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('regulations')
export class RegulationController {
  constructor(private svc: RegulationService) {}

  @Get('options')
  options() {
    return { categories: REG_CATEGORIES };
  }

  /** รายการเอกสาร — ทุก role ดูได้ (Sales/Closer/Agency Support ดูและกดรับทราบ) */
  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
  ) {
    return this.svc.list(user, { category, search, status });
  }

  /** Management dashboard — เฉพาะคนที่สร้างเอกสารได้ */
  @Roles('admin', 'super_admin', 'manager', 'hr')
  @Get('dashboard')
  dashboard(@CurrentUser() user: RequestUser) {
    return this.svc.dashboard(user);
  }

  /** What each dashboard card is made of — people, documents, acknowledgement history. Same guard as the cards. */
  @Roles('admin', 'super_admin', 'manager', 'hr')
  @Get('dashboard/detail')
  dashboardDetail(@CurrentUser() user: RequestUser) {
    return this.svc.dashboardDetail(user);
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.get(user, id);
  }

  /** Read & Approval dashboard ของเอกสารนี้ */
  @Roles('admin', 'super_admin', 'manager', 'hr')
  @Get(':id/compliance')
  compliance(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.compliance(user, id);
  }

  /** ยกเลิกเอกสาร — เฉพาะ Admin */
  @Roles('admin', 'super_admin')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.remove(user, id);
  }

  /** กดรับทราบ — ทุก role ทำได้ตาม permission matrix */
  @Post('versions/:versionId/acknowledge')
  acknowledge(@CurrentUser() user: RequestUser, @Param('versionId') versionId: string, @Req() req: Request) {
    return this.svc.acknowledge(user, versionId, {
      ip: (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip,
      device: req.headers['user-agent'],
    });
  }

  // ── Create / version / publish: Admin · IT · Management · HR ───────────────
  @Roles('admin', 'super_admin', 'manager', 'hr')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: any) {
    return this.svc.create(user, body);
  }

  @Roles('admin', 'super_admin', 'manager', 'hr')
  @Post(':id/versions')
  newVersion(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: any) {
    return this.svc.newVersion(user, id, body);
  }

  @Roles('admin', 'super_admin', 'manager', 'hr')
  @Post('versions/:versionId/publish')
  publish(@CurrentUser() user: RequestUser, @Param('versionId') versionId: string) {
    return this.svc.publishVersion(user, versionId);
  }

  @Roles('admin', 'super_admin', 'manager', 'hr')
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  upload(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('A file is required');
    return this.svc.upload({ buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype });
  }
}
