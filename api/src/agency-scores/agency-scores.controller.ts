import { Controller, Get, Post, Patch, Delete, Body, Param, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { VenioService } from '../venio/venio.service';

interface ReqUser { user: { id: string } }

@Controller('agency-scores')
@UseGuards(JwtAuthGuard)
export class AgencyScoresController {
  constructor(
    private readonly db: PrismaService,
    private readonly venio: VenioService,
  ) {}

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
  create(@Req() req: ReqUser, @Body() dto: {
    agencyId: string; month: number; year: number;
    visitScore?: number; salesScore?: number; growthScore?: number; riskScore?: number; overallScore?: number; grade?: string; notes?: string;
  }) {
    return this.db.agencyScore.create({ data: { ...dto, createdById: req.user.id } });
  }

  @Post('bulk-calculate')
  async bulkCalculate(@Req() req: ReqUser, @Body() body: { month: number; year: number }) {
    const { month, year } = body;
    const agencies = await this.db.agency.findMany({ where: { status: 'active' } });
    const results = [];

    for (const agency of agencies) {
      // count visits within THIS month only (gte start-of-month, lt start-of-next-month)
      const monthStart = new Date(Date.UTC(year, month - 1, 1));
      const monthEnd = new Date(Date.UTC(year, month, 1));
      const visitCount = await this.db.visitPlan.count({
        where: { agencyId: agency.id, planDate: { gte: monthStart, lt: monthEnd } },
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
    return { calculated: results.length, results };
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: Record<string, unknown>) {
    return this.db.agencyScore.update({ where: { id }, data: dto });
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.db.agencyScore.delete({ where: { id } });
  }

  // ── รายงานเอเจนซี่แบบรวม (เยี่ยม, พาลูกค้ามา, เซลล์ที่ดูแล, ผู้จัดการ, สัญชาติ, โครงการ, paid ads, คอมมิชชั่น, report ล่าสุด) ──
  @Get('report')
  async report() {
    const [agencies, assignments, visitGroups, apptGroups, commGroups, visitReports, meetingReports, recentReports, dealAgg] = await Promise.all([
      this.db.agency.findMany({
        where: { status: 'active' },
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
      this.db.visitPlan.groupBy({ by: ['agencyId'], _count: { _all: true } }),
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
  async leaderboard(@Query('year') year?: string, @Query('month') month?: string) {
    const scores = await this.db.agencyScore.findMany({
      where: {
        ...(year ? { year: Number(year) } : {}),
        ...(month ? { month: Number(month) } : {}),
      },
      include: { agency: { select: { id: true, name: true, code: true, level: true } } },
      orderBy: { overallScore: 'desc' },
      take: 20,
    });
    return scores;
  }
}
