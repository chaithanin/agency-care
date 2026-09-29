import {
  BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ConversationLogService } from './conversation-log.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { AiSummaryDto, ConversationLogDto } from './conversation-log.dto';

@Controller('conversation-logs')
export class ConversationLogController {
  constructor(private svc: ConversationLogService) {}

  // list logs for a visit / agency / customer (manager & admin see all)
  @Get()
  list(
    @Query('visitPlanId') visitPlanId?: string,
    @Query('agencyId') agencyId?: string,
    @Query('customerLeadId') customerLeadId?: string,
  ) {
    return this.svc.list({ visitPlanId, agencyId, customerLeadId });
  }

  /** AI Summary of the conversation notes */
  @Post('ai-summary')
  aiSummary(@Body() body: AiSummaryDto) {
    return this.svc.aiSummary(body ?? {});
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: ConversationLogDto) {
    return this.svc.create(user, body);
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: ConversationLogDto) {
    return this.svc.update(user, id, body);
  }

  // edit history (every version)
  @Get(':id/versions')
  versions(@Param('id') id: string) {
    return this.svc.versions(id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.remove(user, id);
  }

  // attachment upload (image/file) → returns { url, name }
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } }))
  upload(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('A file is required');
    return this.svc.upload({ buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype });
  }
}
