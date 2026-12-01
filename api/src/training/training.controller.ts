import {
  Controller, Get, Post, Patch, Delete, Body, Param, Query, Req, UseGuards,
  UseInterceptors, UploadedFile, BadRequestException, Optional,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { parseDayUTC } from '../common/day-range';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditSnapshot, recordAudit } from '../audit/audit-changes';

/** Audit entity for a training record - the History drawer on /training (owner, 2026-12-01). */
export const TRAINING_RECORD_ENTITY = 'training_record';
/** Fields an edit is compared on; long text and the attachment list are named, never copied. */
const TRAINING_FIELDS = [
  'employeeId', 'trainingName', 'description', 'trainingDate', 'hours', 'score', 'passed', 'certificate',
  'notes', 'trainerId', 'trainerName', 'participantIds', 'tags', 'attachments',
];

interface ReqUser { user: { id: string; activeRole?: string; role?: string; employeeId?: string } }

interface TrainingDto {
  employeeId: string; trainingName: string; description?: string;
  trainingDate: string; hours?: number; score?: number; passed?: boolean;
  certificate?: string; notes?: string;
  trainerId?: string; trainerName?: string;
  participantIds?: string[]; tags?: string[];
  attachments?: Array<{ name: string; url: string; type?: string; size?: number }>;
}



@Controller('training')
@UseGuards(JwtAuthGuard)
@Roles('admin', 'closer') // ข้อมูลอบรม = เฉพาะ admin/closer (+ manager/super_admin)
export class TrainingController {
  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  @Get()
  findAll(
    @Query('employeeId') employeeId?: string,
    @Query('year') year?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    // A from/to range wins over the year (owner, 2026-10-02 — the year was the only choice).
    // `to` counts in full; half a range still narrows, an unreadable date is ignored.
    const f = parseDayUTC(from);
    const t = parseDayUTC(to);
    const window = (f || t)
      ? { trainingDate: { ...(f ? { gte: f } : {}), ...(t ? { lt: new Date(t.getTime() + 86400000) } : {}) } }
      : (year ? { trainingDate: { gte: new Date(`${year}-01-01`), lte: new Date(`${year}-12-31`) } } : {});
    return this.db.trainingRecord.findMany({
      where: {
        ...(employeeId ? { employeeId } : {}),
        ...window,
      },
      include: { employee: { select: { id: true, name: true, code: true } }, createdBy: { select: { id: true, name: true } } },
      orderBy: { trainingDate: 'desc' },
    });
  }

  @Post()
  async create(@Req() req: ReqUser, @Body() dto: TrainingDto) {
    const row = await this.db.trainingRecord.create({
      data: {
        employeeId: dto.employeeId,
        trainingName: dto.trainingName,
        description: dto.description,
        trainingDate: new Date(dto.trainingDate),
        hours: dto.hours,
        score: dto.score,
        passed: dto.passed ?? false,
        certificate: dto.certificate,
        notes: dto.notes,
        trainerId: dto.trainerId || null,
        trainerName: dto.trainerName || null,
        participantIds: dto.participantIds ?? [],
        tags: dto.tags ?? [],
        attachments: (dto.attachments ?? []) as object,
        createdById: req.user.id,
      },
    });
    recordAudit(this.audit, req.user.id, 'create', TRAINING_RECORD_ENTITY, row.id, {
      after: { name: row.trainingName, ...auditSnapshot(row, ['employeeId', 'trainingDate', 'hours', 'score', 'passed']) },
    });
    return row;
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: Record<string, unknown>, @Req() req?: ReqUser) {
    const data = { ...dto };
    if (data.trainingDate) data.trainingDate = new Date(data.trainingDate as string);
    const before = this.audit ? await this.db.trainingRecord.findUnique({ where: { id } }) : null;
    const row = await this.db.trainingRecord.update({ where: { id }, data });
    const changes = auditChanges(before as never, row as never, TRAINING_FIELDS.filter((f) => f in data), { name: row.trainingName });
    if (changes.changes.length) recordAudit(this.audit, req?.user?.id, 'update', TRAINING_RECORD_ENTITY, id, changes);
    return row;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req?: ReqUser) {
    const row = await this.db.trainingRecord.delete({ where: { id } });
    recordAudit(this.audit, req?.user?.id, 'delete', TRAINING_RECORD_ENTITY, id, {
      before: { name: row.trainingName, ...auditSnapshot(row, ['employeeId', 'trainingDate']) },
    });
    return row;
  }

  // ── อัปโหลดไฟล์/รูปแนบการอบรม ──
  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 15 * 1024 * 1024 },
    }),
  )
  async upload(@UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Please attach a file');
    const url = await this.storage.save(file, 'training');
    return { name: file.originalname, url, type: file.mimetype, size: file.size };
  }

  // ── นำเข้าหลายรายการพร้อมกัน (จาก CSV) ──
  @Post('import')
  async importBulk(@Req() req: ReqUser, @Body() body: { rows: TrainingDto[] }) {
    const rows = body?.rows ?? [];
    let created = 0;
    for (const r of rows) {
      if (!r.employeeId || !r.trainingName || !r.trainingDate) continue;
      try {
        await this.db.trainingRecord.create({
          data: {
            employeeId: r.employeeId,
            trainingName: r.trainingName,
            description: r.description,
            trainingDate: new Date(r.trainingDate),
            hours: r.hours != null ? Number(r.hours) : null,
            score: r.score != null ? Number(r.score) : null,
            passed: r.passed ?? false,
            notes: r.notes,
            trainerName: r.trainerName || null,
            tags: r.tags ?? [],
            participantIds: r.participantIds ?? [],
            createdById: req.user.id,
          },
        });
        created++;
      } catch { /* ข้ามแถวที่ผิด */ }
    }
    // One row for the whole import, with the counts - not one per training record.
    if (created) {
      recordAudit(this.audit, req.user.id, 'create', TRAINING_RECORD_ENTITY, undefined, {
        via: 'import', note: `imported ${created} of ${rows.length} rows`, after: { created, total: rows.length },
      });
    }
    return { created, total: rows.length };
  }

  @Get('summary/:employeeId')
  async summary(@Param('employeeId') employeeId: string) {
    const records = await this.db.trainingRecord.findMany({ where: { employeeId } });
    const total = records.length;
    const passed = records.filter(r => r.passed).length;
    const totalHours = records.reduce((s, r) => s + (r.hours ?? 0), 0);
    const avgScore = total ? Math.round(records.reduce((s, r) => s + (r.score ?? 0), 0) / total) : 0;
    return { total, passed, totalHours, avgScore, records };
  }
}
