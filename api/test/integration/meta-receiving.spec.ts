import { encryptWithKey } from '../../src/social/token-crypto';
import { MetaConnectionService } from '../../src/integrations/meta/meta-connection.service';
import { MetaReceivingService } from '../../src/integrations/meta/meta-receiving.service';
import { fieldsWithMessages, fieldsWithoutMessages, linkFrom, webhookAddress, webhooksFrom } from '../../src/integrations/meta/meta-receiving.rules';

/**
 * Settings -> Meta -> Receive messages (2026-12-08): what Meta has now, and the link between an account
 * and the app. The fake Graph API below keeps the links itself, so each test reads back what was sent.
 */
const KEY = 'k'.repeat(32);
const SYS = `EAAB${'s'.repeat(120)}`;
const SECRET = 'secret-of-the-app';
const APP = '2932';
const APP_TOKEN = `${APP}|${SECRET}`;
const OURS = 'https://agency.chaithanin.com/api/meta/webhook';

const ASSETS = [
  { id: 'w1', kind: 'whatsapp_business', metaId: '9413', name: 'Global Top Group', parentId: null, enabled: false, visible: true },
  { id: 'n1', kind: 'whatsapp_number', metaId: '777', name: '+1 555', parentId: '9413', enabled: true, visible: true },
  { id: 'w2', kind: 'whatsapp_business', metaId: '1016', name: 'WApp Business', parentId: null, enabled: false, visible: true },
  { id: 'n2', kind: 'whatsapp_number', metaId: '778', name: '+66 61', parentId: '1016', enabled: false, visible: true },
  { id: 'p1', kind: 'page', metaId: '101', name: 'Harmonia', parentId: null, enabled: true, visible: true },
  { id: 'p2', kind: 'page', metaId: '102', name: 'Old Page', parentId: null, enabled: false, visible: true },
  { id: 'i2', kind: 'instagram', metaId: '178', name: '@old', parentId: '102', enabled: false, visible: true },
  { id: 'p3', kind: 'page', metaId: '103', name: 'Gone Page', parentId: null, enabled: true, visible: false },
  { id: 'a1', kind: 'ad_account', metaId: '555', name: 'Ads', parentId: null, enabled: true, visible: true },
];

type Call = { method: string; path: string; token: string; params: URLSearchParams; url: string };

/** Meta, as far as this feature goes. `subs` holds each account's apps; a Page's saved list replaces the old one, or joins it with `adds`. */
function world(over: { subs?: Record<string, any[]>; fail?: Record<string, { status?: number; body?: unknown; drop?: boolean; hang?: boolean }>; hooks?: any[]; deaf?: boolean; adds?: boolean } = {}) {
  process.env.INTEGRATION_TOKEN_KEY = KEY;
  process.env.META_APP_SECRET = SECRET;
  delete process.env.APP_URL;
  delete process.env.META_WRITES_DISABLED;
  delete process.env.META_LEADS_DISABLED;
  const assets = ASSETS.map((a) => ({ ...a }));
  const subs: Record<string, any[]> = { 9413: [], 1016: [], 101: [], 102: [], ...over.subs };
  const calls: Call[] = [];
  const wa = (id: string, name: string) => ({ whatsapp_business_api_data: { id, name, link: 'x' } });
  (global as any).fetch = jest.fn(async (raw: string, init: any = {}) => {
    const url = new URL(raw);
    const path = url.pathname.replace(/^\/v[\d.]+/, '');
    const method = init.method ?? 'GET';
    const params = method === 'POST' ? new URLSearchParams(init.body) : url.searchParams;
    const token = String(init.headers.Authorization).replace('Bearer ', '');
    calls.push({ method, path, token, params, url: raw });
    const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
    const f = over.fail?.[`${method} ${path}`];
    if (f?.drop) throw new Error('socket hang up');
    if (f?.hang) return new Promise(() => undefined);
    if (f) return reply(f.body, f.status ?? 400);
    if (path === '/app') return reply({ id: APP, name: 'Claude API' });
    if (path === '/me/accounts') return reply({ data: [{ id: '101', access_token: 'PAGE-101' }, { id: '102', access_token: 'PAGE-102' }] });
    if (path === `/${APP}/subscriptions`) return token === APP_TOKEN ? reply({ data: over.hooks ?? [] }) : reply({ error: { code: 15, message: 'app token needed' } }, 400);
    const id = /^\/(\d+)\/subscribed_apps$/.exec(path)?.[1];
    if (!id || !subs[id]) return reply({ error: { code: 803, message: 'unknown' } }, 404);
    const page = id.length === 3;
    if (method === 'GET') return reply({ data: subs[id] });
    if (!over.deaf) {
      const rest = subs[id].filter((r) => (page ? r.id : r.whatsapp_business_api_data.id) !== APP);
      const had: string[] = over.adds ? subs[id].find((r) => r.id === APP)?.subscribed_fields ?? [] : [];
      subs[id] = method === 'DELETE' ? rest : [...rest, page ? { id: APP, name: 'Claude API', subscribed_fields: [...new Set([...had, ...params.get('subscribed_fields')!.split(',')])] } : wa(APP, 'Claude API')];
    }
    return reply({ success: true });
  });
  const match = (a: any, where: any) => Object.entries(where ?? {}).every(([k, v]: any) => (v && typeof v === 'object' ? v.in.includes(a[k]) : a[k] === v));
  const prisma = {
    integrationConnection: { findUnique: async () => ({ provider: 'meta', status: 'active', refreshCipher: encryptWithKey(KEY, SYS), scopes: [] }) },
    metaAsset: {
      findUnique: async ({ where }: any) => assets.find((a) => a.id === where.id) ?? null,
      findFirst: async ({ where }: any) => assets.find((a) => match(a, where)) ?? null,
      findMany: async ({ where }: any) => assets.filter((a) => match(a, where)),
    },
    // a chat held in respond.io did not come through Meta's webhook
    inboxConversation: { groupBy: async ({ where }: any) => (where?.NOT?.accountId?.startsWith === 'respondio:' ? [{ channel: 'whatsapp', _max: { lastInAt: new Date('2026-12-08T09:00:00Z') } }, { channel: 'line', _max: { lastInAt: new Date() } }] : []) },
  };
  const audit = { log: jest.fn() };
  const svc = new MetaReceivingService(prisma as any, audit as any, new MetaConnectionService(prisma as any, audit as any));
  const writes = () => calls.filter((c) => c.method !== 'GET');
  return { svc, audit, assets, subs, calls, writes, wa };
}
const OK = { noEchoes: false, sendsTo: null, others: [], error: null };
afterAll(() => { for (const k of ['META_APP_SECRET', 'META_WRITES_DISABLED', 'META_LEADS_DISABLED']) delete process.env[k]; });

describe('what Meta has now', () => {
  it('each channel: the webhook, and the last message that really arrived', async () => {
    const w = world({ hooks: [
      { object: 'whatsapp_business_account', callback_url: OURS, active: true, fields: [{ name: 'messages', version: 'v21.0' }] },
      { object: 'page', callback_url: 'https://hooks.other-chat.example/x?key=1', active: true, fields: ['messages'] },
    ] });
    const s = await w.svc.status();
    expect(s.callbackUrl).toBe(OURS);
    expect(s.channels).toEqual([
      { channel: 'whatsapp', state: 'ready', host: null, missing: [], lastMessageAt: new Date('2026-12-08T09:00:00Z') },
      { channel: 'facebook', state: 'elsewhere', host: 'hooks.other-chat.example', missing: [], lastMessageAt: null },
      { channel: 'instagram', state: 'off', host: null, missing: [], lastMessageAt: null },
    ]);
    expect(w.writes()).toEqual([]); // looking changes nothing
  });

  it('each visible account: linked, not linked, and who else is on it', async () => {
    const w = world({ subs: {
      9413: [{ whatsapp_business_api_data: { id: '1', name: 'Other Chat' } }, { whatsapp_business_api_data: { id: APP, name: 'Claude API' } }],
      101: [{ id: APP, name: 'Claude API', subscribed_fields: ['leadgen'] }],
    } });
    const s = await w.svc.status();
    expect(s.accounts.map((a) => [a.id, a.state, a.others])).toEqual([
      ['w1', 'linked', ['Other Chat']], ['w2', 'not_linked', []],
      ['p1', 'not_linked', []], // on the app for Lead Ads only: its messages do not come
      ['p2', 'not_linked', []],
    ]);
  });

  it('one account Meta will not answer for does not hide the others', async () => {
    const w = world({ fail: {
      'GET /101/subscribed_apps': { drop: true },
      'GET /1016/subscribed_apps': { body: { error: { code: 200, message: 'no permission' } } },
    } });
    const by = Object.fromEntries((await w.svc.status()).accounts.map((a) => [a.id, a]));
    expect(by.p1).toMatchObject({ state: 'unknown', error: expect.stringMatching(/No answer from Meta/) });
    expect(by.w2).toMatchObject({ state: 'unknown', error: '200 no permission' });
    expect(by.w1.state).toBe('not_linked');
  });

  it('cannot be read is never shown as "not set up"', async () => {
    const refused = await world({ fail: { [`GET /${APP}/subscriptions`]: { body: { error: { code: 1, message: 'later' } } } } }).svc.status();
    expect(refused.channels.every((c) => c.state === 'unknown')).toBe(true);
    expect(refused.webhookError).toBe('1 later');
    const noApp = await world({ fail: { 'GET /app': { body: { error: { code: 190, message: 'expired' } } } } }).svc.status();
    expect(noApp).toMatchObject({ app: null, webhookError: '190 expired', accounts: [] });
  });

  it('an account Meta never answers about is given up after 12 seconds, not 30', async () => {
    jest.useFakeTimers();
    try {
      const w = world({ fail: { 'GET /1016/subscribed_apps': { hang: true } } });
      const s = w.svc.status();
      await jest.advanceTimersByTimeAsync(11_000);
      expect(await Promise.race([s, Promise.resolve('waiting')])).toBe('waiting');
      await jest.advanceTimersByTimeAsync(1_100);
      const by = Object.fromEntries((await s).accounts.map((a) => [a.id, a]));
      expect(by.w2).toMatchObject({ state: 'unknown', error: 'No answer from Meta (nothing in 12 seconds)' });
      expect(by.w1.state).toBe('not_linked');
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('an answer cut off on the way is "could not check", not "nothing there"', async () => {
    const cut = { status: 200, body: null };
    const s = await world({ fail: { 'GET /101/subscribed_apps': cut, [`GET /${APP}/subscriptions`]: cut } }).svc.status();
    expect(s.accounts.find((a) => a.id === 'p1')).toMatchObject({ state: 'unknown', error: 'Meta’s answer could not be read' });
    expect(s.channels.every((c) => c.state === 'unknown')).toBe(true);
  });

  it('says when the server throws away what arrives', async () => {
    const w = world();
    expect((await w.svc.status()).paused).toBe(false);
    process.env.META_LEADS_DISABLED = 'true';
    expect((await w.svc.status()).paused).toBe(true);
  });

  it('no token and no secret in the answer, in a URL or in the history', async () => {
    const w = world();
    const said = JSON.stringify([await w.svc.status(), await w.svc.start('u1', 'p1'), await w.svc.stop('u1', 'p1'), w.audit.log.mock.calls]);
    for (const secret of [SYS, SECRET, 'PAGE-101']) {
      expect(said).not.toContain(secret);
      expect(w.calls.every((c) => !decodeURIComponent(c.url).includes(secret))).toBe(true);
    }
  });
});

describe('linking', () => {
  it('a WhatsApp account, with the system user’s token; the answer is what Meta shows afterwards', async () => {
    const w = world();
    expect(await w.svc.start('u1', 'w1')).toEqual({ id: 'w1', state: 'linked', ...OK });
    expect(w.writes().map((c) => [c.method, c.path, c.token])).toEqual([['POST', '/9413/subscribed_apps', SYS]]);
    expect(w.audit.log).toHaveBeenCalledWith('u1', 'update', 'meta_asset', 'w1', { name: 'Global Top Group', kind: 'whatsapp_business', metaId: '9413', receiving: true, result: 'linked' });
  });

  it('a Page, with its own token, keeping what it already sends', async () => {
    const w = world({ subs: { 101: [{ id: APP, subscribed_fields: ['leadgen'] }, { id: '7', name: 'Other Chat', subscribed_fields: ['messages'] }] } });
    expect(await w.svc.start('u1', 'p1')).toMatchObject({ state: 'linked', others: ['Other Chat'] });
    expect(w.writes().map((c) => [c.path, c.token, c.params.get('subscribed_fields')])).toEqual([['/101/subscribed_apps', 'PAGE-101', 'leadgen,messages,message_echoes']]);
    expect(w.subs[101].some((r) => r.id === '7')).toBe(true);
  });

  it('is refused while nothing of the account is enabled here: its messages would be sent for nothing', async () => {
    const w = world();
    await expect(w.svc.start('u1', 'w2')).rejects.toThrow(/Enable one of this account’s numbers first/);
    await expect(w.svc.start('u1', 'p2')).rejects.toThrow(/Enable the Page or its Instagram account first/);
    expect(w.writes()).toEqual([]);
    w.assets.find((a) => a.id === 'i2')!.enabled = true; // Instagram comes with its Page
    expect((await w.svc.start('u1', 'p2')).state).toBe('linked');
  });

  it('only a WhatsApp account or Page the token still sees', async () => {
    const w = world();
    for (const id of ['a1', 'n1', 'nope', '9413']) await expect(w.svc.start('u1', id)).rejects.toThrow(/No such/);
    await expect(w.svc.start('u1', 'p3')).rejects.toThrow(/can no longer see/);
    expect(w.calls).toEqual([]);
  });

  it.each([['no answer', { drop: true }], ['half an answer', { status: 200, body: null }], ['an answer without the list', { status: 200, body: {} }]])('a Page whose present list cannot be read is left alone: %s', async (_, bad) => {
    const w = world({ subs: { 101: [{ id: APP, subscribed_fields: ['leadgen', 'messages'] }] }, fail: { 'GET /101/subscribed_apps': bad } });
    await expect(w.svc.start('u1', 'p1')).rejects.toThrow(/could not be asked/);
    await expect(w.svc.stop('u1', 'p1')).rejects.toThrow(/could not be asked/);
    expect(w.writes()).toEqual([]);
  });

  it('is refused while the app’s webhook sends the messages to somebody else', async () => {
    const hook = (object: string) => [{ object, callback_url: 'https://hooks.other-chat.example/x', active: true, fields: ['messages'] }];
    for (const [object, id] of [['page', 'p1'], ['instagram', 'p1'], ['whatsapp_business_account', 'w1']]) {
      const w = world({ hooks: hook(object) });
      await expect(w.svc.start('u1', id)).rejects.toThrow(/points to hooks\.other-chat\.example/);
      expect(w.writes()).toEqual([]);
    }
    expect((await world({ hooks: hook('page') }).svc.start('u1', 'w1')).state).toBe('linked'); // another channel's webhook does not matter
  });

  it('a refusal is told in Meta’s words and is not in the history', async () => {
    const w = world({ fail: { 'POST /101/subscribed_apps': { body: { error: { code: 200, message: 'needs pages_messaging' } } } } });
    await expect(w.svc.start('u1', 'p1')).rejects.toThrow('Meta refused: 200 needs pages_messaging');
    expect(w.audit.log).not.toHaveBeenCalled();
  });

  it('accepted but not shown by Meta is not called linked, here or in the history', async () => {
    const w = world({ deaf: true });
    expect((await w.svc.start('u1', 'w1')).state).toBe('not_linked');
    expect(w.audit.log.mock.calls[0][4]).toMatchObject({ receiving: true, result: 'not_linked' });
  });

  it.each([['no answer', { drop: true }], ['half an answer', { status: 200, body: null }]])('the answer to a change is lost (%s): not called a refusal, and the history says unknown', async (_, bad) => {
    const w = world({ fail: { 'POST /9413/subscribed_apps': bad } });
    await expect(w.svc.start('u1', 'w1')).rejects.toThrow(/may have been made: check again/);
    expect(w.audit.log.mock.calls[0][4]).toMatchObject({ receiving: true, result: 'unknown' });
  });

  it('a WhatsApp account Meta gives no answer about can still be linked and unlinked; the answer says accepted, not linked (8 Dec 2026)', async () => {
    const w = world({ fail: { 'GET /9413/subscribed_apps': { drop: true } } });
    expect(await w.svc.start('u1', 'w1')).toMatchObject({ id: 'w1', state: 'unknown', accepted: 'linked' });
    expect(w.subs[9413]).toHaveLength(1);
    expect(await w.svc.stop('u1', 'w1')).toMatchObject({ state: 'unknown', accepted: 'not_linked' });
    expect(w.subs[9413]).toHaveLength(0);
    expect(w.writes().map((c) => [c.method, c.path])).toEqual([['POST', '/9413/subscribed_apps'], ['DELETE', '/9413/subscribed_apps']]);
    expect(w.audit.log.mock.calls.map((c) => c[4].result)).toEqual(['accepted', 'accepted']);
    // a refusal is still a refusal, and an account with no number enabled stays as it is
    const no = world({ fail: { 'GET /9413/subscribed_apps': { drop: true }, 'POST /9413/subscribed_apps': { body: { error: { code: 200, message: 'no' } } }, 'GET /1016/subscribed_apps': { drop: true } } });
    await expect(no.svc.start('u1', 'w1')).rejects.toThrow('Meta refused: 200 no');
    await expect(no.svc.start('u1', 'w2')).rejects.toThrow(/Enable one of/);
  });

  it('a Page without the answers typed at Meta can be linked again to add them', async () => {
    const w = world({ subs: { 101: [{ id: APP, subscribed_fields: ['messages'] }] } });
    expect((await w.svc.status()).accounts.find((a) => a.id === 'p1')).toMatchObject({ state: 'linked', noEchoes: true });
    expect(await w.svc.start('u1', 'p1')).toEqual({ id: 'p1', state: 'linked', ...OK });
  });

  it('META_WRITES_DISABLED stops both changes; looking still works', async () => {
    const w = world();
    process.env.META_WRITES_DISABLED = 'true';
    await expect(w.svc.start('u1', 'w1')).rejects.toThrow(/switched off/);
    await expect(w.svc.stop('u1', 'w1')).rejects.toThrow(/switched off/);
    expect((await w.svc.status()).accounts).toHaveLength(4);
    expect(w.writes()).toEqual([]);
  });
});

describe('unlinking', () => {
  it('a WhatsApp account: this app goes, another one stays', async () => {
    const w = world();
    w.subs[9413] = [w.wa('1', 'Other Chat'), w.wa(APP, 'Claude API')];
    expect(await w.svc.stop('u1', 'w1')).toMatchObject({ state: 'not_linked', others: ['Other Chat'] });
    expect(w.writes().map((c) => [c.method, c.token])).toEqual([['DELETE', SYS]]);
  });

  it('a Page that also sends Lead Ads keeps sending them', async () => {
    const w = world({ subs: { 101: [{ id: APP, subscribed_fields: ['leadgen', 'messages', 'message_echoes'] }] } });
    expect((await w.svc.stop('u1', 'p1')).state).toBe('not_linked');
    expect(w.subs[101][0].subscribed_fields).toEqual(['leadgen']);
  });

  it('when Meta keeps the messages on, the answer and the history say it is still linked', async () => {
    const w = world({ adds: true, subs: { 101: [{ id: APP, subscribed_fields: ['leadgen', 'messages', 'message_echoes'] }] } });
    expect((await w.svc.stop('u1', 'p1')).state).toBe('linked');
    expect(w.audit.log.mock.calls[0][4]).toMatchObject({ receiving: false, result: 'linked' });
  });

  it('what does not send its messages here is left as it is', async () => {
    const w = world({ subs: { 101: [{ id: APP, subscribed_fields: ['leadgen'] }], 102: [{ id: APP }] } });
    for (const id of ['p1', 'p2', 'w1']) expect((await w.svc.stop('u1', id)).state).toBe('not_linked');
    expect(w.writes()).toEqual([]);
  });

  it('a Page that sends only messages is taken off, by the app itself — also after it was switched off here', async () => {
    const w = world({ subs: { 102: [{ id: APP, subscribed_fields: ['messages'] }] } });
    expect((await w.svc.stop('u1', 'p2')).state).toBe('not_linked');
    expect(w.writes().map((c) => [c.method, c.path, c.token])).toEqual([['DELETE', '/102/subscribed_apps', APP_TOKEN]]);
  });
});

describe('the rules', () => {
  it('a webhook counts only when it is on, points here and has messages', () => {
    const all = (row: any) => webhooksFrom([{ object: 'page', callback_url: `${OURS}/`, active: true, fields: [{ name: 'messages' }, 'message_echoes'], ...row }], OURS);
    const of = (row: any) => all(row).facebook.state;
    expect(of({})).toBe('ready');
    expect(all({ fields: ['messages'] }).facebook).toEqual({ state: 'incomplete', host: null, missing: ['message_echoes'] });
    expect(all({ object: 'instagram', fields: ['messages'] }).instagram.state).toBe('ready');
    expect(of({ fields: ['leadgen'] })).toBe('incomplete');
    expect(of({ active: false })).toBe('off');
    expect(of({ callback_url: '' })).toBe('off');
    expect(of({ callback_url: 'https://x.example/api/meta/webhook' })).toBe('elsewhere');
    expect(webhookAddress()).toBe(OURS);
  });

  it('a WhatsApp account that sends its events to an address of its own is not linked here', () => {
    const row = (uri?: string) => [{ whatsapp_business_api_data: { id: APP, name: 'A' }, ...(uri ? { override_callback_uri: uri } : {}) }];
    expect(linkFrom('whatsapp_business', row(), APP, OURS).linked).toBe(true);
    expect(linkFrom('whatsapp_business', row(OURS), APP, OURS).linked).toBe(true);
    expect(linkFrom('whatsapp_business', row('https://x.example/hook?key=1'), APP, OURS)).toMatchObject({ linked: false, sendsTo: 'x.example' });
    expect(linkFrom('page', [null as any, {}], APP, OURS)).toEqual({ linked: false, noEchoes: false, sendsTo: null, fields: [], others: [] });
  });

  it('adding and taking away messages touches nothing else', () => {
    expect(fieldsWithMessages(['leadgen', 'messages'])).toEqual(['leadgen', 'messages', 'message_echoes']);
    expect(fieldsWithoutMessages(['leadgen', 'messages', 'message_echoes', 'feed'])).toEqual(['leadgen', 'feed']);
  });
});
