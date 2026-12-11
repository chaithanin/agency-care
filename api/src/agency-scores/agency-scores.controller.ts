import { BadRequestException, Controller, Get, Post, Patch, Delete, Body, Param, Query, Req, UseGuards, Optional } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { BulkCalculateDto, CreateAgencyScoreDto, UpdateAgencyScoreDto } from './agency-scores.dto';
import { AuditService } from '../audit/audit.service';
import { changedFields } from '../audit/audit-changes';
import { AgencyScoresService } from './agency-scores.service';
import { isMasterRecordKind } from '../agency/agency-master.rules';
import { readMasterPeriod } from '../agency/master-period.rules';

/** The fields a person edits on a score - what a History entry may name. */
const SCORE_FIELDS = ['visitScore', 'salesScore', 'growthScore', 'riskScore', 'overallScore', 'grade', 'notes'] as const;

interface ReqUser { user: { id: string } }

/**
 * Agencies → Scores (Agency Report, Score Ranking, Score List).
 *
 * Management only (owner, 2026-12-10). Every agency's figures side by side, as on the All Agencies
 * list, which the owner made management's ("this data base is only for admin user, its restricted
 * for staff to see this page as its confidential"): the same three roles as
 * `GET /agencies/master-stats`, whose figures this reads. Until now the controller had no @Roles at
 * all, so any signed-in account could read the whole report or recalculate every agency's grade.
 * A seller still sees each of their own agencies' figures on its page.
 */
@Controller('agency-scores')
@UseGuards(JwtAuthGuard)
@Roles('manager', 'super_admin', 'admin')
export class AgencyScoresController {
  constructor(
    private readonly db: PrismaService,
    private readonly scores: AgencyScoresService,
    // History drawer (owner, 2026-12-01). Optional so a bare test can build the controller.
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** One History row per staff write. Fire-and-forget: the score is saved whatever the log does. */
  private audited(userId: string | undefined, action: 'create' | 'update' | 'delete', id: string | undefined, meta: Record<string, unknown>) {
    if (!userId) return;
    void this.audit?.log(userId, action, 'agency_score', id, meta)?.catch(() => {});
  }

  /**
   * The three tabs' rows: every agency's figures for the period, its score and grade (worked out on
   * read - nothing is stored), the seller totals and the findings. `?years=2025,2026`, or
   * `?from=&to=`, or neither for all years.
   */
  @Get('overview')
  overview(@Query('from') from?: string, @Query('to') to?: string, @Query('years') years?: string) {
    return this.scores.overview(readMasterPeriod({ from, to, years }));
  }

  /** The records behind one number of one agency, for the same period - with who did each. */
  @Get('records')
  records(
    @Query('agencyId') agencyId?: string,
    @Query('kind') kind?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('years') years?: string,
  ) {
    if (!agencyId) throw new BadRequestException('Which agency?');
    if (!isMasterRecordKind(kind)) throw new BadRequestException('Ask for visits, calls, customers, units or visitedUs.');
    return this.scores.records(agencyId, kind, readMasterPeriod({ from, to, years }));
  }

  /** The saved monthly scores - what AI Health and AI Risk read. */
  @Get()
  findAll(@Query('agencyId') agencyId?: string, @Query('year') year?: string, @Query('month') month?: string) {
    return this.db.agencyScore.findMany({
      where: {
        ...(agencyId ? { agencyId } : {}),
        ...(year ? { year: Number(year) } : {}),
        ...(month ? { month: Number(month) } : {}),
      },
      include: { agency: { select: { id: true, name: true, code: true } }, createdBy: { select: { id: true, name: true } } },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
  }

  @Post()
  async create(@Req() req: ReqUser, @Body() dto: CreateAgencyScoreDto) {
    const row = await this.db.agencyScore.create({ data: { ...dto, createdById: req.user.id } });
    this.audited(req.user?.id, 'create', row?.id, {
      after: { agencyId: dto.agencyId, period: `${dto.year}-${String(dto.month).padStart(2, '0')}`, overallScore: dto.overallScore ?? null, grade: dto.grade ?? null },
    });
    return row;
  }

  /**
   * Save one month's scores for every active agency (2026-12-10: was "AI Calculate", which counted
   * visit plans only - ten points a plan, any status - so SALES, GROWTH and RISK were never filled).
   * Now the page's own rule (agency-score.rules) on the master figures for that month.
   */
  @Post('bulk-calculate')
  async bulkCalculate(@Req() req: ReqUser, @Body() body: BulkCalculateDto) {
    const { month, year } = body;
    const result = await this.scores.saveMonth(month, year, req.user.id);
    // One row for the whole run - the period and how many agencies it scored.
    this.audited(req.user?.id, 'update', undefined, {
      via: 'bulk_calculate', period: `${year}-${String(month).padStart(2, '0')}`, calculated: result.calculated,
    });
    return result;
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateAgencyScoreDto, @Req() req?: ReqUser) {
    const before = req?.user?.id ? await this.db.agencyScore.findUnique({ where: { id } }).catch(() => null) : null;
    const row = await this.db.agencyScore.update({ where: { id }, data: dto });
    this.audited(req?.user?.id, 'update', id, changedFields(before as Record<string, unknown> | null, { ...dto }, SCORE_FIELDS));
    return row;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req?: ReqUser) {
    const row = await this.db.agencyScore.delete({ where: { id } });
    this.audited(req?.user?.id, 'delete', id, {
      before: { agencyId: row?.agencyId, period: row ? `${row.year}-${String(row.month).padStart(2, '0')}` : null, grade: row?.grade ?? null },
    });
    return row;
  }
}
