import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ZOHO_SCOPES, authorizeUrl, isZohoAccountsUrl, isZohoApiDomain, parseTokenResponse, scopeList,
} from '../../src/integrations/zoho/zoho.rules';
import { ZohoService } from '../../src/integrations/zoho/zoho.service';
import { decryptWithKey, encryptWithKey } from '../../src/social/token-crypto';

/**
 * Zoho CRM "Connect" (owner, 2026-11-26): an administrator signs in on Zoho's page, the server
 * keeps an encrypted refresh token that no person or page ever holds, read-only.
 */
const KEY = 'test-integration-key-0123456789abcdef';

describe('read-only by construction', () => {
  it('every scope requested is a READ scope', () => {
    expect(ZOHO_SCOPES.length).toBeGreaterThan(0);
    for (const s of ZOHO_SCOPES) expect(s).toMatch(/\.READ$/);
  });

  it('the consent URL asks for offline access with a consent screen, on Zoho\'s host', () => {
    const u = new URL(authorizeUrl('https://accounts.zoho.com', 'cid', 'https://agency.chaithanin.com/api/integrations/zoho/callback', 'st8'));
    expect(u.origin).toBe('https://accounts.zoho.com');
    expect(u.pathname).toBe('/oauth/v2/auth');
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('prompt')).toBe('consent');
    expect(u.searchParams.get('state')).toBe('st8');
    expect(scopeList(u.searchParams.get('scope'))).toEqual([...ZOHO_SCOPES]);
  });
});

describe('only Zoho\'s own hosts are ever sent a secret or a token', () => {
  it('accounts servers', () => {
    for (const ok of ['https://accounts.zoho.com', 'https://accounts.zoho.eu/', 'https://accounts.zoho.com.au']) expect(isZohoAccountsUrl(ok)).toBe(true);
    for (const bad of ['http://accounts.zoho.com', 'https://accounts.zoho.com.evil.io', 'https://evil.io/accounts.zoho.com', 'https://accounts.zoho.com/x', 'https://accounts.zoho.com:8443', '', null]) {
      expect(isZohoAccountsUrl(bad as string)).toBe(false);
    }
  });

  it('API hosts', () => {
    expect(isZohoApiDomain('https://www.zohoapis.com')).toBe(true);
    expect(isZohoApiDomain('https://zohoapis.eu')).toBe(true);
    expect(isZohoApiDomain('https://www.zohoapis.com.attacker.net')).toBe(false);
  });

  it('a token answer naming another API host is refused', () => {
    expect(parseTokenResponse(200, { access_token: 'a', api_domain: 'https://evil.io' }).ok).toBe(false);
    // Zoho answers 200 for a bad code
    expect(parseTokenResponse(200, { error: 'invalid_code' })).toEqual({ ok: false, error: 'invalid_code' });
    expect(parseTokenResponse(200, { access_token: 'a', refresh_token: 'r', api_domain: 'https://www.zohoapis.com', expires_in: 3600 }))
      .toMatchObject({ ok: true, refreshToken: 'r', apiDomain: 'https://www.zohoapis.com' });
  });
});

describe('the refresh token', () => {
  it('needs its own configured key — no dev fallback for a real token', () => {
    expect(() => encryptWithKey(undefined, 'x')).toThrow();
    expect(() => encryptWithKey('short', 'x')).toThrow();
    const c = encryptWithKey(KEY, 'refresh-123');
    expect(c).not.toContain('refresh-123');
    expect(decryptWithKey(KEY, c)).toBe('refresh-123');
  });

  function fakes() {
    const rows: Record<string, any> = {};
    const states: Record<string, any> = {};
    const prisma: any = {
      socialOauthState: {
        create: jest.fn(async ({ data }) => { states[data.state] = data; return data; }),
        findUnique: jest.fn(async ({ where }) => states[where.state] ?? null),
        delete: jest.fn(async ({ where }) => { delete states[where.state]; }),
      },
      integrationConnection: {
        findUnique: jest.fn(async ({ where }) => rows[where.provider] ?? null),
        upsert: jest.fn(async ({ where, create, update }) => { rows[where.provider] = rows[where.provider] ? { ...rows[where.provider], ...update } : { ...create }; return rows[where.provider]; }),
        update: jest.fn(async ({ where, data }) => { rows[where.provider] = { ...rows[where.provider], ...data }; return rows[where.provider]; }),
        delete: jest.fn(async ({ where }) => { delete rows[where.provider]; }),
      },
    };
    const audit: any = { log: jest.fn() };
    return { rows, states, prisma, audit };
  }

  const env = { ...process.env };
  let calls: { url: string; body?: string }[] = [];
  beforeEach(() => {
    process.env.ZOHO_CLIENT_ID = 'cid';
    process.env.ZOHO_CLIENT_SECRET = 'csecret';
    process.env.INTEGRATION_TOKEN_KEY = KEY;
    calls = [];
    (global as any).fetch = jest.fn(async (url: string, init: any) => {
      calls.push({ url, body: init?.body });
      const json = (b: unknown, status = 200) => ({ status, json: async () => b });
      if (url.endsWith('/oauth/v2/token')) {
        return json({ access_token: 'acc-1', refresh_token: 'ref-SECRET', api_domain: 'https://www.zohoapis.com', expires_in: 3600, scope: ZOHO_SCOPES.join(' ') });
      }
      if (url.endsWith('/crm/v2.2/org')) return json({ org: [{ id: '843680150', company_name: 'Global Top Group' }] });
      if (url.includes('/actions/count')) return json({ count: 7 });
      return json({}, 404);
    });
  });
  afterEach(() => { process.env = { ...env }; });

  it('is stored encrypted, and neither status nor the test ever returns it', async () => {
    const { rows, prisma, audit } = fakes();
    const svc = new ZohoService(prisma, audit);
    const { url } = await svc.startConnect('u1', 'https://agency.chaithanin.com/api/integrations/zoho/callback');
    const state = new URL(url).searchParams.get('state')!;
    await svc.completeCallback('code-1', state, 'https://accounts.zoho.com', 'https://agency.chaithanin.com/api/integrations/zoho/callback');

    expect(rows.zoho.refreshCipher).toBeTruthy();
    expect(rows.zoho.refreshCipher).not.toContain('ref-SECRET');
    expect(decryptWithKey(KEY, rows.zoho.refreshCipher)).toBe('ref-SECRET');
    expect(rows.zoho.accountLabel).toBe('Global Top Group');

    const status = await svc.status();
    expect(JSON.stringify(status)).not.toContain('ref-SECRET');
    expect(JSON.stringify(status)).not.toContain(rows.zoho.refreshCipher);
    const test = await svc.test('u1');
    expect(JSON.stringify(test)).not.toMatch(/ref-SECRET|acc-1/);
    expect(test.counts.Leads).toBe(7);
    // the audit trail records the connection, never a token
    expect(JSON.stringify(audit.log.mock.calls)).not.toMatch(/ref-SECRET|acc-1|csecret/);
  });

  it('a forged accounts-server is ignored: the secret goes to Zoho\'s default host only', async () => {
    const { prisma, audit } = fakes();
    const svc = new ZohoService(prisma, audit);
    const { url } = await svc.startConnect('u1', 'https://x/cb');
    await svc.completeCallback('c', new URL(url).searchParams.get('state')!, 'https://evil.io', 'https://x/cb');
    const posts = calls.filter((c) => c.body?.includes('client_secret'));
    expect(posts.length).toBeGreaterThan(0);
    for (const p of posts) expect(new URL(p.url).origin).toBe('https://accounts.zoho.com');
  });

  it('a state nobody started, or one used twice, is refused', async () => {
    const { prisma, audit } = fakes();
    const svc = new ZohoService(prisma, audit);
    await expect(svc.completeCallback('c', 'never-issued', undefined, 'https://x/cb')).rejects.toThrow(/Invalid sign-in state/);
    const { url } = await svc.startConnect('u1', 'https://x/cb');
    const st = new URL(url).searchParams.get('state')!;
    await svc.completeCallback('c', st, undefined, 'https://x/cb');
    await expect(svc.completeCallback('c', st, undefined, 'https://x/cb')).rejects.toThrow(/Invalid sign-in state/);
  });

  it('without all three secrets nothing can connect, and the page is told which are missing', async () => {
    delete process.env.ZOHO_CLIENT_SECRET;
    const { prisma, audit } = fakes();
    const svc = new ZohoService(prisma, audit);
    expect(svc.configuration()).toEqual({ configured: false, missing: ['ZOHO_CLIENT_SECRET (secret agency-zoho-client-secret)'] });
    await expect(svc.startConnect('u1', 'https://x/cb')).rejects.toThrow(/not configured/);
  });
});

describe('who may do what', () => {
  const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'integrations', 'zoho', 'zoho.controller.ts'), 'utf8').replace(/\r\n/g, '\n');
  it('connect and disconnect: administrators; status and test: managers too; only the callback and the webhook are public', () => {
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin'\)\n  @Get\('connect'\)/);
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin'\)\n  @Delete\('connection'\)/);
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin', 'manager'\)\n  @Get\('status'\)/);
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin', 'manager'\)\n  @Post\('test'\)/);
    // two public routes, each proving the caller another way: the callback by its one-time state,
    // the webhook (2026-12-03) by ZOHO_WEBHOOK_SECRET - see zoho-sync.spec.ts "the webhook endpoint"
    expect((ctl.match(/@Public\(\)/g) ?? []).length).toBe(2);
    expect(ctl).toMatch(/@Public\(\)\n  @Get\('callback'\)/);
    expect(ctl).toMatch(/@Public\(\)\n  @Throttle\([^\n]*\)\n  @Post\('webhook'\)\n  async webhook[\s\S]{0,400}secretMatches\(/);
  });

  it('the three secrets are optional, so the deploy does not fail before they exist', () => {
    const deploy = readFileSync(join(__dirname, '..', '..', '..', 'deploy.ps1'), 'utf8');
    const optional = deploy.slice(deploy.indexOf('$OPTIONAL_SECRETS'), deploy.indexOf('}', deploy.indexOf('$OPTIONAL_SECRETS')));
    for (const s of ['agency-zoho-client-id', 'agency-zoho-client-secret', 'agency-integration-token-key']) expect(optional).toContain(s);
  });
});
