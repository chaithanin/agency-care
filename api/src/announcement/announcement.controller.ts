import {
  BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { AnnouncementService, ANN_CATEGORIES, ANN_PRIORITIES } from './announcement.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { AnnouncementDto, InteractDto } from './announcement.dto';

@Controller('announcements')
export class AnnouncementController {
  constructor(private svc: AnnouncementService) {}

  @Get('options')
  options() {
    return { categories: ANN_CATEGORIES, priorities: ANN_PRIORITIES };
  }

  /** Admin dashboard stats (total / views / likes / comments / downloads) */
  @Get('admin-dashboard')
  adminDashboard(@CurrentUser() user: RequestUser) {
    return this.svc.adminDashboard(user);
  }

  /** News feed — เฉพาะประกาศที่ส่งถึงผู้ใช้คนนี้ */
  @Get()
  feed(
    @CurrentUser() user: RequestUser,
    @Query('category') category?: string,
    @Query('priority') priority?: string,
    @Query('search') search?: string,
    @Query('author') author?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('bookmarked') bookmarked?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.feed(user, { category, priority, search, author, from, to, bookmarked, limit });
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.get(user, id);
  }

  /** read tracking / performance ของประกาศนี้ */
  @Get(':id/stats')
  stats(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.stats(user, id);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: AnnouncementDto) {
    return this.svc.create(user, body as Parameters<AnnouncementService['create']>[1]); // title/category checked by the service
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: AnnouncementDto) {
    return this.svc.update(user, id, body);
  }

  @Post(':id/publish')
  publish(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.publish(user, id);
  }

  @Post(':id/acknowledge')
  acknowledge(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.acknowledge(user, id);
  }

  /** like | bookmark (toggle) · comment | download (append) */
  @Post(':id/interact')
  interact(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: InteractDto) {
    return this.svc.interact(user, id, body?.kind, body?.message);
  }

  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.remove(user, id);
  }

  /** cover image / attachment upload */
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } }))
  upload(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('A file is required');
    return this.svc.upload({ buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype });
  }
}
