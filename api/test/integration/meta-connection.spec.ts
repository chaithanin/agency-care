import { readFileSync } from 'fs';
import { join } from 'path';
import { MetaConnectionService } from '../../src/integrations/meta/meta-connection.service';
import { MetaAdsClient } from '../../src/marketing-report/meta-ads.client';
import {
  adAccountsFrom, appSecretProof, classifyPermissions, cleanLabel, grantedPermissions, initialAdAccount, pagesFrom,
  tokenShapeError, businessesFrom,
} from '../../src/integrations/meta/meta.rules';

/**
 * Meta Ads Management Center, phase 1 (owner, 2026-11-26: phases 1 and 2 approved; the existing
 * app and system user; Harmonia and Victoria shared in). An administrator pastes a system-user
 * token; it is checked, encrypted, never returned, and the Marketing Report uses it at once.
 */
const KEY = 'k'.repeat(32);
const TOKEN = `EAAB${'x'.repeat(120)}`;
const repo = (...p: string[]) => join(__dirname, '..', '..', ...p);
const src = (p: string) => readFileSync(repo('src', p), 'utf8').replace(/\r\n/g, '\n');

function fakePrisma() {
  const conn: Record<string, any> = {};
  const assets: any[] = [];
  return {
    conn, assets,
    integrationConnection: {
      findUnique: async ({ where }: any) => conn[where.provider] ?? null,
      upsert: async ({ where, create, update }: any) => (conn[where.provider] = conn[where.provider] ? { ...conn[where.provider], ...update } : { ...create }),
      update: async ({ where, data }: any) => Object.assign(conn[where.provider], data),
      deleteMany: async ({ where }: any) => { delete conn[where.provider]; return { count: 1 }; },
    },
    metaAsset: {
      findUnique: async ({ where }: any) => assets.find((a) => (where.id
        ? a.id === where.id
        : a.kind === where.kind_metaId.kind && a.metaId === where.kind_metaId.metaId)) ?? null,
      findMany: async ({ where }: any = {}) => assets.filter((a) => !where || Object.entries(where).every(([k, v]) => a[k] === v)),
      create: async ({ data }: any) => { const a = { id: `a${assets.length}`, ...data }; assets.push(a); return a; },
      update: async ({ where, data }: any) => Object.assign(assets.find((a) => a.id === where.id), data),
      updateMany: async ({ where, data }: any) => {
        const hit = assets.filter((a) => a.kind === where.kind && a.visible === where.visible && !where.metaId.notIn.includes(a.metaId));
        hit.forEach((a) => Object.assign(a, data));
        return { count: hit.length };
      },
    },
  };
}

type Reply = { status?: number; body: unknown };
function graph(routes: Record<string, Reply>) {
  const calls: { url: string; init: any }[] = [];
  (global as any).fetch = jest.fn(async (url: string, init: any) => {
    calls.push({ url, init });
    const path = new URL(url).pathname.replace(/^\/v[\d.]+/, '');
    const r = routes[path] ?? { status: 404, body: { error: { code: 803, message: 'unknown' } } };
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.body };
  });
  return calls;
}

const GOOD = {
  '/me': { body: { id: '61550000000001', name: 'Fluke_Claude' } },
  '/me/permissions': { body: { data: [
    { permission: 'ads_read', status: 'granted' }, { permission: 'read_insights', status: 'granted' },
    { permission: 'ads_management', status: 'granted' }, { permission: 'pages_show_list', status: 'declined' },
  ] } },
  '/me/adaccounts': { body: { data: [
    { id: 'act_746251493535165', account_id: '746251493535165', name: 'Online Marketing 2023', currency: 'THB', account_status: 1, business: { id: '9', name: 'GTG marketing 2021' } },
    { id: 'act_1540294691175804', account_id: '1540294691175804', name: 'Harmonia Ads', currency: 'THB', account_status: 1 },
    { id: 'act_555', account_id: '555', name: 'Old test account', account_status: 101 },
  ] } },
  '/me/accounts': { body: { data: [
    { id: '101', name: 'Harmonia City Garden', tasks: ['ANALYZE'], instagram_business_account: { id: '178', username: 'harmonia' } },
  ] } },
  '/me/businesses': { body: { data: [{ id: '9', name: 'GTG marketing 2021' }] } },
  '/9/owned_whatsapp_business_accounts': { body: { data: [{ id: '300', name: 'GTG WhatsApp' }] } },
};

function setup() {
  process.env.INTEGRATION_TOKEN_KEY = KEY;
  process.env.META_AD_ACCOUNTS = 'Victoria - Marina Golden Bay=4294362140876199;Harmonia=1540294691175804;Online Marketing 2023=746251493535165';
  delete process.env.META_APP_SECRET;
  delete process.env.META_ADS_TOKEN;
  const prisma = fakePrisma();
  const audit = { log: jest.fn() };
  const svc = new MetaConnectionService(prisma as any, audit as any);
  return { svc, prisma, audit };
}

describe('a pasted token', () => {
  it('is checked for shape before anything is sent, and the error never repeats it', () => {
    expect(tokenShapeError('')).toMatch(/empty/);
    expect(tokenShapeError(`${TOKEN} ${TOKEN}`)).toMatch(/spaces/);
    expect(tokenShapeError(`"${TOKEN}"`)).toMatch(/without quotes/);
    expect(tokenShapeError('EAAB123')).toMatch(/too short/);
    expect(tokenShapeError(TOKEN)).toBeNull();
    for (const bad of [`${TOKEN} x`, `"${TOKEN}"`]) expect(tokenShapeError(bad)).not.toContain(TOKEN);
  });

  it('is stored encrypted, never returned, and Meta is asked who it is first', async () => {
    const { svc, prisma, audit } = setup();
    const calls = graph(GOOD);
    const r = await svc.saveToken('u1', `  ${TOKEN}\n`);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
    expect(prisma.conn.meta.refreshCipher).toBeTruthy();
    expect(prisma.conn.meta.refreshCipher).not.toContain(TOKEN);
    expect(prisma.conn.meta).toMatchObject({ accountLabel: 'Fluke_Claude', status: 'active', scopes: ['ads_management', 'ads_read', 'read_insights'] });
    expect(JSON.stringify(audit.log.mock.calls)).not.toContain(TOKEN);
    expect(JSON.stringify(await svc.status())).not.toContain(TOKEN);
    // the token rides in the header, never in a URL
    expect(calls.every((c) => !c.url.includes(TOKEN) && c.init.headers.Authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  it('is refused when Meta refuses it, and nothing is stored', async () => {
    const { svc, prisma } = setup();
    graph({ '/me': { status: 400, body: { error: { code: 190, message: 'Error validating access token' } } } });
    await expect(svc.saveToken('u1', TOKEN)).rejects.toThrow(/Meta refused the token \(190/);
    expect(prisma.conn.meta).toBeUndefined();
  });

  it('is refused without ads_read — the report and campaigns could not be read', async () => {
    const { svc, prisma } = setup();
    graph({ ...GOOD, '/me/permissions': { body: { data: [{ permission: 'pages_show_list', status: 'granted' }] } } });
    await expect(svc.saveToken('u1', TOKEN)).rejects.toThrow(/lacks ads_read/);
    expect(prisma.conn.meta).toBeUndefined();
  });

  it('a token that could write is accepted but named on the page', () => {
    const c = classifyPermissions(grantedPermissions(GOOD['/me/permissions'].body));
    expect(c.write).toEqual(['ads_management']);
    expect(c.missingRequired).toEqual([]);
    expect(c.missingPhase1).toContain('pages_show_list'); // declined is not granted
  });

  it('carries appsecret_proof when the app secret is set', async () => {
    const { svc } = setup();
    process.env.META_APP_SECRET = 'secret-of-the-app';
    const calls = graph(GOOD);
    await svc.saveToken('u1', TOKEN);
    const proof = appSecretProof(TOKEN, 'secret-of-the-app')!;
    expect(calls.every((c) => new URL(c.url).searchParams.get('appsecret_proof') === proof)).toBe(true);
    delete process.env.META_APP_SECRET;
  });
});

describe('the assets the system user can see', () => {
  it('ad accounts the report was already configured with start enabled, under their configured label', async () => {
    const { svc, prisma } = setup();
    graph(GOOD);
    await svc.saveToken('u1', TOKEN);
    const by = (id: string) => prisma.assets.find((a) => a.metaId === id);
    expect(by('746251493535165')).toMatchObject({ kind: 'ad_account', enabled: true, label: 'Online Marketing 2023', status: 'active', businessName: 'GTG marketing 2021' });
    expect(by('1540294691175804')).toMatchObject({ enabled: true, label: 'Harmonia' });
    expect(by('555')).toMatchObject({ enabled: false, label: null, status: 'closed' });
    // Pages, Instagram and WhatsApp start off
    expect(by('101')).toMatchObject({ kind: 'page', enabled: false, tasks: ['ANALYZE'] });
    expect(by('178')).toMatchObject({ kind: 'instagram', name: '@harmonia', parentId: '101', enabled: false });
    expect(by('300')).toMatchObject({ kind: 'whatsapp_business', enabled: false });
  });

  it('a re-read keeps the administrator’s choices, and marks what the token no longer sees', async () => {
    const { svc, prisma } = setup();
    graph(GOOD);
    await svc.saveToken('u1', TOKEN);
    const page = prisma.assets.find((a) => a.metaId === '101');
    await svc.updateAsset('u1', page.id, { enabled: true, label: 'Harmonia Page' });
    graph({ ...GOOD, '/me/adaccounts': { body: { data: [GOOD['/me/adaccounts'].body.data[0]] } } });
    await svc.discover('u1');
    expect(page).toMatchObject({ enabled: true, label: 'Harmonia Page' });
    expect(prisma.assets.find((a) => a.metaId === '1540294691175804')).toMatchObject({ visible: false });
    await expect(svc.updateAsset('u1', prisma.assets.find((a) => a.metaId === '555').id, { enabled: true })).rejects.toThrow(/can no longer see/);
  });

  it('a failed read of one kind does not mark that kind as gone', async () => {
    const { svc, prisma } = setup();
    graph(GOOD);
    await svc.saveToken('u1', TOKEN);
    graph({ ...GOOD, '/me/accounts': { status: 500, body: { error: { code: 2, message: 'Service temporarily unavailable' } } } });
    const r = await svc.discover('u1');
    expect(r.warnings.join()).toMatch(/Pages: 2 Service temporarily unavailable/);
    expect(prisma.assets.filter((a) => a.kind === 'page' || a.kind === 'instagram').every((a) => a.visible)).toBe(true);
  });

  it('a system user (empty /me/businesses) still finds WhatsApp, through its ad accounts’ business — owned and shared (27 Nov 2026)', async () => {
    const { svc, prisma } = setup();
    graph(GOOD);
    await svc.saveToken('u1', TOKEN);
    graph({
      ...GOOD,
      '/me/businesses': { body: { data: [] } },
      '/9/owned_whatsapp_business_accounts': { body: { data: [{ id: '941382911794343', name: 'Global Top Group' }] } },
      '/9/client_whatsapp_business_accounts': { body: { data: [{ id: '301', name: 'Shared WhatsApp' }] } },
      '/941382911794343/phone_numbers': { body: { data: [{ id: '777', display_phone_number: '+66 80 000 0000', verified_name: 'Global Top Group' }] } },
    });
    const r = await svc.discover('u1');
    expect(r.found).toMatchObject({ whatsapp_business: 2, whatsapp_number: 1 });
    expect(prisma.assets.find((a) => a.metaId === '941382911794343')).toMatchObject({ kind: 'whatsapp_business', businessName: 'GTG marketing 2021', enabled: false });
    expect(prisma.assets.find((a) => a.metaId === '777')).toMatchObject({ kind: 'whatsapp_number', parentId: '941382911794343', enabled: false });
  });

  it('no business anywhere, or none with WhatsApp, is said out loud — not an empty list and silence', async () => {
    const { svc } = setup();
    graph(GOOD);
    await svc.saveToken('u1', TOKEN);
    graph({ ...GOOD, '/me/businesses': { body: { data: [] } }, '/me/adaccounts': { body: { data: [] } } });
    expect((await svc.discover('u1')).warnings.join()).toMatch(/named no business/);
    graph({ ...GOOD, '/9/owned_whatsapp_business_accounts': { body: { data: [] } } });
    expect((await svc.discover('u1')).warnings.join()).toMatch(/none found in GTG marketing 2021/);
    expect(businessesFrom([{ id: '9', name: 'A' }, { id: '9' }, null, { id: 'x' }, { id: 10, name: 'B' }])).toEqual([{ id: '9', name: 'A' }, { id: '10', name: 'B' }]);
  });

  it('a label cannot break the report’s account list', () => {
    expect(cleanLabel('  Harmonia   City ')).toBe('Harmonia City');
    expect(cleanLabel('')).toBeNull();
    expect(() => cleanLabel('A=B')).toThrow(/; = or ,/);
    expect(() => cleanLabel('x'.repeat(61))).toThrow(/60/);
  });

  it('maps Meta rows without inventing ids', () => {
    expect(adAccountsFrom([{ id: 'act_12', name: 'A' }, { name: 'no id' }])).toHaveLength(1);
    expect(pagesFrom([{ id: 'abc' }, { id: '5', name: 'P' }])).toHaveLength(1);
    expect(initialAdAccount('9', [{ label: 'X', id: '9' }])).toEqual({ label: 'X', enabled: true });
  });
});

describe('the Marketing Report uses the saved token', () => {
  it('saved token and enabled accounts win over the deploy secret', async () => {
    const { svc, prisma } = setup();
    process.env.META_ADS_TOKEN = 'from-the-secret';
    graph(GOOD);
    await svc.saveToken('u1', TOKEN);
    const client = new MetaAdsClient(svc);
    await client.refresh(true);
    expect(client.token).toBe(TOKEN);
    expect(client.source).toBe('settings');
    expect(client.accounts.map((a) => a.label).sort()).toEqual(['Harmonia', 'Online Marketing 2023']);
    // nothing enabled here → the deploy's list, so a token alone switches the report on
    prisma.assets.forEach((a) => { a.enabled = false; });
    await client.refresh(true);
    expect(client.accounts).toHaveLength(3);
    delete process.env.META_ADS_TOKEN;
  });

  it('with nothing saved it behaves exactly as before', async () => {
    const { svc } = setup();
    process.env.META_ADS_TOKEN = 'from-the-secret';
    const client = new MetaAdsClient(svc);
    await client.refresh(true);
    expect(client.token).toBe('from-the-secret');
    expect(client.source).toBe('secret');
    delete process.env.META_ADS_TOKEN;
  });

  it('a rejected token stays latched, but a newly saved one is tried at once', async () => {
    const { svc } = setup();
    graph(GOOD);
    await svc.saveToken('u1', TOKEN);
    const client = new MetaAdsClient(svc);
    await client.refresh(true);
    graph({ '/act_746251493535165/insights': { status: 400, body: { error: { code: 190, message: 'expired' } } } });
    await expect(client.insights({ label: 'GTG', id: '746251493535165' }, 'campaign', '2026-11-01', '2026-11-02')).rejects.toThrow(/190/);
    expect(client.tokenRejected).toBe(true);
    graph(GOOD);
    await svc.saveToken('u1', `EAAC${'y'.repeat(120)}`);
    await client.refresh(true);
    expect(client.tokenRejected).toBe(false);
  });
});

describe('phase 1 cannot change anything at Meta', () => {
  it('the connection service has one HTTP verb, GET', () => {
    const s = src('integrations/meta/meta-connection.service.ts');
    expect(s).not.toMatch(/method:\s*['"](POST|DELETE|PUT|PATCH)/i);
    expect(s.match(/fetch\(/g)).toHaveLength(1);
  });

  it('administrators connect; marketing and managers see the state', () => {
    const c = src('integrations/meta/meta.controller.ts');
    expect(c).toMatch(/@Roles\('admin', 'super_admin'\)\n  @Put\('token'\)/);
    expect(c).toMatch(/@Roles\('admin', 'super_admin'\)\n  @Patch\('assets\/:id'\)/);
    expect(c).toMatch(/@Roles\('admin', 'super_admin'\)\n  @Delete\('connection'\)/);
    expect(c).toMatch(/@Roles\('admin', 'super_admin', 'manager', 'marketing'\)\n  @Get\('status'\)/);
  });
});
