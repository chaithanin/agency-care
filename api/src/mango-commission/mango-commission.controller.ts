import { Body, Controller, Delete, Get, Param, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { MangoCommissionService, Upload } from './mango-commission.service';

const upload = FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

/** Mango commission (owner, 2026-12-05). Managers and admins only, like Agency Sales. */
@Controller('mango-commission')
@Roles('manager', 'super_admin', 'admin')
export class MangoCommissionController {
  constructor(private svc: MangoCommissionService) {}

  /** Reads the file and says what importing it would do. Writes nothing. */
  @Post('preview')
  @UseInterceptors(upload)
  preview(@UploadedFile() file: Upload | undefined, @Body('mapping') mapping?: string) {
    return this.svc.preview(file, mapping);
  }

  @Post('upload')
  @UseInterceptors(upload)
  upload(@UploadedFile() file: Upload | undefined, @Body('mapping') mapping: string | undefined, @CurrentUser() user: RequestUser) {
    return this.svc.upload(file, mapping, user);
  }

  @Get('imports')
  imports() { return this.svc.imports(); }

  @Delete('imports/:id')
  removeImport(@Param('id') id: string, @CurrentUser() user?: RequestUser) { return this.svc.removeImport(id, user); }

  @Get('daily')
  daily(@Query('from') from?: string, @Query('to') to?: string) { return this.svc.daily({ from, to }); }

  @Get('by-agency')
  byAgency() { return this.svc.byAgency(); }

  @Get('agency/:agencyId')
  forAgency(@Param('agencyId') agencyId: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.forAgency(agencyId, { from, to });
  }
}
