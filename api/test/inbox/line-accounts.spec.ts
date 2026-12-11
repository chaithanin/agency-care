import { createHmac } from 'crypto';
import { world, as, chat, ago } from './world';
import {
  LINE_SECTIONS, SECTION_LABEL, botMayAnswer, cleanLineAccount, isMainLine, lineAccountIdOf, lineAccountKey, lineChatOf, lineExternalId,
  lineSignatureValid, profileIsFresh, sectionAccounts, sectionOf, webhookAddressOf,
} from '../../src/line-account/line-account.rules';
import { LineOaWebhookController } from '../../src/notification/line-oa-webhook.controller';
import { LineWebhookController } from '../../src/notification/line-webhook.controller';
import { LineService } from '../../src/notification/line.service';
import { decryptWithKey, encryptWithKey } from '../../src/social/token-crypto';
import { LINE_SECTIONS as WEB_SECTIONS, hasLineSections, withoutTab } from '../../../web/src/utils/inbox';

/**
 * LINE official accounts in the Unified Inbox (2026-12-10): each account's own webhook, secret and
 * token; groups; no bot answers in groups; tabs, counts and sections. LINE itself is never called: the
 * fake below answers for it and writes down what was asked, with which token.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const KEY = 'k'.repeat(48);
process.env.INTEGRATION_TOKEN_KEY = KEY;
const enc = (s: string) => encryptWithKey(KEY, s);
const SECRET_A = 'a1'.repeat(16);
const SECRET_B = 'b2'.repeat(16);
const TOKEN_A = `tokenA${'x'.repeat(40)}`;
const TOKEN_B = `tokenB${'y'.repeat(40)}`;
const BOT_A = `U${'a'.repeat(32)}`;
const MAIN_BOT = `U${'0'.repeat(32)}`;
const OA = {
  lineAccount: [
    { id: 'oa1', name: 'GTG Agency Support', section: 'online', enabled: true, secretCipher: enc(SECRET_A), tokenCipher: enc(TOKEN_A), botUserId: BOT_A },
    { id: 'oa2', name: 'Premiere Residence', section: 'juristic', building: 'Premiere Residence', enabled: true, secretCipher: enc(SECRET_B), tokenCipher: enc(TOKEN_B) },
  ],
};
const ont = as('u-ont');
const settle = () => new Promise((r) => setTimeout(r, 40));
// nothing here reaches LINE: a call the fake below does not answer fails the test
beforeEach(() => { jest.spyOn(global, 'fetch').mockImplementation(async (url) => { throw new Error(`Not faked: ${String(url)}`); }); });
afterEach(() => jest.restoreAllMocks());

/** LINE, as far as these accounts use it. `over`: another answer for a path. */
function fakeLine(over: Record<string, (body: any) => Response> = {}) {
  const calls: { path: string; auth: string | undefined; body: any }[] = [];
  const json = (o: object, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  jest.spyOn(global, 'fetch').mockImplementation(async (input: any, init: any = {}) => {
    const path = String(input).replace(/^https:\/\/api(?:-data)?\.line\.me/, '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ path, auth: init.headers?.Authorization, body });
    for (const [k, f] of Object.entries(over)) if (path.startsWith(k)) return f(body);
    let m: RegExpMatchArray | null;
    if ((m = path.match(/^\/v2\/bot\/group\/([^/]+)\/summary$/))) return json({ groupId: m[1], groupName: `Group ${m[1]}`, pictureUrl: 'https://profile.line-scdn.net/g' });
    if ((m = path.match(/^\/v2\/bot\/(?:group|room)\/[^/]+\/member\/([^/]+)$/))) return json({ userId: m[1], displayName: `Member ${m[1]}` });
    if ((m = path.match(/^\/v2\/bot\/profile\/([^/]+)$/))) return json({ userId: m[1], displayName: `Friend ${m[1]}` });
    if (path === '/v2/bot/message/push' || path === '/v2/bot/message/reply') return json({});
    if (/^\/v2\/bot\/message\/\d+\/content$/.test(path)) return new Response(Buffer.alloc(10, 1), { headers: { 'content-type': 'image/jpeg' } });
    return json({ message: 'Not found' }, 404);
  });
  return calls;
}

/** A webhook as LINE sends it, signed with `secret`. */
async function post(ctrl: LineOaWebhookController, id: string, body: object, secret?: string) {
  const raw = Buffer.from(JSON.stringify(body));
  const headers = secret ? { 'x-line-signature': createHmac('sha256', secret).update(raw).digest('base64') } : {};
  const res = { code: 200, body: undefined as unknown, status(c: number) { this.code = c; return this; }, json(b: unknown) { this.body = b; return this; } };
  await ctrl.webhook(id, { rawBody: raw, headers, body } as any, res as any);
  return res;
}
const text = (id: string, said: string, source: object, at = Date.now()) => ({ type: 'message', timestamp: at, source, message: { id, type: 'text', text: said } });
const user = (userId: string) => ({ type: 'user', userId });
const group = (groupId: string, userId?: string) => ({ type: 'group', groupId, ...(userId ? { userId } : {}) });

describe('rules', () => {
  it('each account checks the signature with its own secret, over the exact bytes', () => {
    const raw = Buffer.from('{"destination":"U1","events":[]}');
    const sign = (s: string, b = raw) => createHmac('sha256', s).update(b).digest('base64');
    expect([
      lineSignatureValid(raw, sign(SECRET_A), SECRET_A), lineSignatureValid(raw, sign(SECRET_B), SECRET_A), lineSignatureValid(Buffer.from('{"events":[1]}'), sign(SECRET_A), SECRET_A),
      lineSignatureValid(raw, undefined, SECRET_A), lineSignatureValid(raw, sign(SECRET_A), null), lineSignatureValid(raw, 'short', SECRET_A), lineSignatureValid(undefined, sign(SECRET_A), SECRET_A),
    ]).toEqual([true, false, false, false, false, false, false]);
  });

  it('the main account stays "line"; every other one is line:<id>, with the section of its row', () => {
    expect([lineAccountKey('oa1'), lineAccountIdOf('line:oa1'), lineAccountIdOf('line'), lineAccountIdOf('respondio:5'), lineAccountIdOf('line:'), isMainLine('line'), isMainLine('line:oa1')])
      .toEqual(['line:oa1', 'oa1', null, null, null, true, false]);
    const accounts = [{ id: 'oa1', section: 'online' }, { id: 'oa2', section: 'juristic' }, { id: 'oa3', section: 'sales' }];
    expect(['line', 'line:oa2', 'line:gone', 'respondio:5'].map((a) => sectionOf(a, accounts))).toEqual(['sales', 'juristic', null, null]);
    expect(['sales', 'juristic', 'hr', 'nope', undefined].map((s) => sectionAccounts(s, accounts))).toEqual([['line', 'line:oa3'], ['line:oa2'], [], null, null]);
  });

  it('a group or room is its own chat; the bot answers only one person in their own chat', () => {
    expect([lineChatOf(group('G', 'U')), lineChatOf({ type: 'room', roomId: 'R' }), lineChatOf(user('U')), lineChatOf({ type: 'group' }), lineChatOf(undefined)])
      .toEqual([{ kind: 'group', id: 'G' }, { kind: 'room', id: 'R' }, { kind: 'user', id: 'U' }, null, null]);
    expect([botMayAnswer(user('U')), botMayAnswer(group('G', 'U')), botMayAnswer({ type: 'room', roomId: 'R', userId: 'U' }), botMayAnswer(undefined)]).toEqual([true, false, false, false]);
    // LINE gives every bot in a group the same message id
    expect([lineExternalId('line', '9'), lineExternalId('line:oa1', '9')]).toEqual(['line:9', 'line:oa1:9']);
  });

  it('a name is asked for again after a week, a refusal after a day', () => {
    const now = new Date('2026-12-10T05:00:00Z');
    const at = (h: number) => new Date(now.getTime() - h * 3600_000);
    expect([
      profileIsFresh({ displayName: 'A', fetchedAt: at(6 * 24) }, now), profileIsFresh({ displayName: 'A', fetchedAt: at(8 * 24) }, now),
      profileIsFresh({ displayName: null, fetchedAt: at(23) }, now), profileIsFresh({ displayName: null, fetchedAt: at(25) }, now), profileIsFresh(null, now),
    ]).toEqual([true, false, true, false, false]);
  });

  it('what the administrator typed is checked; an empty secret or token keeps the saved one', () => {
    expect(cleanLineAccount({ name: '  GTG   Agency ', section: 'online', channelId: '1234567890', secret: ` ${SECRET_A} `, token: TOKEN_A }, true))
      .toEqual({ name: 'GTG Agency', section: 'online', channelId: '1234567890', secret: SECRET_A, token: TOKEN_A, enabled: true });
    expect(cleanLineAccount({ name: 'X', section: 'online', token: TOKEN_A }, true)).toEqual({ error: 'The channel secret is needed' });
    expect(cleanLineAccount({ name: 'X', section: 'online', secret: 'has a space in it ok', token: TOKEN_A }, true)).toMatchObject({ error: expect.stringContaining('does not look right') });
    expect(cleanLineAccount({ name: 'X', section: 'finance', secret: SECRET_A, token: TOKEN_A }, true)).toMatchObject({ error: expect.stringContaining('Choose a section') });
    expect(cleanLineAccount({ channelId: '12ab' }, false)).toMatchObject({ error: expect.stringContaining('Channel ID') });
    expect(cleanLineAccount({ secret: '', token: null, building: '' }, false)).toEqual({ building: null });
    expect(webhookAddressOf('oa1', 'https://care.test/')).toBe('https://care.test/api/line/webhook/oa/oa1');
  });

  it('the page offers the same sections as the server', () => {
    expect(WEB_SECTIONS).toEqual(LINE_SECTIONS.map((s) => [s, SECTION_LABEL[s]]));
  });
});

describe('Settings, LINE accounts', () => {
  it('the secret and the token go in, encrypted, and never come back out', async () => {
    const w = world();
    const made = await w.lineAccounts.create('u-mgr', { name: 'GTG Agency Support', section: 'online', secret: SECRET_A, token: TOKEN_A });
    const page = await w.lineAccounts.overview();
    await w.settle();
    for (const out of [made, page, w.db.rows.auditLog]) {
      const said = JSON.stringify(out);
      expect(said).not.toContain(SECRET_A);
      expect(said).not.toContain(TOKEN_A);
      expect(said).not.toContain('Cipher');
    }
    expect(made).toMatchObject({ secretSet: true, tokenSet: true, enabled: true, webhookUrl: expect.stringMatching(new RegExp(`/api/line/webhook/oa/${made.id}$`)) });
    const row = w.db.rows.lineAccount[0];
    expect([decryptWithKey(KEY, row.secretCipher), decryptWithKey(KEY, row.tokenCipher)]).toEqual([SECRET_A, TOKEN_A]);
    expect(w.db.rows.auditLog[0]).toMatchObject({ entity: 'line_account', action: 'create', metadata: { changes: expect.arrayContaining(['channel secret', 'access token']) } });
    expect(page.accounts[0]).toMatchObject({ name: 'GTG Agency Support', section: 'online', createdBy: 'Mali Manager' });
  });

  it('a new token forgets what LINE said about the old one; a channel is connected once; an account with chats is only switched off', async () => {
    const w = world({ ...OA, inboxConversation: [chat('a', { accountId: 'line:oa1' })] });
    w.db.rows.lineAccount[1].channelId = '2000000001';
    await w.lineAccounts.update('u-mgr', 'oa1', { secret: '', token: `${TOKEN_A}2` });
    expect(w.db.rows.lineAccount[0]).toMatchObject({ botUserId: null });
    expect(decryptWithKey(KEY, w.db.rows.lineAccount[0].secretCipher)).toBe(SECRET_A);
    await expect(w.lineAccounts.update('u-mgr', 'oa1', { channelId: '2000000001' })).rejects.toThrow('already connected as Premiere Residence');
    await expect(w.lineAccounts.remove('u-mgr', 'oa1')).rejects.toThrow('Switch it off instead');
    await expect(w.lineAccounts.remove('u-mgr', 'oa2')).resolves.toEqual({ ok: true });
  });

  it('nothing is saved without the encryption key', async () => {
    const w = world();
    process.env.INTEGRATION_TOKEN_KEY = '';
    try {
      await expect(w.lineAccounts.create('u-mgr', { name: 'X', section: 'online', secret: SECRET_A, token: TOKEN_A })).rejects.toThrow('INTEGRATION_TOKEN_KEY');
    } finally { process.env.INTEGRATION_TOKEN_KEY = KEY; }
    expect(w.db.rows.lineAccount ?? []).toEqual([]);
  });

  it('Check asks LINE whose token it is and where its webhooks go, with that account\'s token only', async () => {
    const w = world(OA);
    let endpoint = webhookAddressOf('oa2');
    const calls = fakeLine({
      '/v2/bot/info': () => new Response(JSON.stringify({ userId: `U${'b'.repeat(32)}`, displayName: 'Premiere Residence Juristic', basicId: '@premiere' })),
      '/v2/bot/channel/webhook/endpoint': () => new Response(JSON.stringify({ endpoint, active: true })),
    });
    expect(await w.lineAccounts.check('u-mgr', 'oa2')).toMatchObject({ ok: true, message: null, botName: 'Premiere Residence Juristic' });
    expect(w.db.rows.lineAccount[1]).toMatchObject({ botUserId: `U${'b'.repeat(32)}`, basicId: '@premiere', lastCheckOk: true });
    expect(calls.map((c) => c.auth)).toEqual([`Bearer ${TOKEN_B}`, `Bearer ${TOKEN_B}`]);
    endpoint = 'https://elsewhere.example/hook';
    expect((await w.lineAccounts.check('u-mgr', 'oa2')).message).toContain(`Paste ${webhookAddressOf('oa2')}`);
  });

  it('Check refuses the main account\'s token, and says when LINE refuses one', async () => {
    const w = world(OA);
    fakeLine({ '/v2/bot/info': () => new Response(JSON.stringify({ userId: MAIN_BOT, displayName: 'Agency Care' })) });
    expect(await w.lineAccounts.check('u-mgr', 'oa2')).toEqual({ ok: false, message: expect.stringContaining('main LINE account') });
    fakeLine({ '/v2/bot/info': () => new Response('{"message":"Authentication failed"}', { status: 401 }) });
    expect(await w.lineAccounts.check('u-mgr', 'oa2')).toEqual({ ok: false, message: expect.stringContaining('refused the channel access token') });
    expect(w.db.rows.lineAccount[1]).toMatchObject({ lastCheckOk: false });
  });
});

describe('the webhook of a connected account', () => {
  const setup = (seed: Record<string, any[]> = OA) => {
    const w = world(seed);
    return { w, ctrl: new LineOaWebhookController(w.lineAccounts, w.intake) };
  };

  it('a person\'s message goes to the Inbox only: no bot, no commands, no LINE Contacts; their name is asked with this account\'s token', async () => {
    const { w, ctrl } = setup();
    const calls = fakeLine();
    const res = await post(ctrl, 'oa1', { destination: BOT_A, events: [text('m1', 'help', user('U1')), text('m2', 'status', user('U1'))] }, SECRET_A);
    await settle();
    expect(res.code).toBe(200);
    const c = w.db.rows.inboxConversation;
    expect(c.map((x) => [x.accountId, x.contactId, x.name])).toEqual([['line:oa1', 'U1', 'Friend U1']]);
    expect(w.db.rows.inboxMessage.map((m) => [m.externalId, m.text])).toEqual([['line:oa1:m1', 'help'], ['line:oa1:m2', 'status']]);
    expect(calls.map((x) => [x.path, x.auth])).toEqual([['/v2/bot/profile/U1', `Bearer ${TOKEN_A}`]]);
    expect(w.sent.line).toEqual([]);
    expect(w.db.rows.lineContact ?? []).toEqual([]);
    expect(w.db.rows.lineAccount[0].lastEventAt).toBeInstanceOf(Date);
  });

  it('refused: another account\'s secret, no signature, an unknown account, a message meant for another bot', async () => {
    const { w, ctrl } = setup();
    fakeLine();
    const body = { destination: BOT_A, events: [text('m1', 'Hi', user('U1'))] };
    const codes = [
      (await post(ctrl, 'oa1', body, SECRET_B)).code, (await post(ctrl, 'oa1', body)).code, (await post(ctrl, 'nope', body, SECRET_A)).code,
      (await post(ctrl, '../oa1', body, SECRET_A)).code, (await post(ctrl, 'oa1', { ...body, destination: `U${'c'.repeat(32)}` }, SECRET_A)).code,
    ];
    await settle();
    expect(codes).toEqual([403, 403, 403, 403, 403]);
    expect(w.db.rows.inboxMessage ?? []).toEqual([]);
  });

  it('switched off: LINE\'s Verify still succeeds, and nothing is kept', async () => {
    const { w, ctrl } = setup({ lineAccount: [{ ...OA.lineAccount[0], enabled: false }] });
    fakeLine();
    expect((await post(ctrl, 'oa1', { destination: BOT_A, events: [text('m1', 'Hi', user('U1'))] }, SECRET_A)).code).toBe(200);
    await settle();
    expect(w.db.rows.inboxMessage ?? []).toEqual([]);
  });

  it('the bot id LINE first names is kept, and checked from then on', async () => {
    const { w, ctrl } = setup();
    fakeLine();
    const bot = `U${'b'.repeat(32)}`;
    expect((await post(ctrl, 'oa2', { destination: bot, events: [] }, SECRET_B)).code).toBe(200);
    await settle();
    expect(w.db.rows.lineAccount[1].botUserId).toBe(bot);
    expect((await post(ctrl, 'oa2', { destination: BOT_A, events: [] }, SECRET_B)).code).toBe(403);
  });
});

describe('LINE groups', () => {
  it('joined: the group is a chat at once, named by LINE, with nothing waiting on us', async () => {
    const w = world(OA);
    const ctrl = new LineOaWebhookController(w.lineAccounts, w.intake);
    fakeLine();
    await post(ctrl, 'oa2', { events: [{ type: 'join', timestamp: Date.now(), source: group('G1') }] }, SECRET_B);
    await settle();
    expect(w.db.rows.inboxConversation[0]).toMatchObject({ accountId: 'line:oa2', contactId: 'G1', groupKind: 'group', name: 'Group G1', status: 'resolved', lastText: 'Our account joined this group', leftAt: null });
  });

  it('each line says who wrote it; a member\'s name is asked of LINE once, not for every message', async () => {
    const w = world(OA);
    const calls = fakeLine();
    for (const [id, u] of [['1', 'U1'], ['2', 'U2'], ['3', 'U1'], ['4', 'U1']]) await w.intake.lineEvent('line:oa2', text(id, `line ${id}`, group('G1', u)));
    expect(w.db.rows.inboxMessage.map((m) => [m.text, m.senderId, m.senderName])).toEqual([
      ['line 1', 'U1', 'Member U1'], ['line 2', 'U2', 'Member U2'], ['line 3', 'U1', 'Member U1'], ['line 4', 'U1', 'Member U1'],
    ]);
    expect(calls.map((c) => c.path).sort()).toEqual(['/v2/bot/group/G1/member/U1', '/v2/bot/group/G1/member/U2', '/v2/bot/group/G1/summary']);
    expect(calls.every((c) => c.auth === `Bearer ${TOKEN_B}`)).toBe(true);
    const id = w.db.rows.inboxConversation[0].id;
    const o = await w.inbox.open(ont, id);
    expect(o.chat).toMatchObject({ name: 'Group G1', group: 'group', left: false, section: 'juristic', account: 'Premiere Residence' });
    expect(o.messages.map((m: any) => m.by)).toEqual(['Member U1', 'Member U2', 'Member U1', 'Member U1']);
  });

  it('an answer goes to the whole group, from the account the group is on', async () => {
    const w = world(OA);
    fakeLine();
    await w.intake.lineEvent('line:oa2', text('1', 'Lift is broken', group('G1', 'U1')));
    await w.inbox.send(ont, w.db.rows.inboxConversation[0].id, 'A technician is on the way');
    expect(w.sent.lineFrom).toEqual([{ token: TOKEN_B, to: 'G1', text: 'A technician is on the way' }]);
    expect(w.sent.line).toEqual([]);
  });

  it('left: the chat stays, and nothing can be sent there until the account is added again', async () => {
    const w = world(OA);
    fakeLine();
    await w.intake.lineEvent('line:oa2', text('1', 'Hello', group('G1', 'U1')));
    await w.intake.lineEvent('line:oa2', { type: 'leave', timestamp: Date.now(), source: group('G1') });
    const id = w.db.rows.inboxConversation[0].id;
    expect((await w.inbox.open(ont, id)).reply).toMatchObject({ can: false, why: 'left' });
    await expect(w.inbox.send(ont, id, 'Hi')).rejects.toThrow('no longer in this group');
    await w.intake.lineEvent('line:oa2', { type: 'join', timestamp: Date.now(), source: group('G1') });
    expect(w.db.rows.inboxConversation).toHaveLength(1);
    expect((await w.inbox.open(ont, id)).reply).toMatchObject({ can: true, why: null });
  });

  it('a chat room has no name at LINE, and says so', async () => {
    const w = world(OA);
    const calls = fakeLine();
    await w.intake.lineEvent('line:oa1', { type: 'join', timestamp: Date.now(), source: { type: 'room', roomId: 'R1' } });
    expect(calls).toEqual([]);
    const [item] = (await w.inbox.list(ont, {})).items;
    expect(item).toMatchObject({ name: 'LINE chat room, name not recorded', group: 'room' });
  });

  it('a message in a group LINE named nobody in is not kept', async () => {
    const w = world(OA);
    fakeLine();
    await w.intake.lineEvent('line:oa2', text('1', 'Hello', { type: 'group' }));
    expect(w.db.rows.inboxMessage ?? []).toEqual([]);
  });
});

describe('the main account (the staff bot) in a group or chat room', () => {
  // owner, 2026-12-10: the staff bot says nothing there, and its groups and chat rooms are not kept in the Inbox
  const main = (seed: Record<string, any[]> = {}) => {
    const w = world(seed);
    const config = { get: (k: string) => ({ LINE_CHANNEL_ACCESS_TOKEN: 'line-token', LINE_CHANNEL_SECRET: SECRET_A } as Record<string, string>)[k] };
    const none = async () => undefined;
    const ctrl = new LineWebhookController(config as any, w.db as any, w.line, { onFollow: none, onUnfollow: none } as any, { refreshFor: none } as any, { handles: () => true, reply: async () => 'menu' } as any, w.intake);
    /** A webhook to /api/line/webhook as LINE sends it, signed with the main secret. */
    const postMain = async (events: object[]) => {
      const body = { destination: MAIN_BOT, events: events.map((e) => ({ replyToken: 'r', ...e })) };
      const raw = Buffer.from(JSON.stringify(body));
      const res = { code: 200, status(c: number) { this.code = c; return this; }, json() { return this; } };
      await ctrl.webhook({ rawBody: raw, headers: { 'x-line-signature': createHmac('sha256', SECRET_A).update(raw).digest('base64') }, body } as any, res as any);
      await settle();
      return res.code;
    };
    return { w, postMain };
  };
  const nothingKept = (w: ReturnType<typeof world>) => [w.db.rows.inboxConversation ?? [], w.db.rows.inboxMessage ?? [], w.db.rows.lineProfile ?? []];

  it('says nothing and keeps nothing: joining, leaving, messages and buttons, in a group or a chat room', async () => {
    const { w, postMain } = main({ agency: [{ id: 'ag1', name: 'Siam Test', lineBindCode: 'AG-ABCD12', lineUserId: null }] });
    const calls = fakeLine();
    const room = { type: 'room', roomId: 'R9', userId: 'U5' };
    expect(await postMain([
      { type: 'join', timestamp: Date.now(), source: group('G9') },
      ...[['1', 'help'], ['2', 'status'], ['3', 'Lunch?'], ['4', 'AG-ABCD12'], ['5', 'bind']].map(([id, said]) => text(id, said, group('G9', 'U5'))),
      { type: 'postback', timestamp: Date.now(), source: group('G9', 'U5'), postback: { data: 'action=status' } },
      { type: 'join', timestamp: Date.now(), source: { type: 'room', roomId: 'R9' } }, text('6', 'help', room),
      { type: 'postback', timestamp: Date.now(), source: room, postback: { data: 'action=price_list' } },
      { type: 'leave', timestamp: Date.now(), source: group('G9') }, { type: 'leave', timestamp: Date.now(), source: { type: 'room', roomId: 'R9' } },
    ])).toBe(200);
    // no answer, and no question to LINE either: not a name, not a group summary
    expect(calls).toEqual([]);
    expect(nothingKept(w)).toEqual([[], [], []]);
    // a link code said in a group links nobody
    expect(w.db.rows.agency[0]).toMatchObject({ lineUserId: null, lineBindCode: 'AG-ABCD12' });
  });

  it('even asked directly, the Inbox keeps nothing of the main account\'s groups', async () => {
    const w = world();
    fakeLine();
    await w.intake.lineEvent('line', { type: 'join', timestamp: Date.now(), source: group('G9') });
    await w.intake.lineEvent('line', text('1', 'Hello', group('G9', 'U5')));
    await w.intake.lineEvent('line', text('2', 'Hello', user('U5')));
    expect(nothingKept(w)).toEqual([[], [], []]);
  });

  it('the same group line: the staff bot keeps nothing and says nothing, a connected account keeps it', async () => {
    const { w, postMain } = main(OA);
    const oa = new LineOaWebhookController(w.lineAccounts, w.intake);
    const calls = fakeLine();
    const said = text('1', 'Is the lift fixed?', group('G1', 'U1'));
    expect(await postMain([said, text('2', 'help', group('G1', 'U1'))])).toBe(200);
    expect(nothingKept(w)).toEqual([[], [], []]);
    expect(calls).toEqual([]);
    expect((await post(oa, 'oa2', { events: [said] }, SECRET_B)).code).toBe(200);
    await settle();
    expect(w.db.rows.inboxConversation.map((c) => [c.accountId, c.contactId, c.groupKind, c.name])).toEqual([['line:oa2', 'G1', 'group', 'Group G1']]);
    expect(w.db.rows.inboxMessage.map((m) => [m.externalId, m.text, m.senderName])).toEqual([['line:oa2:1', 'Is the lift fixed?', 'Member U1']]);
    expect(calls.filter((c) => c.path === '/v2/bot/message/reply')).toEqual([]);
    expect(calls.every((c) => c.auth === `Bearer ${TOKEN_B}`)).toBe(true);
  });

  it('one person in their own chat: kept, and answered by the bot, as before', async () => {
    const { w, postMain } = main();
    const calls = fakeLine();
    await postMain([text('1', 'hello', user('U7'))]);
    expect(calls.filter((c) => c.path === '/v2/bot/message/reply').map((c) => c.body.messages[0].text)).toEqual(['🤖 Type "help" to see available commands.']);
    expect(w.db.rows.inboxConversation.map((c) => [c.accountId, c.contactId, c.groupKind])).toEqual([['line', 'U7', null]]);
    expect(w.db.rows.inboxMessage.map((m) => [m.externalId, m.text, m.senderName])).toEqual([['line:1', 'hello', null]]);
  });
});

describe('the Inbox: a tab for each LINE account, counts and sections', () => {
  const seed = () => world({
    ...OA,
    inboxConversation: [
      chat('m1'), chat('a1', { accountId: 'line:oa1' }), chat('b1', { accountId: 'line:oa2', contactId: 'G1', groupKind: 'group', name: 'Juristic team' }), chat('b2', { accountId: 'line:oa2' }),
    ],
  });

  it('the main account and each connected one, in section order; an account switched off keeps its tab while it has chats', async () => {
    const w = seed();
    const line = (await w.inbox.channels()).filter((c) => c.channel === 'line');
    expect(line.map((c) => [c.key, c.label, c.section, c.connected])).toEqual([
      ['line:line', 'LINE Agency Care', 'sales', true], ['line:line:oa2', 'LINE Premiere Residence', 'juristic', true], ['line:line:oa1', 'LINE GTG Agency Support', 'online', true],
    ]);
    w.db.rows.lineAccount[0].enabled = false;
    w.db.rows.lineAccount.push({ ...w.db.rows.lineAccount[1], id: 'oa3', name: 'Off and empty', enabled: false });
    const after = (await w.inbox.channels()).filter((c) => c.channel === 'line');
    expect(after.map((c) => [c.key, c.connected, c.note])).toEqual([
      ['line:line', true, null], ['line:line:oa2', true, null], ['line:line:oa1', false, 'This LINE account is switched off in Settings, LINE accounts.'],
    ]);
  });

  it('with no other account, LINE is one tab as before', async () => {
    const w = world();
    expect((await w.inbox.channels()).filter((c) => c.channel === 'line').map((c) => c.key)).toEqual(['line']);
  });

  it('counts for each account; a section filters LINE to its accounts, the main one being Sales', async () => {
    const w = seed();
    await w.inbox.channels();
    const all = await w.inbox.list(ont, {});
    expect(all.counts.channels).toMatchObject({ all: 4, line: 4, 'line:line': 1, 'line:line:oa1': 1, 'line:line:oa2': 2 });
    const ids = async (q: object) => (await w.inbox.list(ont, q)).items.map((c: any) => c.id).sort();
    expect([await ids({ section: 'juristic' }), await ids({ section: 'sales' }), await ids({ section: 'online' }), await ids({ section: 'hr' }), await ids({ channel: 'line:line:oa2' })])
      .toEqual([['b1', 'b2'], ['m1'], ['a1'], [], ['b1', 'b2']]);
    expect((await w.inbox.list(ont, { section: 'juristic' })).counts.states.waiting_us).toBe(2);
    const items = new Map(all.items.map((c: any) => [c.id, c]));
    expect(['m1', 'a1', 'b1'].map((id) => [items.get(id).account, items.get(id).section, items.get(id).group])).toEqual([
      ['Agency Care', 'sales', null], ['GTG Agency Support', 'online', null], ['Premiere Residence', 'juristic', 'group'],
    ]);
  });

  it('the page notices an account whose first chat came after the tabs were read, but not twice', async () => {
    const tab = (key: string, x: object = {}) => ({ key, channel: key.split(':')[0], connected: true, respondIo: false, ...x }) as any;
    expect(withoutTab([tab('line')], { all: 2, line: 2, 'line:line': 2 })).toEqual([]);
    expect(withoutTab([tab('line', { connected: false })], { all: 2, line: 2, 'line:line': 2 })).toEqual(['line']);
    expect(withoutTab([tab('line:line', { section: 'sales' })], { all: 3, line: 3, 'line:line': 2, 'line:line:new': 1 })).toEqual(['line:line:new']);
    expect([hasLineSections([tab('line')]), hasLineSections([tab('line:line', { section: 'sales' })])]).toEqual([false, true]);
  });
});

describe('answers and files go through the chat\'s own account', () => {
  const seed = () => world({ ...OA, inboxConversation: [chat('m1'), chat('a1', { accountId: 'line:oa1' })] });

  it('from the connected account with its token; from the main one as before', async () => {
    const w = seed();
    await w.inbox.send(ont, 'a1', 'We are open until six');
    await w.inbox.send(ont, 'm1', 'Hello from sales');
    expect(w.sent.lineFrom).toEqual([{ token: TOKEN_A, to: 'U-a1', text: 'We are open until six' }]);
    expect(w.sent.line).toEqual([{ to: 'U-m1', text: 'Hello from sales' }]);
    expect(w.db.rows.inboxMessage.map((m) => [m.conversationId, m.direction, m.text])).toEqual([['a1', 'out', 'We are open until six'], ['m1', 'out', 'Hello from sales']]);
  });

  it('LINE\'s refusal is said; an account switched off sends nothing', async () => {
    const w = seed();
    w.line.fails = 'HTTP 429 monthly limit';
    await expect(w.inbox.send(ont, 'a1', 'Hi')).rejects.toThrow('LINE did not send it: HTTP 429 monthly limit');
    w.line.fails = '';
    w.db.rows.lineAccount[0].enabled = false;
    await expect(w.inbox.send(ont, 'a1', 'Hi')).rejects.toThrow('switched off');
    expect(w.db.rows.inboxMessage ?? []).toEqual([]);
    expect(w.sent.lineFrom).toEqual([]);
  });

  it('LineService sends it with that account\'s token, and the LINE master switch stops it as every other message', async () => {
    let on = true;
    const line = new LineService({ get: () => 'line-token' } as any, { channelOn: async () => on } as any);
    const calls = fakeLine({ '/v2/bot/message/push': () => new Response('{"message":"You have reached your monthly limit."}', { status: 429 }) });
    expect(await line.pushTextWithToken(TOKEN_A, 'U-a1', 'Hi')).toBe(false);
    expect(line.takeLastError('U-a1')).toContain('HTTP 429');
    expect(calls.map((c) => [c.path, c.auth, c.body])).toEqual([['/v2/bot/message/push', `Bearer ${TOKEN_A}`, { to: 'U-a1', messages: [{ type: 'text', text: 'Hi' }] }]]);
    on = false;
    expect(await line.pushTextWithToken(TOKEN_A, 'U-a1', 'Hi')).toBe(false);
    expect(line.takeLastError('U-a1')).toBe('The LINE channel is switched off in Notification Center');
    expect(await line.pushTextWithToken('', 'U-a1', 'Hi')).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('a file is fetched with the token of the account it was sent to', async () => {
    const w = seed();
    const calls = fakeLine();
    const m = (id: string, accountId: string) => ({ id, channel: 'line', accountId, type: 'image', sentAt: ago(1), raw: { id: '555' } });
    expect(await w.files.of(m('f1', 'line:oa1'))).toMatchObject({ mime: 'image/jpeg' });
    expect(calls.map((c) => [c.path, c.auth])).toEqual([['/v2/bot/message/555/content', `Bearer ${TOKEN_A}`]]);
    w.db.rows.lineAccount[0].enabled = false;
    expect(await w.files.of(m('f2', 'line:oa1'))).toBeNull();
    expect(await w.files.of(m('f3', 'line:gone'))).toBeNull();
    expect(calls).toHaveLength(1);
  });
});
