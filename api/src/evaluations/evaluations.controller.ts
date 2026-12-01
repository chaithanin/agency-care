import { Controller, Get, Post, Patch, Delete, Body, Param, Query, Req, UseGuards, Optional } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { CreateEvaluationDto, UpdateEvaluationDto } from './evaluations.dto';
import { AuditService } from '../audit/audit.service';
import { auditChanges, recordAudit } from '../audit/audit-changes';

interface ReqUser { user: { id: string; activeRole?: string; role?: string } }

/**
 * Audit entity for the History drawer on /evaluations (owner, 2026-12-01).
 *
 * A performance review is personal, so its row says WHOSE review (employee id), which month, and
 * which fields were edited - never the scores or the written strengths/improvements/goals.
 */
export const EVALUATION_ENTITY = 'employee_evaluation';
const EVALUATION_FIELDS = ['kpiScore', 'behaviorScore', 'overallScore', 'grade', 'strengths', 'improvements', 'goals'];
const periodOf = (e: { month?: number | null; year?: number | null }) => `${String(e.month ?? '').padStart(2, '0')}/${e.year ?? ''}`;

@Controller('evaluations')
@UseGuards(JwtAuthGuard)
@Roles('admin', 'closer') // ประเมินผล = เฉพาะ admin/closer (+ manager/super_admin) — sales เข้าไม่ได้
export class EvaluationsController {
  constructor(private readonly db: PrismaService, @Optional() private readonly audit?: AuditService) {}

  @Get()
  findAll(@Query('employeeId') employeeId?: string, @Query('year') year?: string) {
    return this.db.employeeEvaluation.findMany({
      where: {
        ...(employeeId ? { employeeId } : {}),
        ...(year ? { year: Number(year) } : {}),
      },
      include: {
        employee: { select: { id: true, name: true, code: true, position: true } },
        evaluatedBy: { select: { id: true, name: true } },
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
  }

  @Post()
  async create(@Req() req: ReqUser, @Body() dto: CreateEvaluationDto) {
    const row = await this.db.employeeEvaluation.create({
      data: { ...dto, evaluatedById: req.user.id },
    });
    recordAudit(this.audit, req.user.id, 'create', EVALUATION_ENTITY, row.id, {
      after: { name: periodOf(row), employeeId: row.employeeId },
    });
    return row;
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateEvaluationDto, @Req() req?: ReqUser) {
    const before = this.audit ? await this.db.employeeEvaluation.findUnique({ where: { id } }) : null;
    const row = await this.db.employeeEvaluation.update({ where: { id }, data: dto });
    const { changes } = auditChanges(before as never, row as never, EVALUATION_FIELDS.filter((f) => f in (dto ?? {})));
    if (changes.length) {
      recordAudit(this.audit, req?.user?.id, 'update', EVALUATION_ENTITY, id, {
        changes, after: { name: periodOf(row), employeeId: row.employeeId },
      });
    }
    return row;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req?: ReqUser) {
    const row = await this.db.employeeEvaluation.delete({ where: { id } });
    recordAudit(this.audit, req?.user?.id, 'delete', EVALUATION_ENTITY, id, {
      before: { name: periodOf(row), employeeId: row.employeeId },
    });
    return row;
  }

  @Get('trend/:employeeId')
  async trend(@Param('employeeId') employeeId: string) {
    const evals = await this.db.employeeEvaluation.findMany({
      where: { employeeId },
      orderBy: [{ year: 'asc' }, { month: 'asc' }],
    });
    return { trend: evals };
  }
}
