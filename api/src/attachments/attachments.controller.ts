import {
  BadRequestException, Controller, Delete, Get, Param, Post, Req, Res,
  UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards';
import { AttachmentsService } from './attachments.service';
import { ATTACH_MAX_MB, type AttachActor, isAttachable } from './attachments.rules';

interface ReqUser { user: { id: string; activeRole?: string; role?: string; employeeId?: string } }

const actorOf = (req: ReqUser): AttachActor => ({
  userId: req.user.id,
  role: req.user.activeRole ?? req.user.role ?? 'sales',
  employeeId: req.user.employeeId,
});

const entityOf = (v: string) => {
  if (!isAttachable(v)) throw new BadRequestException(`Files cannot be attached to "${v}"`);
  return v;
};

@Controller('attachments')
@UseGuards(JwtAuthGuard)
export class AttachmentsController {
  constructor(private readonly svc: AttachmentsService) {}

  @Get(':entity/:id')
  list(@Req() req: ReqUser, @Param('entity') entity: string, @Param('id') id: string) {
    return this.svc.list(actorOf(req), entityOf(entity), id);
  }

  @Post(':entity/:id')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: ATTACH_MAX_MB * 1024 * 1024 } }))
  upload(
    @Req() req: ReqUser,
    @Param('entity') entity: string,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Please choose a file');
    return this.svc.add(actorOf(req), entityOf(entity), id, file);
  }

  /** Auth-gated proxy — the stored path is never handed out, so a file cannot be guessed at. */
  @Get('file/:id')
  async download(@Req() req: ReqUser, @Param('id') id: string, @Res() res: Response) {
    const { buffer, contentType, name } = await this.svc.download(actorOf(req), id);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(name)}"`);
    res.send(buffer);
  }

  @Delete('file/:id')
  remove(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.remove(actorOf(req), id);
  }
}
