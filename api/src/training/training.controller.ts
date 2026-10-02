import {
  Controller, Get, Post, Patch, Delete, Body, Param, Query, Req, UseGuards,
  UseInterceptors, UploadedFile, BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';

interface ReqUser { user: { id: string; activeRole?: string; role?: string; employeeId?: string } }

interface TrainingDto {
  employeeId: string; trainingName: string; description?: string;
  trainingDate: string; hours?: number; score?: number; passed?: boolean;
  certificate?: string; notes?: string;
  trainerId?: string; trainerName?: string;
  participantIds?: string[]; tags?: string[];
  attachments?: Array<{ name: string; url: string; type?: string; size?: number }>;
}

const day = (v?: string) => {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const d = new Date(`${v}T00:00:00.000Z`);
  return isNaN(d.getTime()) ? undefined : d;
};

@Controller('training')
@UseGuards(JwtAuthGuard)
@Roles('admin', 'closer') // ข้อมูลอบรม = เฉพาะ admin/closer (+ manager/super_admin)
export class TrainingController {
  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageService,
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
    const f = day(from);
    const t = day(to);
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
  create(@Req() req: ReqUser, @Body() dto: TrainingDto) {
    return this.db.trainingRecord.create({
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
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: Record<string, unknown>) {
    const data = { ...dto };
    if (data.trainingDate) data.trainingDate = new Date(data.trainingDate as string);
    return this.db.trainingRecord.update({ where: { id }, data });
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.db.trainingRecord.delete({ where: { id } });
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
