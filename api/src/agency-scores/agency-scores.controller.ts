import { BadRequestException, Controller, ForbiddenException, Get, Post, Patch, Delete, Body, Param, Query, Req, UseGuards, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { CurrentUser, JwtAuthGuard, Roles } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { WorkVisibilityService } from '../common/work-visibility';
import { CustomerSightService, NOT_YOUR_CUSTOMER, agencySightWhere } from '../common/customer-sight';
import type { RequestUser } from '../common/current-user.decorator';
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
 * Who may read the Scores page and change scores: management only (owner, 2026-12-10). The writes
 * had no role check at all, so any signed-in account could create, edit, delete or recalculate every
 * agency's score; the reads are every agency's figures side by side, which the owner called
 * confidential ("this data base is only for admin user, its restricted for staff to see this page").
 */
const SCORE_ROLES = ['manager', 'super_admin', 'admin'] as const;

/**
 * Agencies → Scores (Agency Report, Score Ranking, Score List).
 *
 * Management only: the same three roles as `GET /agencies/master-stats`, whose figures this reads.
 * A seller still sees each of their own agencies' figures on its page.
 *
 * Every read is also the caller's sight (owner, 2026-12-10: "every seller can only see this customer
 * and agency list", common/customer-sight.ts). For the three roles above that is every agency, at no
 * cost; it is kept so that opening this controller to anybody else could never show them an agency
 * outside their sight.
 */
@Controller('agency-scores')
@UseGuards(JwtAuthGuard)
@Roles(...SCORE_ROLES)
export class AgencyScoresController {
  constructor(
    private readonly db: PrismaService,
    private readonly scores: AgencyScoresService,
    // History drawer (owner, 2026-12-01). Optional so a bare test can build the controller.
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** Built here rather than injected, so a test that constructs this controller by hand still can. */
  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= new CustomerSightService(this.db, new WorkVisibilityService(this.db)));
  }

  /** The agencies in this person's sight, as a `where`; `null` = every agency. */
  private async scope(user: RequestUser | undefined): Promise<Prisma.AgencyWhereInput | null> {
    if (!user) return null;
    return agencySightWhere(await this.sight.sightFor(user));
  }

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
  async overview(@CurrentUser() user: RequestUser, @Query('from') from?: string, @Query('to') to?: string, @Query('years') years?: string) {
    const period = readMasterPeriod({ from, to, years });
    return this.scores.overview(period, new Date(), await this.scope(user));
  }

  /**
   * The records behind one number of one agency, for the same period - with who did each.
   * `agencyId=all` is a total at the top of the page: every agency's records, each naming its agency
   * (owner, 2026-12-15: "all this should be interactive").
   */
  @Get('records')
  async records(
    @CurrentUser() user: RequestUser,
    @Query('agencyId') agencyId?: string,
    @Query('kind') kind?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('years') years?: string,
  ) {
    if (!agencyId) throw new BadRequestException('Which agency?');
    if (!isMasterRecordKind(kind)) throw new BadRequestException('Ask for visits, calls, customers, units or visitedUs.');
    const period = readMasterPeriod({ from, to, years });
    if (agencyId === 'all') return this.scores.allRecords(kind, period, await this.scope(user));
    if (user) await this.sight.assertAgency(user, agencyId);
    return this.scores.records(agencyId, kind, period);
  }

  /**
   * The history of the customer or the deal behind a record, by seller and closer (owner, 2026-12-15:
   * "the activity history by seller and closer ... so a manager can see what happened on the deal").
   * The customer must be in the caller's sight, as everywhere; for management that is every customer.
   */
  @Get('history')
  async history(@CurrentUser() user: RequestUser, @Query('customerId') customerId?: string, @Query('dealId') dealId?: string) {
    if (!customerId && !dealId) throw new BadRequestException('Which customer or deal?');
    const answer = await this.scores.history(user, { customerId, dealId });
    if (user && answer.customer && !(await this.sight.canSeeLead(user, answer.customer.id))) throw new ForbiddenException(NOT_YOUR_CUSTOMER);
    // a deal with no customer goes by its agency; with neither, only by somebody who sees everything
    if (user && !answer.customer) await this.sight.assertAgency(user, answer.agencyId ?? '');
    return answer;
  }

  /** The saved monthly scores - what AI Health and AI Risk read. */
  @Get()
  async findAll(@CurrentUser() user: RequestUser, @Query('agencyId') agencyId?: string, @Query('year') year?: string, @Query('month') month?: string) {
    const scoped = await this.scope(user);
    return this.db.agencyScore.findMany({
      where: {
        ...(agencyId ? { agencyId } : {}),
        ...(year ? { year: Number(year) } : {}),
        ...(month ? { month: Number(month) } : {}),
        ...(scoped ? { agency: scoped } : {}),
      },
      include: { agency: { select: { id: true, name: true, code: true } }, createdBy: { select: { id: true, name: true } } },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
  }

  @Roles(...SCORE_ROLES)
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
   * Now the page's own rule (agency-score.rules) on the master figures for that month. AI Center's
   * "Save the month's scores" button calls this; AI Health and AI Risk read what it saves.
   */
  @Roles(...SCORE_ROLES)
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

  @Roles(...SCORE_ROLES)
  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateAgencyScoreDto, @Req() req?: ReqUser) {
    const before = req?.user?.id ? await this.db.agencyScore.findUnique({ where: { id } }).catch(() => null) : null;
    const row = await this.db.agencyScore.update({ where: { id }, data: dto });
    this.audited(req?.user?.id, 'update', id, changedFields(before as Record<string, unknown> | null, { ...dto }, SCORE_FIELDS));
    return row;
  }

  @Roles(...SCORE_ROLES)
  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req?: ReqUser) {
    const row = await this.db.agencyScore.delete({ where: { id } });
    this.audited(req?.user?.id, 'delete', id, {
      before: { agencyId: row?.agencyId, period: row ? `${row.year}-${String(row.month).padStart(2, '0')}` : null, grade: row?.grade ?? null },
    });
    return row;
  }
}
