import {
  BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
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

  // RBAC: รายชื่อเซลที่ผู้ใช้เห็นได้ (manager=ทุกคน, closer=ทีม, sale=ตัวเอง)
  @Get('sellers')
  sellers(@CurrentUser() user: RequestUser) {
    return this.service.visibleSellers(user);
  }

  @Post('mark')
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
    }),
  )
  mark(
    @CurrentUser() user: RequestUser,
    @Body() body: Record<string, string>,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.service.upsertMark(
      user,
      body as never,
      file ? { buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype } : undefined,
    );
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
