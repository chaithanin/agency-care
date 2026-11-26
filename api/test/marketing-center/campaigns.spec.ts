import { readFileSync } from 'fs';
import { join } from 'path';
import { budgetOf, timeOf, toObjectRow } from '../../src/marketing-report/meta-catalog.rules';
import { MetaAdsSync } from '../../src/marketing-report/meta-ads.sync';
import { MarketingCenterService, costPer, statusGroup } from '../../src/marketing-center/marketing-center.service';

/**
 * Marketing Center — campaigns (2026-11-26, Meta Ads Management Center phase 1): campaigns, ad
 * sets and ads mirrored from Meta beside what they spent. Read only.
 */
const ACC = { label: 'Harmonia', id: '1540294691175804' };
const src = (p: string) => readFileSync(join(__dirname, '..', '..', 'src', p), 'utf8').replace(/\r\n/g, '\n');

describe('Meta rows become mirror rows', () => {
  it('keeps budgets in Meta’s minor units, and a missing budget is null rather than zero', () => {
    expect(budgetOf('150000')).toBe('150000');
    expect(budgetOf(undefined)).toBeNull();
    expect(budgetOf('0')).toBeNull();
    expect(budgetOf('12.5')).toBeNull();
  });

  it('reads Meta’s offset without a colon, and an unreadable time is null, not now', () => {
    expect(timeOf('2026-11-01T10:00:00+0700')?.toISOString()).toBe('2026-11-01T03:00:00.000Z');
    expect(timeOf('soon')).toBeNull();
    expect(timeOf(undefined)).toBeNull();
  });

  it('a campaign, an ad set and an ad each carry their parents and only their own fields', () => {
    const c = toObjectRow('campaign', ACC, { id: '11', name: 'Leads Nov', objective: 'OUTCOME_LEADS', effective_status: 'ACTIVE', daily_budget: '50000' })!;
    expect(c).toMatchObject({ level: 'campaign', campaignId: '11', adsetId: null, objective: 'OUTCOME_LEADS', dailyBudget: '50000', account: 'Harmonia', accountId: ACC.id });
    const s = toObjectRow('adset', ACC, { id: '22', campaign_id: '11', optimization_goal: 'LEAD_GENERATION', end_time: '2026-12-01T00:00:00+0700' })!;
    expect(s).toMatchObject({ level: 'adset', campaignId: '11', adsetId: '22', optimization: 'LEAD_GENERATION', objective: null });
    expect(s.stopTime).toBeInstanceOf(Date);
    const a = toObjectRow('ad', ACC, { id: '33', campaign_id: '11', adset_id: '22', daily_budget: '999', creative: { id: '44', title: 'Pool view', thumbnail_url: 'https://x/t.jpg' } })!;
    expect(a).toMatchObject({ level: 'ad', campaignId: '11', adsetId: '22', dailyBudget: null, creative: { id: '44', title: 'Pool view', body: null, thumbnailUrl: 'https://x/t.jpg' } });
    expect(toObjectRow('ad', ACC, { name: 'no id' })).toBeNull();
  });
});

describe('the sync mirrors the catalog', () => {
  function setup(listImpl: (edge: string) => Promise<Record<string, unknown>[]>) {
    const upserts: any[] = [];
    const prisma: any = {
      metaAdInsight: { upsert: (x: any) => x },
      metaAdObject: { upsert: (x: any) => { upserts.push(x); return x; } },
      $transaction: async (ops: any[]) => ops,
    };
    const client: any = {
      accounts: [ACC], connected: true, tokenRejected: false, source: 'settings',
      refresh: jest.fn(async () => undefined),
      insights: jest.fn(async () => []), statuses: jest.fn(async () => new Map()),
      list: jest.fn(async (_a: unknown, edge: string) => listImpl(edge)),
    };
    return { sync: new MetaAdsSync(prisma, client), upserts, client };
  }

  it('reads campaigns, ad sets and ads for each account and upserts on (level, meta id)', async () => {
    const { sync, upserts } = setup(async (edge) => (edge === 'campaigns' ? [{ id: '11', name: 'C' }] : edge === 'adsets' ? [{ id: '22', campaign_id: '11' }] : [{ id: '33', campaign_id: '11', adset_id: '22' }, { id: '34', campaign_id: '11', adset_id: '22' }]));
    const r = await sync.run(14);
    expect(r.objects).toBe(4);
    expect(upserts.map((u) => u.where.level_metaId)).toEqual([
      { level: 'campaign', metaId: '11' }, { level: 'adset', metaId: '22' }, { level: 'ad', metaId: '33' }, { level: 'ad', metaId: '34' },
    ]);
  });

  it('a catalog failure never costs the report its figures', async () => {
    const { sync, client } = setup(async () => { throw new Error('Meta refused the request: 100 Unsupported get request'); });
    const r = await sync.run(14);
    expect(r).toMatchObject({ objects: 0, accounts: 1 });
    expect(client.insights).toHaveBeenCalledTimes(2);
  });

  it('nothing in the catalog path writes to Meta', () => {
    const client = src('marketing-report/meta-ads.client.ts');
    expect(client).not.toMatch(/method:\s*['"](POST|DELETE|PUT|PATCH)/i);
  });
});

describe('the campaigns page', () => {
  const objects: any[] = [
    { level: 'campaign', metaId: '11', name: 'Leads Nov', account: 'Harmonia', accountId: 'A', effectiveStatus: 'ACTIVE', dailyBudget: '50000', createdTime: new Date('2026-11-01'), syncedAt: new Date() },
    { level: 'campaign', metaId: '12', name: 'Awareness Oct', account: 'Harmonia', accountId: 'A', effectiveStatus: 'CAMPAIGN_PAUSED', createdTime: new Date('2026-10-01'), syncedAt: new Date() },
    { level: 'campaign', metaId: '13', name: 'Old', account: 'GTG', accountId: 'B', effectiveStatus: 'ARCHIVED', createdTime: new Date('2025-01-01'), syncedAt: new Date() },
    { level: 'adset', metaId: '21', campaignId: '11', name: 'Bangkok 30-50', effectiveStatus: 'ACTIVE', dailyBudget: null },
    { level: 'ad', metaId: '31', campaignId: '11', adsetId: '21', name: 'Pool', effectiveStatus: 'ACTIVE' },
    { level: 'ad', metaId: '32', campaignId: '11', adsetId: '99', name: 'Orphan', effectiveStatus: 'ADSET_PAUSED' },
  ];
  const prisma: any = {
    metaAdObject: {
      findMany: async ({ where }: any) => objects.filter((o) => (where.level?.in ? where.level.in.includes(o.level) : o.level === where.level)
        && (!where.account || o.account === where.account) && (!where.campaignId || o.campaignId === where.campaignId)),
      groupBy: async () => [{ campaignId: '11', level: 'adset', _count: { _all: 1 } }, { campaignId: '11', level: 'ad', _count: { _all: 2 } }],
      aggregate: async () => ({ _max: { syncedAt: new Date('2026-11-26T08:00:00Z') } }),
      findUnique: async ({ where }: any) => objects.find((o) => o.level === where.level_metaId.level && o.metaId === where.level_metaId.metaId) ?? null,
    },
    metaAdInsight: {
      groupBy: async ({ by, where }: any) => (by[0] === 'campaignId'
        ? [{ campaignId: '11', _sum: { spend: '1500.50', impressions: 1000, clicks: 50, linkClicks: 40, results: 10, leads: 10 } }]
          .filter((r) => !where.campaignId?.in || where.campaignId.in.includes(r.campaignId)).filter((r) => typeof where.campaignId !== 'string' || r.campaignId === where.campaignId)
        : [{ adId: '31', _sum: { spend: '1000', leads: 8 } }, { adId: '32', _sum: { spend: '500.5', leads: 2 } }]),
    },
    metaAsset: { findMany: async () => [{ metaId: 'A', currency: 'THB' }, { metaId: 'B', currency: 'USD' }] },
    metaLeadEvent: { groupBy: async () => [{ campaignId: '11', _count: { _all: 7 } }] },
  };
  const svc = new MarketingCenterService(prisma);

  it('lists campaigns by spend, with budgets in baht and cost per lead', async () => {
    const r = await svc.campaigns({ days: '30' });
    expect(r.campaigns.map((c) => c.metaId)).toEqual(['11', '12', '13']);
    expect(r.campaigns[0]).toMatchObject({ spend: 1500.5, leads: 10, costPerLead: 150.05, dailyBudget: 500, adsets: 1, ads: 2, group: 'active', currency: 'THB', inAgencyCare: 7 });
    expect(r.campaigns[1]).toMatchObject({ spend: 0, costPerLead: null, group: 'paused' });
    expect(r.campaigns[2]).toMatchObject({ group: 'ended', currency: 'USD' });
    expect(r.totals.find((t) => t.account === 'Harmonia')).toMatchObject({ spend: 1500.5, leads: 10, campaigns: 2, active: 1, costPerLead: 150.05 });
  });

  it('filters by delivery status and account; an unknown window falls back to 30 days', async () => {
    expect((await svc.campaigns({ status: 'paused' })).campaigns.map((c) => c.metaId)).toEqual(['12']);
    expect((await svc.campaigns({ account: 'GTG' })).campaigns.map((c) => c.metaId)).toEqual(['13']);
    expect((await svc.campaigns({ days: '9999' })).days).toBe(30);
  });

  it('a campaign shows its ad sets with their ads, and keeps an ad whose ad set is gone', async () => {
    const r = await svc.campaign('11', '7');
    expect(r.days).toBe(7);
    expect(r.adsets).toHaveLength(1);
    expect(r.adsets[0]).toMatchObject({ metaId: '21', spend: 1000, leads: 8, costPerLead: 125, dailyBudget: null });
    expect(r.unplacedAds.map((a) => a.metaId)).toEqual(['32']);
    await expect(svc.campaign('nope')).rejects.toThrow(/No such campaign/);
  });

  it('status words and costs never invent a figure', () => {
    expect(statusGroup('ACTIVE')).toBe('active');
    expect(statusGroup('ADSET_PAUSED')).toBe('paused');
    expect(statusGroup('DELETED')).toBe('ended');
    expect(statusGroup(null)).toBe('ended');
    expect(costPer(100, 0)).toBeNull();
  });

  it('marketing staff and managers may read it; there is no write route', () => {
    const c = src('marketing-center/marketing-center.controller.ts');
    expect(c.match(/@Roles\('admin', 'super_admin', 'manager', 'marketing'\)/g)).toHaveLength(2);
    expect(c).not.toMatch(/@(Post|Put|Patch|Delete)\(/);
  });
});
