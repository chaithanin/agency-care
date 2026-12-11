import { Controller, Get, Post, Patch, Body, Param, HttpException, HttpStatus, UploadedFile, UseInterceptors, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { DepositsService } from './deposits.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { Roles } from '../auth/guards';
import { StorageService } from '../storage/storage.service';

/**
 * Agency deposits. Each route reads or changes only the deposits of the agency leads in the caller's
 * sight (deposits.service.ts `agencyLeadSightWhere`, owner 2026-12-10); a manager or admin sees all.
 */
@Controller('deposits')
export class DepositsController {
  constructor(private svc: DepositsService, private storage: StorageService) {}

  // อัปโหลดไฟล์/รูปแนบ → เก็บใน GCS คืน url (ใช้ตอนสร้าง/แก้เงินจอง)
  @Roles('admin', 'closer', 'sales')
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  async uploadAttachment(@UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Please attach a file');
    const url = await this.storage.save({ buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype }, 'deposits');
    return { url, name: file.originalname, type: file.mimetype, size: file.size };
  }

  @Roles('admin', 'closer', 'sales')
  @Post('leads/:leadId')
  createDeposit(
    @Param('leadId') leadId: string,
    @Body() dto: any,
    @CurrentUser() user?: RequestUser,
  ) {
    return this.svc.createDeposit(leadId, dto, user?.id, user);
  }

  @Roles('admin', 'closer', 'sales')
  @Get('leads/:leadId')
  getDeposit(@Param('leadId') leadId: string, @CurrentUser() user: RequestUser) {
    return this.svc.getDeposit(leadId, user);
  }

  @Roles('admin', 'closer', 'sales')
  @Patch(':id')
  updateDeposit(@Param('id') id: string, @Body() dto: any, @CurrentUser() user?: RequestUser) {
    return this.svc.updateDeposit(id, dto, user?.id, user);
  }

  @Roles('admin', 'closer', 'sales')
  @Post(':depositId/transaction')
  addTransaction(
    @Param('depositId') depositId: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: any,
  ) {
    return this.svc.addTransaction(depositId, user.id, dto, user);
  }

  @Roles('admin', 'closer')
  @Get('dashboard')
  getDashboard(@CurrentUser() user: RequestUser) {
    return this.svc.getDashboard(user);
  }

  @Roles('admin', 'closer')
  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.svc.listDeposits(user);
  }

  @Roles('admin', 'closer', 'sales')
  @Get(':id/risk')
  getRiskAnalysis(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.svc.getRiskAnalysis(id, user);
  }

  @Roles('admin', 'closer', 'sales')
  @Post(':id/followup')
  sendFollowup(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.svc.sendFollowup(id, user?.id, user);
  }
}
