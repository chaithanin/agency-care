import { MetaPublishService } from '../../src/marketing-center/meta-publish.service';
import {
  adParams, adsetParams, campaignParams, creativeParams, whyNotActivate, whyNotBudget, whyNotPublish,
} from '../../src/marketing-center/meta-publish.rules';
import { cleanSpec } from '../../src/marketing-center/marketing-plan.rules';

/**
 * Phase 4 (2026-11-27): the only code that creates or changes ads at Meta. Everything is created
 * PAUSED; turning on needs room in an APPROVED budget; a retry resumes instead of duplicating.
 */
const mgr = { id: 'm1', role: 'manager', activeRole: 'manager', name: 'M', additionalRoles: [] } as any;
const mkt = { id: 'k1', role: 'marketing', activeRole: 'marketing', name: 'K', additionalRoles: [] } as any;
const both = [{ step: 1, decision: 'approved', deciderId: 'm2', version: 1 }, { step: 2, decision: 'approved', deciderId: 's1', version: 1 }];
const ctx = { scopes: ['ads_read', 'ads_management'], currency: 'THB', hasToken: true };
const spec = cleanSpec({
  campaign: { name: 'Harmonia Dec', objective: 'OUTCOME_LEADS', specialAdCategories: [] },
  adset: { name: 'TH', dailyBudgetSatang: 150_000, countries: ['TH'], ageMin: 25, ageMax: 55, genders: [2], startTime: '2026-12-01T00:00:00.000Z' },
  ads: [{ name: 'A1', pageId: '111', instagramId: '222', message: 'Villas', headline: 'Harmonia', cta: 'LEARN_MORE', leadFormId: '901', image: { attachmentId: 'f1' } }],
});

afterEach(() => { delete process.env.META_WRITES_DISABLED; });

describe('who may publish, and when', () => {
  it('a manager, an approved draft with both steps on THIS version, ads_management, a baht account', () => {
    expect(whyNotPublish(mgr, { state: 'approved', version: 1 }, both, ctx)).toBeNull();
    expect(whyNotPublish(mkt, { state: 'approved', version: 1 }, both, ctx)).toMatch(/manager/);
    expect(whyNotPublish(mgr, { state: 'pending', version: 1 }, both, ctx)).toMatch(/both steps approved/);
    expect(whyNotPublish(mgr, { state: 'approved', version: 2 }, both, ctx)).toMatch(/does not have both/);
    expect(whyNotPublish(mgr, { state: 'approved', version: 1 }, both, { ...ctx, scopes: ['ads_read'] })).toMatch(/ads_management/);
    expect(whyNotPublish(mgr, { state: 'approved', version: 1 }, both, { ...ctx, currency: 'USD' })).toMatch(/baht/);
    process.env.META_WRITES_DISABLED = 'true';
    expect(whyNotPublish(mgr, { state: 'approved', version: 1 }, both, ctx)).toMatch(/switched off/);
  });
});

describe('exactly what is sent', () => {
  it('campaign, ad set and ad are all PAUSED', () => {
    expect(campaignParams(spec)).toMatchObject({ status: 'PAUSED', objective: 'OUTCOME_LEADS', special_ad_categories: '[]' });
    const a = adsetParams(spec, 'C1');
    expect(a).toMatchObject({ status: 'PAUSED', campaign_id: 'C1', daily_budget: '150000', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD' });
    expect(JSON.parse(a.targeting)).toEqual({ geo_locations: { countries: ['TH'] }, age_min: 25, age_max: 55, genders: [2] });
    expect(JSON.parse(a.promoted_object)).toEqual({ page_id: '111' });
    expect(a.lifetime_budget).toBeUndefined();
    expect(adParams(spec.ads[0], 'S1', 'CR1')).toEqual({ name: 'A1', adset_id: 'S1', creative: '{"creative_id":"CR1"}', status: 'PAUSED' });
  });

  it('a lead ad points its button at the instant form; a traffic ad at its link', () => {
    const lead = JSON.parse(creativeParams(spec.ads[0], 'H1', 'OUTCOME_LEADS').object_story_spec);
    expect(lead).toMatchObject({ page_id: '111', instagram_actor_id: '222', link_data: { image_hash: 'H1', call_to_action: { type: 'LEARN_MORE', value: { lead_gen_form_id: '901' } } } });
    const traffic = JSON.parse(creativeParams({ ...spec.ads[0], link: 'https://x.co/a' }, 'H1', 'OUTCOME_TRAFFIC').object_story_spec);
    expect(traffic.link_data).toMatchObject({ link: 'https://x.co/a', call_to_action: { value: { link: 'https://x.co/a' } } });
  });
});

describe('turning on and changing the budget', () => {
  it('needs at least one approved budget, and every approved budget must still fit', () => {
    expect(whyNotActivate([])).toMatch(/approve a budget first/);
    expect(whyNotActivate([{ budget: 'GTG', approved: null, spent: 0, fits: null }])).toMatch(/approve a budget first/);
    expect(whyNotActivate([{ budget: 'GTG', approved: 100, spent: 0, fits: true }])).toBeNull();
    expect(whyNotActivate([{ budget: 'GTG', approved: 100, spent: 0, fits: true }, { budget: 'All', approved: 50, spent: 49, fits: false }])).toMatch(/All/);
  });
  it('down any time, up only to what was approved', () => {
    expect(whyNotBudget(100_000, 150_000)).toBeNull();
    expect(whyNotBudget(150_000, 150_000)).toBeNull();
    expect(whyNotBudget(150_001, 150_000)).toMatch(/new draft/);
    expect(whyNotBudget(null, 150_000)).toMatch(/more than 0/);
  });
});

// ── the service against a fake Meta ─────────────────────────────────────────────────────────────

function setup(opts: { failAt?: string } = {}) {
  const draft: any = {
    id: 'd1', accountId: '555', spec, state: 'approved', version: 1, createdById: 'k1', metaAdIds: [], metaStatus: null,
  };
  const log: any[] = [];
  const calls: { path: string; body: URLSearchParams }[] = [];
  const prisma: any = {
    adDraft: {
      findUnique: async () => draft,
      updateMany: async ({ where, data }: any) => (draft.state === where.state && draft.version === where.version ? (Object.assign(draft, data), { count: 1 }) : { count: 0 }),
      update: async ({ data }: any) => Object.assign(draft, data),
    },
    marketingApproval: { findMany: async () => both.map((b) => ({ ...b })) },
    metaAsset: { findUnique: async () => ({ enabled: true, currency: 'THB' }) },
    attachment: { findUnique: async ({ where }: any) => (where.id === 'f1' ? { id: 'f1', entity: 'ad_draft', entityId: 'd1', path: 'p', name: 'villa.jpg', contentType: 'image/jpeg' } : null) },
    metaWriteLog: {
      findUnique: async ({ where }: any) => log.find((r) => r.key === where.key) ?? null,
      create: async ({ data }: any) => { if (log.some((r) => r.key === data.key)) throw Object.assign(new Error('u'), { code: 'P2002' }); const r = { status: 'pending', updatedAt: new Date(), ...data }; log.push(r); return r; },
      update: async ({ where, data }: any) => Object.assign(log.find((r) => r.key === where.key), data, { updatedAt: new Date() }),
      updateMany: async ({ where, data }: any) => { const r = log.find((x) => x.key === where.key && x.status === where.status); if (!r) return { count: 0 }; Object.assign(r, data); return { count: 1 }; },
      count: async ({ where }: any) => log.filter((r) => r.draftId === where.draftId && r.step === where.step).length,
    },
  };
  let n = 0;
  (global as any).fetch = jest.fn(async (url: string, init: any) => {
    const path = url.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+/, '');
    calls.push({ path, body: init.body });
    const edge = path.split('/').pop();
    if (opts.failAt && edge === opts.failAt) return { status: 400, json: async () => ({ error: { code: 100, message: 'Invalid parameter' } }) };
    if (edge === 'adimages') return { status: 200, json: async () => ({ images: { bytes: { hash: 'H1' } } }) };
    if (['campaigns', 'adsets', 'adcreatives', 'ads'].includes(edge!)) return { status: 200, json: async () => ({ id: `${edge}-${++n}` }) };
    return { status: 200, json: async () => ({ success: true }) };
  });
  const conn: any = { systemToken: async () => 'SYS', grantedScopes: async () => ['ads_read', 'ads_management'], version: 'v21.0' };
  const storage: any = { getPrivate: async () => ({ buffer: Buffer.from('img'), contentType: 'image/jpeg' }) };
  const budgets: any[] = [{ budget: 'GTG', approved: 100_000, spent: 0, fits: true }];
  const plan: any = { budgetCheck: async () => ({ month: '2026-12', ceiling: 46_500, budgets }) };
  const svc = new MetaPublishService(prisma, { log: jest.fn() } as any, storage, conn, plan);
  return { svc, draft, log, calls, budgets, opts };
}

describe('publishing', () => {
  it('creates image, campaign, ad set, creative and ad — every one PAUSED — and records them', async () => {
    const { svc, draft, calls } = setup();
    const r = await svc.publish(mgr, 'd1');
    expect(calls.map((c) => c.path)).toEqual(['/act_555/adimages', '/act_555/campaigns', '/act_555/adsets', '/act_555/adcreatives', '/act_555/ads']);
    for (const c of calls.slice(1)) if (c.body.has('status')) expect(c.body.get('status')).toBe('PAUSED');
    expect(calls.every((c) => !c.body.toString().includes('SYS'))).toBe(true); // the token is in the header only
    expect(r).toMatchObject({ status: 'PAUSED', campaignId: 'campaigns-1', adsetId: 'adsets-2', adIds: ['ads-4'] });
    expect(draft).toMatchObject({ state: 'published', metaStatus: 'PAUSED', metaCampaignId: 'campaigns-1' });
  });

  it('a failure part-way and a retry: nothing already made is made again', async () => {
    const s = setup({ failAt: 'adsets' });
    await expect(s.svc.publish(mgr, 'd1')).rejects.toThrow(/Meta refused the adset: 100 Invalid parameter/);
    expect(s.draft.state).toBe('approved');
    s.opts.failAt = undefined;
    await s.svc.publish(mgr, 'd1');
    const paths = s.calls.map((c) => c.path);
    expect(paths.filter((p) => p.endsWith('/campaigns'))).toHaveLength(1);
    expect(paths.filter((p) => p.endsWith('/adimages'))).toHaveLength(1);
    expect(paths.filter((p) => p.endsWith('/adsets'))).toHaveLength(2);
    expect(s.draft.state).toBe('published');
  });

  it('the kill switch stops it before anything is sent', async () => {
    const { svc, calls } = setup();
    process.env.META_WRITES_DISABLED = 'true';
    await expect(svc.publish(mgr, 'd1')).rejects.toThrow(/switched off/);
    expect(calls).toHaveLength(0);
  });

  it('marketing staff cannot publish', async () => {
    const { svc, calls } = setup();
    await expect(svc.publish(mkt, 'd1')).rejects.toThrow(/manager/);
    expect(calls).toHaveLength(0);
  });
});

describe('after publishing', () => {
  it('turning on needs room in an approved budget; the campaign is switched last', async () => {
    const s = setup();
    await s.svc.publish(mgr, 'd1');
    s.budgets[0].fits = false;
    await expect(s.svc.activate(mgr, 'd1')).rejects.toThrow(/does not fit/);
    s.budgets[0].fits = true;
    s.calls.length = 0;
    await s.svc.activate(mgr, 'd1');
    expect(s.calls.map((c) => [c.path, c.body.get('status')])).toEqual([['/ads-4', 'ACTIVE'], ['/adsets-2', 'ACTIVE'], ['/campaigns-1', 'ACTIVE']]);
    expect(s.draft.metaStatus).toBe('ACTIVE');
  });

  it('pause stops the campaign first; it can be turned on again later', async () => {
    const s = setup();
    await s.svc.publish(mgr, 'd1');
    await s.svc.activate(mgr, 'd1');
    s.calls.length = 0;
    await s.svc.pause(mgr, 'd1');
    expect(s.calls.map((c) => [c.path, c.body.get('status')])).toEqual([['/campaigns-1', 'PAUSED']]);
    s.calls.length = 0;
    await s.svc.activate(mgr, 'd1');
    expect(s.calls).toHaveLength(3); // a second "on" is a new write, not a replay of the first
  });

  it('the budget goes down freely and up only to what was approved', async () => {
    const s = setup();
    await s.svc.publish(mgr, 'd1');
    await expect(s.svc.changeBudget(mgr, 'd1', { amount: '2000' })).rejects.toThrow(/new draft/);
    await s.svc.changeBudget(mgr, 'd1', { amount: '1000' });
    expect(s.calls.at(-1)).toMatchObject({ path: '/adsets-2' });
    expect(s.calls.at(-1)!.body.get('daily_budget')).toBe('100000');
  });
});
