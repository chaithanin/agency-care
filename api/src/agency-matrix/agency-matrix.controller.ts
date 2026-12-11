import {
  BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFiles, UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { AgencyMatrixService } from './agency-matrix.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('agency-matrix')
export class AgencyMatrixController {
  constructor(private service: AgencyMatrixService) {}

  @Get()
  getMatrix(
    @CurrentUser() user: RequestUser,
    @Query('employeeId') employeeId?: string,
    @Query('start') start?: string,
    @Query('days') days?: string,
  ) {
    return this.service.getMatrix(user, { employeeId, start, days: days ? Number(days) : undefined });
  }

  /**
   * Past activities of one seller by agency name, code, phone or any word on the cell, over up to a
   * year (owner, 2026-12-09). Whose history follows the grid's own rule; see the service.
   */
  @Get('history')
  history(
    @CurrentUser() user: RequestUser,
    @Query('employeeId') employeeId?: string,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('unplanned') unplanned?: string,
  ) {
    return this.service.history(user, { employeeId, q, from, to, unplanned });
  }

  // RBAC: รายชื่อเซลที่ผู้ใช้เห็นได้ (manager=ทุกคน, closer=ทีม, sale=ตัวเอง)
  @Get('sellers')
  sellers(@CurrentUser() user: RequestUser) {
    return this.service.visibleSellers(user);
  }

  // photo = หลักฐานของกิจกรรม, ที่เหลือ = รูปแนบของการตรวจก่อนวางแผน (ADS / Promotion / Open-Close)
  @Post('mark')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'photo', maxCount: 1 },
        { name: 'adsPhoto', maxCount: 1 },
        { name: 'promotionPhoto', maxCount: 1 },
        { name: 'openClosePhoto', maxCount: 1 },
      ],
      {
        storage: memoryStorage(),
        limits: { fileSize: 8 * 1024 * 1024 },
        fileFilter: (_req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
      },
    ),
  )
  mark(
    @CurrentUser() user: RequestUser,
    @Body() body: Record<string, string>,
    @UploadedFiles() files?: Record<string, Express.Multer.File[]>,
  ) {
    const pick = (k: string) => {
      const f = files?.[k]?.[0];
      return f ? { buffer: f.buffer, originalname: f.originalname, mimetype: f.mimetype } : undefined;
    };
    return this.service.upsertMark(user, body as never, pick('photo'), {
      ads: pick('adsPhoto'), promotion: pick('promotionPhoto'), openClose: pick('openClosePhoto'),
    });
  }

  @Delete('mark/:id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    if (!id) throw new BadRequestException('id is required');
    return this.service.removeMark(user, id);
  }

  // อัปเดตแท็ก (need_answer / need_contract / report) — แก้ได้แม้บันทึกแล้ว
  @Patch('mark/:id/tags')
  updateTags(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() body: { tags?: string | string[] },
  ) {
    if (!id) throw new BadRequestException('id is required');
    return this.service.updateTags(user, id, body?.tags ?? []);
  }

  @Post('substitute')
  substitute(@CurrentUser() user: RequestUser, @Body() body: Record<string, string>) {
    return this.service.substitute(user, body as never);
  }

  // เลื่อนแผนไปวันอื่น (ในเดือนเดียวกัน)
  @Post('reschedule')
  reschedule(@CurrentUser() user: RequestUser, @Body() body: Record<string, string>) {
    return this.service.reschedulePlan(user, body as never);
  }
}
