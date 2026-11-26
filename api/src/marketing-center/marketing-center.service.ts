import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { fromMinor } from '../marketing-report/meta-catalog.rules';

/**
 * Marketing Center — campaigns (2026-11-26, Meta Ads Management Center phase 1).
 *
 * Reads only what the Meta ads sync mirrored: `meta_ad_objects` for the structure and settings,
 * `meta_ad_insights` for what was spent and what came back. Nothing here calls Meta, and nothing
 * here can change a campaign.
 *
 * Figures are Meta's own. CRM-confirmed results (leads that became viewings and bookings) join in
 * phase 2, when Lead Ads arrive with their ad id; until then this page says the figures are Meta's.
 */

export const WINDOWS = [7, 14, 30, 90] as const;

/** A date `offset` days from today in Bangkok, YYYY-MM-DD — the form meta_ad_insights stores. */
export function bangkokDay(offset: number, now = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(now + offset * 86_400_000));
}

/** Meta's delivery status in the three words the page filters by. */
export function statusGroup(effective: string | null | undefined): 'active' | 'paused' | 'ended' {
  const e = (effective ?? '').toUpperCase();
  if (e === 'ACTIVE' || e === 'IN_PROCESS' || e === 'WITH_ISSUES' || e === 'PENDING_REVIEW' || e === 'PREAPPROVED') return 'active';
  if (e.includes('PAUSED') || e === 'DISAPPROVED' || e === 'PENDING_BILLING_INFO') return 'paused';
  return 'ended'; // ARCHIVED, DELETED, COMPLETED, or nothing known
}

type Sums = { spend: number; impressions: number; clicks: number; linkClicks: number; results: number; leads: number };
const ZERO: Sums = { spend: 0, impressions: 0, clicks: 0, linkClicks: 0, results: 0, leads: 0 };

function sumsOf(s: { _sum: Record<string, unknown> } | undefined): Sums {
  if (!s) return { ...ZERO };
  const n = (v: unknown) => Number(v ?? 0) || 0;
  return {
    spend: Math.round(n(s._sum.spend) * 100) / 100, impressions: n(s._sum.impressions), clicks: n(s._sum.clicks),
    linkClicks: n(s._sum.linkClicks), results: n(s._sum.results), leads: n(s._sum.leads),
  };
}

/** Cost per lead, or null when there were no leads — never a division by zero shown as 0. */
export const costPer = (spend: number, count: number) => (count > 0 ? Math.round((spend / count) * 100) / 100 : null);

@Injectable()
export class MarketingCenterService {
  constructor(private readonly prisma: PrismaService) {}

  private window(days: unknown) {
    const d = Number(days);
    const n = (WINDOWS as readonly number[]).includes(d) ? d : 30;
    return { days: n, since: bangkokDay(-(n - 1)) };
  }

  private async currencies(): Promise<Map<string, string>> {
    const rows = await this.prisma.metaAsset.findMany({ where: { kind: 'ad_account' }, select: { metaId: true, currency: true } }).catch(() => []);
    return new Map(rows.filter((r) => r.currency).map((r) => [r.metaId, r.currency as string]));
  }

  async campaigns(q: { days?: string; account?: string; status?: string }) {
    const { days, since } = this.window(q.days);
    const where: Record<string, unknown> = { level: 'campaign' };
    if (q.account) where.account = q.account;
    const camps = await this.prisma.metaAdObject.findMany({ where, orderBy: { createdTime: 'desc' } });
    const ids = camps.map((c) => c.metaId);
    const [sums, counts, cur, last, accounts, arrived] = await Promise.all([
      ids.length ? this.prisma.metaAdInsight.groupBy({
        by: ['campaignId'], where: { level: 'campaign', date: { gte: since }, campaignId: { in: ids } },
        _sum: { spend: true, impressions: true, clicks: true, linkClicks: true, results: true, leads: true },
      }) : Promise.resolve([]),
      ids.length ? this.prisma.metaAdObject.groupBy({
        by: ['campaignId', 'level'], where: { level: { in: ['adset', 'ad'] }, campaignId: { in: ids } }, _count: { _all: true },
      }) : Promise.resolve([]),
      this.currencies(),
      this.prisma.metaAdObject.aggregate({ _max: { syncedAt: true } }),
      this.prisma.metaAdObject.findMany({ where: { level: 'campaign' }, distinct: ['account'], select: { account: true } }),
      // phase 2: the Lead Ads leads that reached Agency Care, by the day the person filled the form
      ids.length ? this.prisma.metaLeadEvent.groupBy({
        by: ['campaignId'], where: { campaignId: { in: ids }, leadCreatedAt: { gte: new Date(`${since}T00:00:00+07:00`) }, outcome: { notIn: ['error', 'pending'] } },
        _count: { _all: true },
      }).catch(() => []) : Promise.resolve([]),
    ]);
    const arrivedBy = new Map(arrived.map((a) => [a.campaignId, a._count._all]));
    const sumBy = new Map(sums.map((s) => [s.campaignId, sumsOf(s as never)]));
    const countOf = (id: string, level: string) => counts.find((c) => c.campaignId === id && c.level === level)?._count._all ?? 0;

    const rows = camps
      .map((c) => {
        const s = sumBy.get(c.metaId) ?? { ...ZERO };
        return {
          metaId: c.metaId, name: c.name, account: c.account, accountId: c.accountId,
          objective: c.objective, status: c.status, effectiveStatus: c.effectiveStatus, group: statusGroup(c.effectiveStatus),
          currency: cur.get(c.accountId) ?? 'THB',
          dailyBudget: fromMinor(c.dailyBudget), lifetimeBudget: fromMinor(c.lifetimeBudget),
          startTime: c.startTime, stopTime: c.stopTime, createdTime: c.createdTime,
          adsets: countOf(c.metaId, 'adset'), ads: countOf(c.metaId, 'ad'),
          ...s, costPerLead: costPer(s.spend, s.leads), costPerResult: costPer(s.spend, s.results),
          inAgencyCare: arrivedBy.get(c.metaId) ?? 0,
          syncedAt: c.syncedAt,
        };
      })
      .filter((r) => !q.status || q.status === 'all' || r.group === q.status)
      .sort((a, b) => b.spend - a.spend || (b.createdTime?.getTime() ?? 0) - (a.createdTime?.getTime() ?? 0));

    const byAccount = new Map<string, Sums & { campaigns: number; active: number; currency: string }>();
    for (const r of rows) {
      const a = byAccount.get(r.account) ?? { ...ZERO, campaigns: 0, active: 0, currency: r.currency };
      a.spend += r.spend; a.impressions += r.impressions; a.clicks += r.clicks; a.linkClicks += r.linkClicks;
      a.results += r.results; a.leads += r.leads; a.campaigns += 1; if (r.group === 'active') a.active += 1;
      byAccount.set(r.account, a);
    }
    return {
      days, since, through: bangkokDay(0),
      lastSyncedAt: last._max.syncedAt,
      accounts: accounts.map((a) => a.account).sort(),
      totals: [...byAccount.entries()].map(([account, a]) => ({
        account, ...a, spend: Math.round(a.spend * 100) / 100, costPerLead: costPer(a.spend, a.leads),
      })),
      campaigns: rows,
    };
  }

  async campaign(metaId: string, daysRaw?: string) {
    const { days, since } = this.window(daysRaw);
    const c = await this.prisma.metaAdObject.findUnique({ where: { level_metaId: { level: 'campaign', metaId } } });
    if (!c) throw new NotFoundException('No such campaign in the mirror');
    const [children, adSums, campSum, cur] = await Promise.all([
      this.prisma.metaAdObject.findMany({ where: { campaignId: metaId, level: { in: ['adset', 'ad'] } }, orderBy: { createdTime: 'desc' } }),
      this.prisma.metaAdInsight.groupBy({
        by: ['adId'], where: { level: 'ad', campaignId: metaId, date: { gte: since } },
        _sum: { spend: true, impressions: true, clicks: true, linkClicks: true, results: true, leads: true },
      }),
      this.prisma.metaAdInsight.groupBy({
        by: ['campaignId'], where: { level: 'campaign', campaignId: metaId, date: { gte: since } },
        _sum: { spend: true, impressions: true, clicks: true, linkClicks: true, results: true, leads: true },
      }),
      this.currencies(),
    ]);
    const adSum = new Map(adSums.map((s) => [s.adId, sumsOf(s as never)]));
    const ads = children.filter((x) => x.level === 'ad').map((a) => {
      const s = adSum.get(a.metaId) ?? { ...ZERO };
      return {
        metaId: a.metaId, name: a.name, adsetId: a.adsetId, status: a.status, effectiveStatus: a.effectiveStatus,
        group: statusGroup(a.effectiveStatus), createdTime: a.createdTime, creative: a.creative,
        ...s, costPerLead: costPer(s.spend, s.leads),
      };
    });
    const adsets = children.filter((x) => x.level === 'adset').map((s) => {
      const mine = ads.filter((a) => a.adsetId === s.metaId);
      const spend = Math.round(mine.reduce((t, a) => t + a.spend, 0) * 100) / 100;
      const leads = mine.reduce((t, a) => t + a.leads, 0);
      return {
        metaId: s.metaId, name: s.name, status: s.status, effectiveStatus: s.effectiveStatus, group: statusGroup(s.effectiveStatus),
        optimization: s.optimization, dailyBudget: fromMinor(s.dailyBudget), lifetimeBudget: fromMinor(s.lifetimeBudget),
        startTime: s.startTime, stopTime: s.stopTime, spend, leads, costPerLead: costPer(spend, leads),
        ads: mine.sort((a, b) => b.spend - a.spend),
      };
    }).sort((a, b) => b.spend - a.spend);
    const s = sumsOf(campSum[0] as never);
    return {
      days, since, through: bangkokDay(0),
      campaign: {
        metaId: c.metaId, name: c.name, account: c.account, objective: c.objective, status: c.status,
        effectiveStatus: c.effectiveStatus, group: statusGroup(c.effectiveStatus), currency: cur.get(c.accountId) ?? 'THB',
        dailyBudget: fromMinor(c.dailyBudget), lifetimeBudget: fromMinor(c.lifetimeBudget),
        startTime: c.startTime, stopTime: c.stopTime, createdTime: c.createdTime, syncedAt: c.syncedAt,
        ...s, costPerLead: costPer(s.spend, s.leads),
      },
      adsets,
      // ads whose ad set is not in the mirror (it was deleted at Meta) are still shown, not dropped
      unplacedAds: ads.filter((a) => !adsets.some((s2) => s2.metaId === a.adsetId)),
    };
  }
}
