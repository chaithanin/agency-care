import {
  BadRequestException, Body, Controller, ForbiddenException, Get, Param, Post, Query, Res,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { VisitRecordsService } from './visit-records.service';
import { OfficeVisitService } from './office-visit.service';
import { StorageService } from '../storage/storage.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { asciiFileName } from './visit-fields.rules';
import { EXPORT_REFUSAL, mayExport } from '../common/export-access';

/**
 * Phase 4 · Visit — the combined record set, the computed Last Visit, and photo access.
 *
 * A prefix of its own (`visit-records`), so neither `office-visits` nor the existing `visits`
 * controller can shadow it and neither has to change.
 */
@Controller('visit-records')
export class VisitRecordsController {
  constructor(
    private readonly records: VisitRecordsService,
    private readonly visits: OfficeVisitService,
    private readonly storage: StorageService,
  ) {}

  /** Office visits, with planned visits folded in. Read only — nothing here writes. */
  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('search') search?: string,
    @Query('visitType') visitType?: string,
    @Query('saleId') saleId?: string,
    @Query('agencyId') agencyId?: string,
    @Query('projectId') projectId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('includePlanned') includePlanned?: string,
    @Query('limit') limit?: string,
  ) {
    return this.records.list(user, { search, visitType, saleId, agencyId, projectId, from, to, includePlanned, limit });
  }

  /** MAX(office_visits.visit_at, visit_checkins.checkin_at) — computed, never typed in. */
  @Get('agency/:agencyId/last-visit')
  lastVisit(@CurrentUser() user: RequestUser, @Param('agencyId') agencyId: string) {
    return this.records.lastVisit(agencyId, user);
  }

  /**
   * A photo or attachment for a visit, stored PRIVATELY: the object path is returned, never a
   * public URL, and the file is only ever served back through the endpoint below. The name is
   * reduced to ASCII first — non-ASCII names have broken the Cloud Run build before.
   */
  @Post('photos')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  async uploadPrivate(@UploadedFile() file: Express.Multer.File, @Body() body: { caption?: string }) {
    if (!file) throw new BadRequestException('Please attach a photo.');
    const name = asciiFileName(file.originalname, 'photo');
    if (!this.storage.privateReady) {
      // saying so beats writing to container disk and losing the file on the next deploy
      throw new BadRequestException('Private file storage is not configured on this server, so the photo was not saved.');
    }
    const { path } = await this.storage.savePrivate(
      { buffer: file.buffer, originalname: name, mimetype: file.mimetype },
      'visit-photos',
    );
    return { path, name, type: file.mimetype, size: file.size, caption: body?.caption ?? null };
  }

  /**
   * Put a photo stored by `POST photos` onto an office visit — the Visits page's "Add photo"
   * (2026-12-12). Only someone who may edit the visit, and only a photo: see OfficeVisitService.attachPhoto.
   */
  @Post(':visitId/photos/attach')
  attachPhoto(@CurrentUser() user: RequestUser, @Param('visitId') visitId: string, @Body() body: unknown) {
    return this.visits.attachPhoto(visitId, user, body);
  }

  /**
   * Serve one private photo. The path is checked against the visit that claims it, so a path cannot
   * be guessed from another record, and `download` is refused rather than merely hidden.
   */
  @Get(':visitId/photo')
  async photo(
    @CurrentUser() user: RequestUser,
    @Param('visitId') visitId: string,
    @Query('path') path: string,
    @Query('download') download: string | undefined,
    @Res() res: Response,
  ) {
    if (!path) throw new BadRequestException('Please say which photo.');
    const owned = await this.visits.photoBelongsToVisit(visitId, path);
    if (!owned) throw new BadRequestException('That photo is not on this visit.');
    // seeing the photo stays open; saving it is for Admin accounts only (owner, 2027-01-01)
    if (download === '1' && !mayExport(user)) throw new ForbiddenException(EXPORT_REFUSAL);
    const { buffer, contentType } = await this.storage.getPrivate(path);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader(
      'Content-Disposition',
      download === '1' ? `attachment; filename="${asciiFileName(owned.name ?? 'photo')}"` : 'inline',
    );
    res.send(buffer);
  }
}
