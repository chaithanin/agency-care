import {
  BadRequestException, Body, Controller, Delete, Get, Param, Post, Req, Res,
  UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards';
import { AttachmentsService } from './attachments.service';
import { ATTACH_MAX_MB, type AttachActor, isAttachable, isAttachManager } from './attachments.rules';

interface ReqUser { user: { id: string; activeRole?: string; role?: string; employeeId?: string } }

/**
 * The role an attachment decision is made on.
 *
 * The role switcher is a view, not a grant: switchRole() refuses any role outside the user's own
 * role plus additionalRoles, so a switched role can never exceed what they were given. That makes
 * it safe to let EITHER role count as management — and necessary, because the opposite reading
 * locks the wrong people out. An admin looking at the system as sales usually has no employeeId at
 * all, so deciding from the switched role alone would refuse them their own management records,
 * which on these screens is almost everyone who uses the feature.
 */
export const actorOf = (req: ReqUser): AttachActor => {
  const permanent = req.user.role ?? 'sales';
  const active = req.user.activeRole ?? permanent;
  return {
    userId: req.user.id,
    role: isAttachManager(permanent) ? permanent : active,
    employeeId: req.user.employeeId,
    permanentRole: permanent,
    activeRole: active,
  };
};

const entityOf = (v: string) => {
  if (!isAttachable(v)) throw new BadRequestException(`Files cannot be attached to "${v}"`);
  return v;
};

@Controller('attachments')
@UseGuards(JwtAuthGuard)
export class AttachmentsController {
  constructor(private readonly svc: AttachmentsService) {}

  /**
   * Customer documents past the two-year retention period (A11). Reports only — deleting one is
   * still `DELETE file/:id`, done by a person, with the same checks and audit trail as any other
   * removal. Declared ABOVE `:entity/:id` so "retention" is never read as an entity name.
   */
  @Get('retention/overdue')
  retentionOverdue(@Req() req: ReqUser) {
    return this.svc.retentionOverdue(actorOf(req));
  }

  /**
   * Auth-gated proxy — the stored path is never handed out, so a file cannot be guessed at.
   *
   * MUST stay above `@Get(':entity/:id')`, like `retention/overdue`. It was declared below it from
   * 2026-10-02 to 2026-11-20, so `GET file/abc` went to `list()` with entity "file" and every Open
   * in the shared Attachments component answered 400 `Files cannot be attached to "file"`.
   */
  @Get('file/:id')
  async download(@Req() req: ReqUser, @Param('id') id: string, @Res() res: Response) {
    const { buffer, contentType, name } = await this.svc.download(actorOf(req), id);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(name)}"`);
    res.send(buffer);
  }

  /**
   * The same file on more records of its kind - for the plans one "Create Visit Plans" made
   * (2026-12-12). Three segments, so `POST :entity/:id` (the upload) can never take it.
   * `entity` names another kind to copy onto - only a promotion template's files onto promotions
   * (2026-12-15, COPY_INTO); left out, the copies are of the file's own kind as before.
   */
  @Post('file/:id/copy')
  copy(@Req() req: ReqUser, @Param('id') id: string, @Body() body: { entityIds?: unknown; entity?: unknown }) {
    const into = body?.entity == null || body.entity === '' ? undefined : entityOf(String(body.entity));
    return this.svc.copyTo(actorOf(req), id, body?.entityIds, into);
  }

  /** Kept beside the download. No DELETE `:entity/:id` exists, so this one was never shadowed. */
  @Delete('file/:id')
  remove(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.remove(actorOf(req), id);
  }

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
}
