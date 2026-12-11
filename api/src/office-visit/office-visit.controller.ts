import {
  Controller, Get, Post, Patch, Delete, Body, Param, Query,
  UseGuards, UseInterceptors, UploadedFile, BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { JwtAuthGuard, CurrentUser, Roles } from '../auth/guards';
import { StorageService } from '../storage/storage.service';
import { OfficeVisitService } from './office-visit.service';
import { RequestUser } from '../common/current-user.decorator';

@UseGuards(JwtAuthGuard)
@Controller('office-visits')
export class OfficeVisitController {
  constructor(
    private readonly svc: OfficeVisitService,
    private readonly storage: StorageService,
  ) {}

  // อัปโหลดรูป (ถ่ายจากมือถือ/อัปโหลด) — คืน url ใช้ตอน create/update
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  async upload(@UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Please attach an image');
    const url = await this.storage.save({ buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype }, 'office-visits');
    return { url, name: file.originalname, type: file.mimetype, size: file.size };
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: any) {
    return this.svc.create(user.id, dto, user);
  }

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('saleId') saleId?: string,
    @Query('agencyId') agencyId?: string,
    @Query('purpose') purpose?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('leadId') leadId?: string,
    @Query('customerKind') customerKind?: string,
    @Query('customerPurpose') customerPurpose?: string,
    @Query('project') project?: string,
    @Query('unit') unit?: string,
  ) {
    return this.svc.list(userId, role, {
      from, to, saleId, agencyId, purpose, status, search, limit, leadId, customerKind, customerPurpose, project, unit,
    }, user);
  }

  /**
   * Old Customer report (2026-12-03): the units a customer bought, for the form's searchable
   * dropdown. Declared before `:id` so it is not read as a visit id. Who sees which deal is the
   * shared deal-visibility rule, plus the visit's customer's units - the lead, name and phone the
   * form holds (2026-12-10); agency accounts are refused.
   */
  @Get('purchased-units')
  purchasedUnits(
    @CurrentUser() user: RequestUser, @Query('q') q?: string, @Query('leadId') leadId?: string,
    @Query('name') name?: string, @Query('phone') phone?: string,
  ) {
    return this.svc.purchasedUnits(user, q, leadId, name, phone);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string) {
    return this.svc.findOne(id, userId, role);
  }

  @Get(':id/history')
  history(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.svc.history(id, user);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: any,
    @CurrentUser() user: RequestUser,
  ) {
    return this.svc.update(id, userId, role, dto, user);
  }

  @Post(':id/complete')
  complete(@Param('id') id: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string) {
    return this.svc.complete(id, userId, role);
  }

  // Soft-delete with a required reason. Permission (admin/manager, Agency Support Manager, or the
  // creator) is enforced in the service — @Roles can't express the Agency-Support-Manager position.
  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Body('reason') reason?: string) {
    return this.svc.remove(id, userId, role, reason ?? '');
  }
}
