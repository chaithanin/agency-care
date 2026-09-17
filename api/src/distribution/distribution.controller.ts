import {
  BadRequestException, Body, Controller, Get, Param, Post, Query, Res,
  UploadedFiles, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { StorageService } from '../storage/storage.service';
import { DistributionService } from './distribution.service';

/**
 * Brochure Distribution (module 4). Recording a distribution is one multipart
 * request: the fields plus one or more evidence files. There is intentionally
 * NO endpoint that deletes an evidence file or a distribution — evidence is
 * permanent.
 */
@UseGuards(JwtAuthGuard)
@Controller('distributions')
export class DistributionController {
  constructor(
    private readonly svc: DistributionService,
    private readonly storage: StorageService,
  ) {}

  @Get()
  list(@Query('agencyId') agencyId?: string, @Query('itemId') itemId?: string) {
    return this.svc.list({ agencyId, itemId });
  }

  @Post()
  @UseInterceptors(FilesInterceptor('files', 10, { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  async create(
    @CurrentUser() user: RequestUser,
    @UploadedFiles() files: Express.Multer.File[],
    @Body() body: { agencyId: string; project?: string; itemId: string; locationId: string; qty: string; deliveredBy?: string; receivedBy?: string; note?: string; distributedAt?: string },
  ) {
    if (!files?.length) throw new BadRequestException('At least one evidence file is required');
    const actor = await this.svc.actorOf(user);
    return this.svc.create(actor, { ...body, qty: Number(body.qty) },
      files.map((f) => ({ buffer: f.buffer, originalname: f.originalname, mimetype: f.mimetype, size: f.size })));
  }

  /** Download one evidence file — proxied through the backend, never a public URL. */
  @Get(':id/files/:fileId')
  async download(@Param('id') id: string, @Param('fileId') fileId: string, @Res() res: Response) {
    const { path, name } = await this.svc.fileFor(id, fileId);
    const { buffer, contentType } = await this.storage.getPrivate(path);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(name)}"`);
    res.send(buffer);
  }
}
