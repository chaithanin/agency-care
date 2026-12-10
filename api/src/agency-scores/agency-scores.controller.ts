import { Controller, Get, Post, Patch, Delete, Body, Param, Query, Req, UseGuards, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { CurrentUser, JwtAuthGuard, Roles } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { WorkVisibilityService } from '../common/work-visibility';
import { CustomerSightService, agencySightWhere } from '../common/customer-sight';
import type { RequestUser } from '../common/current-user.decorator';
import { notReportOnlyWhere } from '../common/reporting-metrics';
import { VenioService } from '../venio/venio.service';
import { BulkCalculateDto, CreateAgencyScoreDto, UpdateAgencyScoreDto } from './agency-scores.dto';
import { AuditService } from '../audit/audit.service';
import { changedFields } from '../audit/audit-changes';

/** The fields a person edits on a score - what a History entry may name. */
const SCORE_FIELDS = ['visitScore', 'salesScore', 'growthScore', 'riskScore', 'overallScore', 'grade', 'notes'] as const;

interface ReqUser { user: { id: string } }

/**
 * Who may change scores: management only (2026-12-10). The writes below had no role check at all,
 * so any signed-in account could create, edit, delete or recalculate every agency's score.
 */
const SCORE_WRITERS = ['manager', 'super_admin', 'admin'] as const;

/**
 * Agency scores and the agency report.
 *
 * Every read is the caller's sight (owner, 2026-12-10: "every seller can only see this customer and
 * agency list"): a manager reads every agency, anybody else the agencies assigned to them, the
 * agencies of their deals, and - for the leader set on a team - the team's (common/customer-sight.ts).
 */
@Controller('agency-scores')
@UseGuards(JwtAuthGuard)
export class AgencyScoresController {
  constructor(
    private readonly db: PrismaService,
    private readonly venio: VenioService,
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

  @Roles(...SCORE_WRITERS)
  @Post()
  async create(@Req() req: ReqUser, @Body() dto: CreateAgencyScoreDto) {
    const row = await this.db.agencyScore.create({ data: { ...dto, createdById: req.user.id } });
    this.audited(req.user?.id, 'create', row?.id, {
      after: { agencyId: dto.agencyId, period: `${dto.year}-${String(dto.month).padStart(2, '0')}`, overallScore: dto.overallScore ?? null, grade: dto.grade ?? null },
    });
    return row;
  }

  @Roles(...SCORE_WRITERS)
  @Post('bulk-calculate')
  async bulkCalculate(@Req() req: ReqUser, @Body() body: BulkCalculateDto) {
    const { month, year } = body;
    const agencies = await this.db.agency.findMany({ where: { status: 'active' } });
    const results = [];

    for (const agency of agencies) {
      // count visits within THIS month only (gte start-of-month, lt start-of-next-month)
      const monthStart = new Date(Date.UTC(year, month - 1, 1));
      const monthEnd = new Date(Date.UTC(year, month, 1));
      const visitCount = await this.db.visitPlan.count({
        where: { agencyId: agency.id, planDate: { gte: monthStart, lt: monthEnd }, ...notReportOnlyWhere() },
      });
      const visitScore = Math.min(100, visitCount * 10);
      const overallScore = visitScore;
      const grade = overallScore >= 80 ? 'A' : overallScore >= 60 ? 'B' : overallScore >= 40 ? 'C' : 'D';

      const result = await this.db.agencyScore.upsert({
        where: { agencyId_year_month: { agencyId: agency.id, year, month } },
        create: { agencyId: agency.id, month, year, visitScore, overallScore, grade, createdById: req.user.id },
        update: { visitScore, overallScore, grade },
      });
      results.push(result);
    }
    // One row for the whole run - the period and how many agencies it scored.
    this.audited(req.user?.id, 'update', undefined, {
      via: 'bulk_calculate', period: `${year}-${String(month).padStart(2, '0')}`, calculated: results.length,
    });
    return { calculated: results.length, results };
  }

  @Roles(...SCORE_WRITERS)
  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateAgencyScoreDto, @Req() req?: ReqUser) {
    const before = req?.user?.id ? await this.db.agencyScore.findUnique({ where: { id } }).catch(() => null) : null;
    const row = await this.db.agencyScore.update({ where: { id }, data: dto });
    this.audited(req?.user?.id, 'update', id, changedFields(before as Record<string, unknown> | null, { ...dto }, SCORE_FIELDS));
    return row;
  }

  @Roles(...SCORE_WRITERS)
  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req?: ReqUser) {
    const row = await this.db.agencyScore.delete({ where: { id } });
    this.audited(req?.user?.id, 'delete', id, {
      before: { agencyId: row?.agencyId, period: row ? `${row.year}-${String(row.month).padStart(2, '0')}` : null, grade: row?.grade ?? null },
    });
    return row;
  }

  // ── รายงานเอเจนซี่แบบรวม (เยี่ยม, พาลูกค้ามา, เซลล์ที่ดูแล, ผู้จัดการ, สัญชาติ, โครงการ, paid ads, คอมมิชชั่น, report ล่าสุด) ──
  @Get('report')
  async report(@CurrentUser() user: RequestUser) {
    // The rows are the caller's sight; the grouped counts below are joined onto those rows only.
    const scoped = await this.scope(user);
    const [agencies, assignments, visitGroups, apptGroups, commGroups, visitReports, meetingReports, recentReports, dealAgg] = await Promise.all([
      this.db.agency.findMany({
        where: scoped ? { AND: [{ status: 'active' }, scoped] } : { status: 'active' },
        select: {
          id: true, code: true, name: true, nationality: true, level: true, tier: true,
          province: true, zone: true, managerName: true, ownerName: true, phone: true,
          email: true, website: true, paidAds: true, sellsOurProjects: true,
          advertisesOurProjects: true, mainProjects: true, tags: true,
        },
        orderBy: { code: 'asc' },
      }),
      this.db.agencyAssignment.findMany({
        where: { isActive: true },
        select: { agencyId: true, employee: { select: { name: true, code: true, position: true } } },
      }),
      this.db.visitPlan.groupBy({ by: ['agencyId'], where: notReportOnlyWhere(), _count: { _all: true } }),
      this.db.appointment.groupBy({ by: ['agencyId'], where: { deletedAt: null }, _count: { _all: true } }),
      this.db.agencyCommission.groupBy({ by: ['agencyId'], _sum: { amount: true } }),
      this.db.visitReport.findMany({ where: { OR: [{ newLeads: { gt: 0 } }, { visitType: 'agency_brings_client' }] }, select: { newLeads: true, visitType: true, visitPlan: { select: { agencyId: true } } } }),
      this.db.meetingReport.findMany({ where: { newLeads: { gt: 0 } }, select: { newLeads: true, appointment: { select: { agencyId: true } } } }),
      this.db.visitReport.findMany({
        where: { summary: { not: null } },
        select: { summary: true, createdAt: true, visitPlan: { select: { agencyId: true } } },
        orderBy: { createdAt: 'desc' },
        take: 4000,
      }),
      // Venio deal value/count per agency code (deal.customer = the referring agency)
      this.venio.dealAggByAgencyCode(),
    ]);

    const sellerBy = new Map<string, { seller: string; sellerCode: string }[]>();
    for (const a of assignments) {
      const arr = sellerBy.get(a.agencyId) ?? [];
      arr.push({ seller: a.employee?.name ?? '', sellerCode: a.employee?.code ?? '' });
      sellerBy.set(a.agencyId, arr);
    }
    const visitCount = new Map(visitGroups.map((g) => [g.agencyId, g._count._all]));
    const apptCount = new Map(apptGroups.map((g) => [g.agencyId, g._count._all]));
    const commSum = new Map(commGroups.map((g) => [g.agencyId, Number(g._sum.amount ?? 0)]));
    const leadsBy = new Map<string, number>();
    // "customers brought" = leads entered, OR at least 1 when the visit is flagged agency_brings_client
    for (const r of visitReports) { const id = r.visitPlan?.agencyId; if (id) { const n = (r.newLeads ?? 0) || (r.visitType === 'agency_brings_client' ? 1 : 0); leadsBy.set(id, (leadsBy.get(id) ?? 0) + n); } }
    for (const r of meetingReports) { const id = r.appointment?.agencyId; if (id) leadsBy.set(id, (leadsBy.get(id) ?? 0) + (r.newLeads ?? 0)); }
    const lastReportBy = new Map<string, { summary: string; date: Date }>();
    for (const r of recentReports) { const id = r.visitPlan?.agencyId; if (id && !lastReportBy.has(id) && r.summary) lastReportBy.set(id, { summary: r.summary, date: r.createdAt }); }

    return agencies.map((a) => {
      const sellers = sellerBy.get(a.id) ?? [];
      const last = lastReportBy.get(a.id);
      const deal = dealAgg.get(a.code) ?? { value: 0, count: 0 };
      return {
        id: a.id, code: a.code, name: a.name,
        nationality: a.nationality ?? '',
        level: a.level, tier: a.tier, province: a.province ?? '', zone: a.zone ?? '',
        assignedSellers: sellers.filter((s) => s.seller).map((s) => s.seller),
        agencyManager: a.managerName ?? '',
        owner: a.ownerName ?? '',
        phone: a.phone ?? '', email: a.email ?? '', website: a.website ?? '',
        weVisited: visitCount.get(a.id) ?? 0,          // เราไปเยี่ยมเขา
        agencyVisitedUs: apptCount.get(a.id) ?? 0,     // เขามาหาเรา (นัดโชว์รูม)
        customersBrought: leadsBy.get(a.id) ?? 0,      // พาลูกค้ามากี่ราย
        projectsSold: a.mainProjects ?? [],
        paidAds: a.paidAds === true,
        sellsOurProjects: a.sellsOurProjects === true,
        advertisesOurProjects: a.advertisesOurProjects === true,
        commissionTotal: commSum.get(a.id) ?? 0,
        dealValue: deal.value,   // total Venio deal value brought by this agency
        dealCount: deal.count,   // number of Venio deals
        tags: a.tags ?? '',
        lastReport: last?.summary ?? '',
        lastReportDate: last?.date ?? null,
      };
    });
  }

  @Get('leaderboard')
  async leaderboard(@CurrentUser() user: RequestUser, @Query('year') year?: string, @Query('month') month?: string) {
    const scoped = await this.scope(user);
    const scores = await this.db.agencyScore.findMany({
      where: {
        ...(year ? { year: Number(year) } : {}),
        ...(month ? { month: Number(month) } : {}),
        ...(scoped ? { agency: scoped } : {}),
      },
      include: { agency: { select: { id: true, name: true, code: true, level: true } } },
      orderBy: { overallScore: 'desc' },
      take: 20,
    });
    return scores;
  }
}
