import { MarketingPlanService } from '../../src/marketing-center/marketing-plan.service';
import {
  afterDecision, afterEdit, alertLevel, cleanSpec, draftProblems, monthlyCeilingSatang, nextStep, periodOf, toSatang, whyNotDecider,
} from '../../src/marketing-center/marketing-plan.rules';

/**
 * Marketing Center phase 3 (2026-11-27). Owner: step 1 a manager, step 2 a super admin, EVERY draft
 * and budget needs both, and nobody approves their own work.
 */
const u = (id: string, role: string) => ({ id, role, activeRole: role, name: id, additionalRoles: [] }) as any;

describe('the chain', () => {
  it('step 1 is a manager, step 2 a super admin, never the creator, never the same person twice', () => {
    expect(whyNotDecider(u('m1', 'manager'), 1, 'c1', [])).toBeNull();
    expect(whyNotDecider(u('s1', 'super_admin'), 1, 'c1', [])).toBeNull();
    expect(whyNotDecider(u('k1', 'marketing'), 1, 'c1', [])).toMatch(/manager/);
    expect(whyNotDecider(u('a1', 'admin'), 1, 'c1', [])).toMatch(/manager/);
    expect(whyNotDecider(u('m1', 'manager'), 2, 'c1', [])).toMatch(/super admin/);
    expect(whyNotDecider(u('c1', 'manager'), 1, 'c1', [])).toMatch(/You created this/);
    const step1BySuper = [{ step: 1, decision: 'approved', deciderId: 's1', version: 1 }];
    expect(whyNotDecider(u('s1', 'super_admin'), 2, 'c1', step1BySuper)).toMatch(/approved step 1/);
    expect(whyNotDecider(u('s2', 'super_admin'), 2, 'c1', step1BySuper)).toBeNull();
    // either role counts (can()), the active one too
    expect(whyNotDecider({ id: 'x', role: 'sales', activeRole: 'manager' } as any, 1, 'c1', [])).toBeNull();
  });

  it('there is no amount below which step 2 is skipped', () => {
    expect(nextStep([])).toBe(1);
    expect(nextStep([{ step: 1, decision: 'approved', deciderId: 'm', version: 1 }])).toBe(2);
    expect(nextStep([{ step: 1, decision: 'approved', deciderId: 'm', version: 1 }, { step: 2, decision: 'approved', deciderId: 's', version: 1 }])).toBeNull();
    expect(nextStep([{ step: 1, decision: 'rejected', deciderId: 'm', version: 1 }])).toBeNull();
    expect(afterDecision(1, 'approved')).toBe('pending');
    expect(afterDecision(2, 'approved')).toBe('approved');
    expect(afterDecision(1, 'rejected')).toBe('rejected');
  });

  it('an edit after anyone looked at it starts the chain again', () => {
    expect(afterEdit('draft', 1)).toEqual({ state: 'draft', version: 1 });
    expect(afterEdit('pending', 1)).toEqual({ state: 'draft', version: 2 });
    expect(afterEdit('approved', 3)).toEqual({ state: 'draft', version: 4 });
    expect(afterEdit('rejected', 1)).toEqual({ state: 'draft', version: 2 });
    expect(afterEdit('published', 1)).toBeNull();
    expect(afterEdit('archived', 1)).toBeNull();
  });
});

describe('money and periods', () => {
  it('baht in, satang out; nothing that is not a positive amount', () => {
    expect(toSatang('12,345.67')).toBe(1234567);
    expect(toSatang(100)).toBe(10000);
    expect(toSatang(0)).toBeNull();
    expect(toSatang('-5')).toBeNull();
    expect(toSatang('abc')).toBeNull();
  });

  it('a month or a year, with its last day', () => {
    expect(periodOf('2026-02')).toEqual({ period: '2026-02', from: '2026-02-01', to: '2026-02-28' });
    expect(periodOf('2028-02')!.to).toBe('2028-02-29');
    expect(periodOf('2026')).toEqual({ period: '2026', from: '2026-01-01', to: '2026-12-31' });
    expect(periodOf('2026-13')).toBeNull();
    expect(periodOf('26-01')).toBeNull();
  });

  it('alerts at 50, 80 and 100 percent of what was APPROVED', () => {
    expect(alertLevel(4_999, 10_000)).toBe(0);
    expect(alertLevel(5_000, 10_000)).toBe(50);
    expect(alertLevel(8_000, 10_000)).toBe(80);
    expect(alertLevel(12_000, 10_000)).toBe(100);
    expect(alertLevel(12_000, null)).toBe(0);
  });
});

const goodSpec = (over: Record<string, unknown> = {}) => ({
  campaign: { name: 'Harmonia Dec', objective: 'OUTCOME_LEADS', specialAdCategories: [] },
  adset: { name: 'TH 25-55', dailyBudgetSatang: 50_000, countries: ['th'], ageMin: 25, ageMax: 55, genders: [] },
  ads: [{ name: 'A1', pageId: '111', message: 'Pool villa', cta: 'LEARN_MORE', leadFormId: '999', image: { attachmentId: 'att1' } }],
  ...over,
});

describe('drafts', () => {
  it('a complete lead draft has no problems; each missing piece is named', () => {
    expect(draftProblems(cleanSpec(goodSpec()))).toEqual([]);
    const bad = cleanSpec({ campaign: { objective: 'OUTCOME_TRAFFIC' }, adset: { dailyBudgetSatang: 1, lifetimeBudgetSatang: 2 }, ads: [{ pageId: 'x', link: 'http://plain' }] });
    const p = draftProblems(bad);
    expect(p).toEqual(expect.arrayContaining([
      'The campaign needs a name', 'Choose a daily OR a lifetime budget, not both', 'A lifetime budget needs an end date',
      'Ad 1 needs a Facebook Page', 'Ad 1 needs its text', 'Ad 1 needs an image', 'Ad 1 needs a link starting with https://',
    ]));
    expect(draftProblems(cleanSpec(goodSpec({ ads: [{ ...goodSpec().ads[0], leadFormId: null }] })))).toEqual([expect.stringMatching(/lead form/)]);
  });

  it('cleans what the page sends: countries upper-cased, ages clamped, unknown objective → leads', () => {
    const s = cleanSpec({ campaign: { name: ' x ', objective: 'SPEND_IT_ALL' }, adset: { countries: ['th', 'bad1'], ageMin: 3, ageMax: 99, genders: [1, 7] }, ads: [], extra: 1 });
    expect(s.campaign).toEqual({ name: 'x', objective: 'OUTCOME_LEADS', specialAdCategories: [] });
    expect(s.adset).toMatchObject({ countries: ['TH'], ageMin: 18, ageMax: 65, genders: [1] });
    expect((s as any).extra).toBeUndefined();
  });

  it('a month can spend the daily budget every day, or the whole lifetime budget', () => {
    expect(monthlyCeilingSatang(cleanSpec(goodSpec()), 30)).toBe(1_500_000);
    expect(monthlyCeilingSatang(cleanSpec(goodSpec({ adset: { name: 'x', lifetimeBudgetSatang: 900_000, endTime: '2099-01-01' } })), 30)).toBe(900_000);
  });
});

// ── the service, on a fake database ────────────────────────────────────────────────────────────

function setup() {
  const drafts: any[] = [];
  const budgets: any[] = [];
  const approvals: any[] = [];
  const notes: any[] = [];
  const users = [u('c1', 'marketing'), u('m1', 'manager'), u('m2', 'manager'), u('s1', 'super_admin'), u('s2', 'super_admin')].map((x) => ({ ...x, isActive: true }));
  const match = (row: any, where: any) => Object.entries(where).every(([k, v]) => (v && typeof v === 'object' && 'not' in (v as any) ? row[k] !== (v as any).not : row[k] === v));
  const table = (rows: any[]) => ({
    findUnique: async ({ where }: any) => rows.find((r) => r.id === where.id) ?? null,
    findMany: async ({ where }: any = {}) => rows.filter((r) => !where || match(r, Object.fromEntries(Object.entries(where).filter(([k]) => k !== 'OR' && k !== 'period' && k !== 'subjectId')))),
    create: async ({ data }: any) => { const r = { id: `id${rows.length + 1}`, state: 'draft', version: 1, alertedPct: 0, ...data }; rows.push(r); return r; },
    updateMany: async ({ where, data }: any) => { const r = rows.find((x) => match(x, where)); if (!r) return { count: 0 }; Object.assign(r, data); return { count: 1 }; },
  });
  const prisma: any = {
    adDraft: table(drafts),
    marketingBudget: table(budgets),
    marketingApproval: {
      findMany: async ({ where }: any) => approvals.filter((a) => a.subjectKind === where.subjectKind && (where.subjectId?.in ? where.subjectId.in.includes(a.subjectId) : a.subjectId === where.subjectId)),
      create: async ({ data }: any) => {
        if (approvals.some((a) => a.subjectKind === data.subjectKind && a.subjectId === data.subjectId && a.version === data.version && a.step === data.step)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        approvals.push({ ...data, createdAt: new Date() }); return data;
      },
    },
    user: {
      findMany: async ({ where }: any) => (where.id?.in ? users.filter((x) => where.id.in.includes(x.id))
        : users.filter((x) => where.OR.some((o: any) => (o.role?.in ?? o.activeRole?.in).includes(o.role ? x.role : x.activeRole)))),
    },
    metaAsset: { findUnique: async () => ({ metaId: '555', enabled: true, name: 'GTG' }), findMany: async () => [] },
    metaAdInsight: { aggregate: async () => ({ _sum: { spend: 0 } }) },
    $transaction: async (fn: any) => fn(prisma),
  };
  const notif: any = { createInAppFor: jest.fn(async (key: string, userId: string, title: string) => { notes.push({ key, userId, title }); }) };
  const svc = new MarketingPlanService(prisma, { log: jest.fn() } as any, notif, { forms: jest.fn() } as any);
  return { svc, drafts, approvals, notes, users };
}

describe('a draft through the chain', () => {
  it('creator sends it, a manager does step 1, a different super admin does step 2', async () => {
    const { svc, drafts, notes } = setup();
    const { id } = await svc.createDraft(u('c1', 'marketing'), { accountId: 'act_555', spec: goodSpec() });
    await svc.submit(u('c1', 'marketing'), 'ad_draft', id);
    expect(notes.filter((n) => n.key === 'marketing_approval_needed').map((n) => n.userId).sort()).toEqual(['m1', 'm2', 's1', 's2']);

    await expect(svc.decide(u('c1', 'manager'), 'ad_draft', id, { decision: 'approved' })).rejects.toThrow(/You created this/);
    await expect(svc.decide(u('k9', 'marketing'), 'ad_draft', id, { decision: 'approved' })).rejects.toThrow(/manager/);
    await svc.decide(u('m1', 'manager'), 'ad_draft', id, { decision: 'approved' });
    expect(drafts[0].state).toBe('pending');
    await expect(svc.decide(u('m2', 'manager'), 'ad_draft', id, { decision: 'approved' })).rejects.toThrow(/super admin/);
    await svc.decide(u('s1', 'super_admin'), 'ad_draft', id, { decision: 'approved' });
    expect(drafts[0].state).toBe('approved');
    expect(notes.filter((n) => n.key === 'marketing_approval_decided').map((n) => n.userId)).toEqual(['c1', 'c1']);
  });

  it('a super admin who did step 1 cannot do step 2', async () => {
    const { svc } = setup();
    const { id } = await svc.createDraft(u('c1', 'marketing'), { accountId: '555', spec: goodSpec() });
    await svc.submit(u('c1', 'marketing'), 'ad_draft', id);
    await svc.decide(u('s1', 'super_admin'), 'ad_draft', id, { decision: 'approved' });
    await expect(svc.decide(u('s1', 'super_admin'), 'ad_draft', id, { decision: 'approved' })).rejects.toThrow(/approved step 1/);
  });

  it('an incomplete draft cannot be sent; a rejection needs a reason; an edit voids the approvals', async () => {
    const { svc, drafts, approvals } = setup();
    const { id } = await svc.createDraft(u('c1', 'marketing'), { accountId: '555', spec: { campaign: { name: 'x' } } });
    await expect(svc.submit(u('c1', 'marketing'), 'ad_draft', id)).rejects.toThrow(/Not ready/);
    await svc.updateDraft(u('c1', 'marketing'), id, { spec: goodSpec() });
    await svc.submit(u('c1', 'marketing'), 'ad_draft', id);
    await expect(svc.decide(u('m1', 'manager'), 'ad_draft', id, { decision: 'rejected' })).rejects.toThrow(/why/);
    await svc.decide(u('m1', 'manager'), 'ad_draft', id, { decision: 'approved' });
    await svc.updateDraft(u('c1', 'marketing'), id, { spec: goodSpec({ campaign: { name: 'Changed', objective: 'OUTCOME_LEADS' } }) });
    expect(drafts[0]).toMatchObject({ state: 'draft', version: 2 });
    await svc.submit(u('c1', 'marketing'), 'ad_draft', id);
    // step 1 of version 1 does not count for version 2
    await expect(svc.decide(u('s1', 'super_admin'), 'ad_draft', id, { decision: 'approved' })).resolves.toMatchObject({ step: 1 });
    expect(approvals.map((a) => [a.version, a.step])).toEqual([[1, 1], [2, 1]]);
  });

  it('two people deciding the same step at once: one wins, the other is told', async () => {
    const { svc } = setup();
    const { id } = await svc.createDraft(u('c1', 'marketing'), { accountId: '555', spec: goodSpec() });
    await svc.submit(u('c1', 'marketing'), 'ad_draft', id);
    const r = await Promise.allSettled([
      svc.decide(u('m1', 'manager'), 'ad_draft', id, { decision: 'approved' }),
      svc.decide(u('m2', 'manager'), 'ad_draft', id, { decision: 'approved' }),
    ]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason.message).toMatch(/just now/);
  });

  it('a budget is checked against the APPROVED amount, which survives a pending change', async () => {
    const { svc } = setup();
    const { id } = await svc.createBudget(u('c1', 'marketing'), { period: '2026-12', scopeKind: 'all', amount: '100000' });
    await svc.submit(u('c1', 'marketing'), 'budget', id);
    await svc.decide(u('m1', 'manager'), 'budget', id, { decision: 'approved' });
    await svc.decide(u('s1', 'super_admin'), 'budget', id, { decision: 'approved' });
    await svc.updateBudget(u('c1', 'marketing'), id, { amount: 500000 });
    const b = (await svc.budgets(u('m1', 'manager'), '2026-12')).budgets[0];
    expect(b).toMatchObject({ state: 'draft', amount: 500000, approvedAmount: 100000, version: 2 });
  });
});
