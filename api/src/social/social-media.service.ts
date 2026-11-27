import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { AuditService } from '../audit/audit.service';
import { mediaProblem, mediaUrl, sniffMedia } from './social-media.rules';

/**
 * Social media files in the PRIVATE bucket (2026-11-27, phase 0). A file is read back only through
 * GET /social/media/:id, which carries the same role check as the rest of /social.
 */
@Injectable()
export class SocialMediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  async upload(file: Express.Multer.File | undefined, userId: string) {
    if (!file) throw new BadRequestException('A file is required.');
    const s = sniffMedia(file.buffer);
    const problem = mediaProblem(file.size, s);
    if (problem) throw new BadRequestException(problem);
    const name = (file.originalname || `upload.${s!.ext}`).replace(/[\\/]/g, '_').slice(0, 200);
    const { path } = await this.storage.savePrivate({ buffer: file.buffer, originalname: name, mimetype: s!.mime }, 'social');
    const row = await this.prisma.socialMediaFile.create({
      data: { path, name, mime: s!.mime, kind: s!.kind, size: file.size, uploadedById: userId },
    });
    this.audit.log(userId, 'create', 'social_media_file', row.id, { name, mime: s!.mime, size: file.size });
    return { id: row.id, url: mediaUrl(row.id), mime: s!.mime, kind: s!.kind, name, size: file.size };
  }

  async read(id: string) {
    const row = await this.prisma.socialMediaFile.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('File not found');
    const { buffer } = await this.storage.getPrivate(row.path);
    return { buffer, mime: row.mime, name: row.name };
  }
}
