import { readFileSync } from 'fs';
import { join } from 'path';
import { ago, as, world } from './world';
import {
  ChatFacts, KnownChat, chatChanges, chatFrom, inboxChannelOf, isRespondIoFileUrl, lineFrom, newChat, otherFileHost, respondIoIds, respondIoText,
} from '../../src/inbox/inbox-respondio.rules';

/**
 * respond.io's chats in the Unified Inbox (owner, 2026-12-08: "the chats still do not come into the
 * Unified Inbox"). The sync stores them; here they become chats, and nothing is ever sent back.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const mgr = as('u-mgr');
const ont = as('u-ont');
const DAY = 24;

/** A workspace: a project's Page, an Instagram, a mailbox, TikTok and a WhatsApp number. */
const CHANNELS = [
  { id: 1, name: 'Harmonia City Garden', source: 'facebook' }, { id: 2, name: 'City Garden Tower', source: 'instagram' }, { id: 3, name: 'Sales mailbox', source: 'outlook' },
  { id: 4, name: 'TikTok Business', source: 'tiktok' }, { id: 5, name: 'Main number', source: 'whatsapp_cloud' },
];
/** Ont has a login with the address respond.io knows them by. */
const LOGINS = [{ id: 'u-mgr', name: 'Mali', role: 'manager' }, { id: 'u-ont', name: 'Ont Online', role: 'sales', email: 'Ont@example.com' }];
let seq = 0;
const message = (contactId: number, channelId: number | null, hours: number, text: string | null, x: Record<string, any> = {}) => {
  const sentAt = ago(hours);
  return { id: BigInt(Math.floor(+sentAt / 1000)) * BigInt(1_000_000) + BigInt(++seq), contactId, channelId, traffic: 'incoming', text, sentAt, payload: { message: { type: 'text', text } }, ...x };
};
const answer = (contactId: number, channelId: number, hours: number, text: string, source = 'user', x: Record<string, any> = {}) =>
  message(contactId, channelId, hours, text, { traffic: 'outgoing', payload: { message: { type: 'text', text }, sender: { source, ...(source === 'user' ? { userId: 77 } : {}) } }, ...x });
const person = (id: number, x: Record<string, unknown> = {}) => ({ id, firstName: `Person ${id}`, ...x });
const photo = (url: string) => ({ type: 'attachment', payload: { message: { type: 'attachment', attachment: { type: 'image', url } } } });

const there = (seed: Record<string, any[]>) => world({
  respondIoChannel: CHANNELS, respondIoUser: [{ id: 77, firstName: 'Ont', lastName: 'Online', email: 'ont@example.com' }], ...seed,
});
type World = ReturnType<typeof there>;
const chatOf = (w: World, contactId: number) => w.db.rows.inboxConversation.find((c) => c.contactId === String(contactId))!;
beforeEach(() => { seq = 0; });
afterEach(() => { delete process.env.RESPONDIO_HIDDEN; delete process.env.META_WA_REPLIES_ENABLED; jest.restoreAllMocks(); });

describe('which chats there are', () => {
  it('one for each contact on each channel; mail of people we do not know (inbox-mail-departments.spec.ts), broadcasts and unknown times make none', async () => {
    const w = there({
      respondIoContact: [1, 2, 3, 4, 5, 6].map((id) => person(id)),
      respondIoMessage: [
        message(1, 1, 5, 'Is it free?'), answer(1, 1, 4, 'Yes'), message(1, 2, 3, 'Me again, on Instagram'), message(1, 3, 1, 'Invoice', { type: 'email' }),
        message(2, 3, 1, 'Newsletter', { type: 'email' }),
        answer(3, 1, 1, 'Our new project', 'broadcast'),
        message(4, 1, 1, 'No time', { sentAt: null }),
        message(5, null, 1, 'No channel'),
        answer(6, 4, 1, 'Sent from the phone', 'echo'),
      ],
    });
    expect(await w.rio.follow()).toBe(3);
    expect(w.db.rows.inboxConversation.map((c) => [c.channel, c.accountId, c.contactId, c.lastDirection, c.lastText, c.status])).toEqual([
      ['facebook', 'respondio:1', '1', 'out', 'Yes', 'open'], ['instagram', 'respondio:2', '1', 'in', 'Me again, on Instagram', 'open'], ['tiktok', 'respondio:4', '6', 'out', 'Sent from the phone', 'open'],
    ]);
    expect(w.sent.changed).toEqual([undefined]);
    // the same again changes nothing, and nobody's page is asked to load again
    expect(await w.rio.follow()).toBe(0);
    expect(w.sent.changed).toHaveLength(1);
  });

  it('a workflow or an AI agent answers nobody: the customer still waits on us', async () => {
    const w = there({
      respondIoContact: [person(1)],
      respondIoMessage: [message(1, 1, 2, 'Price?'), answer(1, 1, 1.9, 'We will be with you', 'workflow'), answer(1, 1, 1.8, 'Hi!', 'ai_agent'), answer(1, 1, 1, 'Not sent', 'user', { status: 'failed' })],
    });
    const { items } = await w.inbox.list(mgr, {});
    expect(items).toMatchObject([{ waiting: 'us', lastText: 'Price?' }]);
    const { messages } = await w.inbox.open(mgr, items[0].id);
    expect(messages.map((m) => [m.direction, m.by, m.text])).toEqual([['in', null, 'Price?'], ['out', 'Automatic reply', 'We will be with you'], ['out', 'AI agent', 'Hi!'], ['out', 'Ont Online', 'Not sent']]);
  });

  it('closed there, sorted out as spam, or quiet for a week: it starts out resolved; a follow-up date keeps it open', async () => {
    const w = there({
      customerLead: [{ id: 'c1', name: 'Ann', nextFollowUpAt: ago(-48) }],
      respondIoContact: [person(1, { status: 'close' }), person(2, { lifecycle: '🚫 Spam / Accidental' }), person(3), person(4), person(5, { blocked: true })],
      respondIoContactLink: [{ respondIoContactId: 4, customerLeadId: 'c1' }],
      respondIoMessage: [message(1, 1, 1, 'a'), message(2, 1, 1, 'b'), message(3, 1, 8 * DAY, 'c'), message(4, 1, 8 * DAY, 'd'), message(5, 1, 1, 'e')],
    });
    expect((await w.inbox.list(mgr, {})).counts.states).toEqual({ waiting_us: 1, waiting_customer: 0, unassigned: 1, resolved: 3, blocked: 1 });
    expect([1, 2, 3, 4].map((id) => chatOf(w, id).status)).toEqual(['resolved', 'resolved', 'resolved', 'open']);
    // nobody did this here, so Activity History has nothing to say
    expect(w.db.rows.auditLog).toEqual([]);
  });

  it('who it is and whose it is: the joined customer, their seller first, then the person respond.io names', async () => {
    const w = there({
      user: LOGINS, agency: [{ id: 'ag1', name: 'Siam Test' }], customerLead: [{ id: 'sold', name: 'Ann', ownerIds: ['e-sal'] }, { id: 'new', name: 'Bob' }],
      respondIoContact: [person(1, { assigneeId: 77 }), person(2, { assigneeId: 77 }), person(3), person(4, { lifecycle: 'Agent' }), person(5, { firstName: null, phone: '+66811112222' }), person(6, { assigneeId: 78 })],
      respondIoContactLink: [{ respondIoContactId: 1, customerLeadId: 'sold' }, { respondIoContactId: 2, customerLeadId: 'new' }, { respondIoContactId: 3, agencyId: 'ag1' }, { respondIoContactId: 6, customerLeadId: 'deleted' }],
      respondIoMessage: [1, 2, 3, 4, 5, 6].map((id) => message(id, 1, id, 'Hello')),
    });
    const shown = async (space?: string) => (await w.inbox.list(mgr, { space })).items.map((i) => [i.name, i.contactType, i.assignee && [i.assignee.name, i.assignee.via]]);
    expect(await shown()).toEqual([
      ['Ann', 'customer', ['Sak Sales', 'customer']], ['Bob', 'customer', ['Ont Online', 'chat']], ['+66811112222', 'unknown', null], ['Person 6', 'unknown', null],
    ]);
    // an agency, joined here or by respond.io's lifecycle, is in the Agency Inbox (2026-12-10)
    expect(await shown('agency')).toEqual([['Person 3', 'agency', null], ['Person 4', 'agency', null]]);
    expect((await w.inbox.list(ont, { assignee: 'me' })).items.map((i) => i.name)).toEqual(['Bob']);
  });
});

describe('what our people decided here stands until something new is said', () => {
  const start = async () => {
    const w = there({ user: LOGINS, respondIoContact: [person(1, { assigneeId: 77 })], respondIoMessage: [message(1, 1, 3, 'Hello')] });
    await w.rio.follow();
    const say = async (m: any) => { await w.db.respondIoMessage.create({ data: m }); return w.rio.follow([1]); };
    return { w, id: chatOf(w, 1).id as string, say, now: () => chatOf(w, 1) };
  };

  it('resolved: stays, until they write again. Their message read in late brings it back too', async () => {
    const { w, id, say, now } = await start();
    await w.inbox.change(mgr, id, { status: 'resolved' });
    expect(await w.rio.follow()).toBe(0);
    // written an hour before Resolve was pressed, and nobody had seen it
    expect(await say(message(1, 1, 1, 'One more thing'))).toBe(1);
    expect(now()).toMatchObject({ status: 'open', resolvedAt: null, resolvedById: null, lastText: 'One more thing' });
    await w.inbox.change(mgr, id, { status: 'resolved' });
    expect(await say(answer(1, 1, 0.5, 'An answer from before'))).toBe(1);
    expect(now().status).toBe('resolved');
  });

  it('closed in respond.io resolves it; reopened there opens it; reopened here it stays open', async () => {
    const { w, id, now } = await start();
    const set = async (status: string) => { await w.db.respondIoContact.update({ where: { id: 1 }, data: { status } }); await w.rio.follow(); };
    await set('close');
    expect(now()).toMatchObject({ status: 'resolved', resolvedById: null });
    await set('open');
    expect(now().status).toBe('open');
    await set('close');
    await w.inbox.change(mgr, id, { status: 'open' });
    expect(await w.rio.follow()).toBe(0);
    expect(now().status).toBe('open');
  });

  it('deleted: gone from the list, back when they write. Blocked: stays out, the message is kept', async () => {
    const { w, id, say, now } = await start();
    await w.inbox.remove(mgr, id);
    expect(await w.rio.follow()).toBe(0);
    await say(message(1, 1, 1, 'Still there?'));
    expect(now().deletedAt).toBeNull();
    await w.inbox.change(mgr, id, { blocked: true });
    await say(message(1, 1, 0.1, 'Hello?'));
    expect(now()).toMatchObject({ lastText: 'Hello?', blockedAt: expect.any(Date) });
    expect((await w.inbox.list(mgr, {})).total).toBe(0);
  });

  it('the person respond.io names, until somebody gives the chat to another one here, or to nobody', async () => {
    const { w, id, now } = await start();
    expect(now().assigneeId).toBe('e-ont');
    await w.inbox.change(mgr, id, { assigneeId: 'e-mgr' });
    await w.settle();
    expect(await w.rio.follow()).toBe(0);
    expect(now().assigneeId).toBe('e-mgr');
    await w.inbox.change(mgr, id, { assigneeId: null });
    await w.settle();
    await w.rio.follow();
    expect(now().assigneeId).toBeNull();
  });

  it('a change made while the sync was looking is not written over', async () => {
    const { w, id, now } = await start();
    await w.db.respondIoMessage.create({ data: message(1, 1, 1, 'New') });
    const real = w.db.$queryRawUnsafe;
    w.db.$queryRawUnsafe = async (sql: string, ...p: any[]) => {
      if (sql.includes('audit_logs')) { await new Promise((r) => { setTimeout(r, 5); }); await w.inbox.change(mgr, id, { labels: ['VIP'] }); }
      return real(sql, ...p);
    };
    expect(await w.rio.follow()).toBe(0);
    expect(now()).toMatchObject({ labels: ['VIP'], lastText: 'Hello' });
    w.db.$queryRawUnsafe = real;
    await w.rio.follow();
    expect(now()).toMatchObject({ labels: ['VIP'], lastText: 'New' });
  });
});

describe('on the page', () => {
  const full = () => there({
    customerLead: [{ id: 'c1', name: 'Ann', phone: '0899990000' }],
    respondIoContact: [person(11, { phone: '+66811112222' }), person(12, { email: 'bob@example.com' }), person(13)],
    respondIoContactLink: [{ respondIoContactId: 13, customerLeadId: 'c1' }],
    respondIoMessage: [message(11, 5, 1, 'Sea view please'), message(12, 4, 2, 'Seen on TikTok'), message(13, 1, 3, 'A pool?'), message(11, 3, 1, 'mail about the sea', { type: 'email' })],
    respondIoSyncRun: [{ startedAt: ago(1), finishedAt: ago(0.9), ok: true, detail: { unread: 2279 } }, { startedAt: ago(0.1), finishedAt: ago(0.05), ok: false }],
  });
  const names = (r: { items: { name: string }[] }) => r.items.map((i) => i.name);

  it('tabs: its WhatsApp numbers by name, the others in the channel they belong to, TikTok only now that it has a chat', async () => {
    const w = full();
    const { counts, respondIo } = await w.inbox.list(mgr, {});
    const tabs = (await w.inbox.setup(mgr)).channels;
    expect(tabs.filter((t) => t.respondIo).map((t) => [t.key, t.label, counts.channels[t.key]])).toEqual([
      ['whatsapp:respondio:5', 'WhatsApp: Main number (respond.io)', 1], ['facebook', 'Facebook', 1], ['tiktok', 'TikTok', 1],
    ]);
    expect(tabs.map((t) => t.key)).not.toContain('telegram');
    expect(tabs.find((t) => t.key === 'email')!.note).toContain('Conversations');
    // the last run that went well
    expect([respondIo!.unread, Math.round((Date.now() - respondIo!.readAt.getTime()) / 60_000)]).toEqual([2279, 54]);
    expect(names(await w.inbox.list(mgr, { channel: 'whatsapp:respondio:5' }))).toEqual(['Person 11']);
  });

  it('which Page they wrote to, and the number or address we have; its contact id is never taken for a phone', async () => {
    const w = full();
    const { items } = await w.inbox.list(mgr, {});
    expect(items.map((i) => [i.account, i.contact])).toEqual([['Main number', '+66811112222'], ['TikTok Business', 'bob@example.com'], ['Harmonia City Garden', '0899990000']]);
    const find = async (search: string) => names(await w.inbox.list(mgr, { search }));
    expect([await find('sea'), await find('081 1112'), await find('bob@')]).toEqual([['Person 11'], ['Person 11'], ['Person 12']]);
    await w.db.respondIoContact.create({ data: person(990011, { firstName: 'Cat' }) });
    await w.db.respondIoMessage.create({ data: message(990011, 5, 1, 'x') });
    await w.rio.follow();
    expect(await find('990011')).toEqual([]);
    expect(await w.board.people(mgr, '081 1112')).toMatchObject([{ name: 'Person 11', detail: '+66811112222', channel: 'whatsapp' }]);
  });

  it('it is read here and answered there: nothing can be sent, on WhatsApp either', async () => {
    process.env.META_WA_REPLIES_ENABLED = 'true';
    const fetch = jest.spyOn(global, 'fetch');
    const w = full();
    await w.rio.follow();
    const { id } = chatOf(w, 11);
    const o = await w.inbox.open(mgr, id);
    expect(o.chat.accountLabel).toBe('WhatsApp: Main number (respond.io)');
    expect(o.reply).toMatchObject({ can: false, why: 'respondio', files: false, templates: false });
    const file = { buffer: Buffer.from('x'), originalname: 'a.pdf', mimetype: 'application/pdf' };
    for (const call of [() => w.inbox.send(mgr, id, 'Hi'), () => w.inbox.sendFile(mgr, id, file, ''), () => w.inbox.sendTemplate(mgr, id, {}), () => w.inbox.templates(mgr, id)]) {
      await expect(call()).rejects.toMatchObject({ status: 400 });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('notes and tasks work on it, also from one message', async () => {
    const w = full();
    await w.rio.follow();
    const { id } = chatOf(w, 11);
    await w.inbox.note(ont, id, 'Wants floor 8');
    const before = (await w.inbox.open(mgr, id)).messages;
    expect(before.map((m) => [m.direction, m.text])).toEqual([['in', 'Sea view please'], ['note', 'Wants floor 8']]);
    await w.inbox.makeTask(mgr, id, { title: 'Send the plans', messageIds: [before[0].id] } as any);
    expect(w.db.rows.task[0]).toMatchObject({ sourceType: 'inbox_message', sourceId: before[0].id });
    expect((await w.inbox.open(mgr, id)).messages[0].task).toMatchObject({ status: 'pending' });
    // a message of another chat, and an id that is no id
    const other = (await w.inbox.open(mgr, chatOf(w, 12).id)).messages[0].id;
    for (const bad of [other, 'rio:1 OR 1=1', 'rio:']) await expect(w.inbox.makeTask(mgr, id, { title: 'x', messageIds: [bad] } as any)).rejects.toMatchObject({ status: 404 });
  });

  it('a photo is copied from respond.io\'s own file host; a link to anywhere else is never fetched', async () => {
    const fetch = jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(Buffer.from('jpeg'), { headers: { 'content-type': 'image/jpeg' } }));
    const w = there({ respondIoContact: [person(1)], respondIoMessage: [message(1, 1, 2, null, photo('https://cdn.chatapi.net/files/1/a.jpg')), message(1, 1, 1, null, photo('https://evil.example/a.jpg'))] });
    await w.rio.follow();
    const { id } = chatOf(w, 1);
    const [ours, not] = (await w.inbox.open(mgr, id)).messages;
    expect([ours.file?.kind, not.file, not.text]).toEqual(['image', null, '[image]']);
    expect(await w.inbox.file(mgr, id, ours.id)).toMatchObject({ mime: 'image/jpeg' });
    await expect(w.inbox.file(mgr, id, not.id)).rejects.toMatchObject({ status: 404 });
    expect(fetch.mock.calls.map((c) => [c[0], (c[1] as any).redirect])).toEqual([['https://cdn.chatapi.net/files/1/a.jpg', 'error']]);
  });

  it('while respond.io is hidden none of it is shown, counted, found or opened', async () => {
    const w = full();
    await w.rio.follow();
    const p = (await w.board.pipelines(mgr))[0];
    await w.board.add(mgr, p.id, { chatId: chatOf(w, 12).id });
    await w.inbox.change(mgr, chatOf(w, 12).id, { blocked: true });
    process.env.RESPONDIO_HIDDEN = 'true';
    const all = await w.inbox.list(mgr, {});
    expect([all.total, all.counts.channels, all.counts.states.blocked, all.respondIo]).toEqual([0, {}, 0, null]);
    expect((await w.inbox.list(mgr, { state: 'blocked' })).total).toBe(0);
    expect((await w.inbox.list(mgr, { search: 'pool' })).total).toBe(0);
    expect((await w.inbox.setup(mgr)).channels.some((c) => c.respondIo)).toBe(false);
    await expect(w.inbox.open(mgr, chatOf(w, 13).id)).rejects.toMatchObject({ status: 404 });
    expect((await w.board.cards(mgr, p.id)).cards).toEqual([]);
    expect(await w.board.people(mgr, 'Person')).toEqual([]);
    expect(await w.rio.follow()).toBe(0);
  });
});

describe('when it looks', () => {
  it('everything when the server has just started, then only what was read since, and everything again after 15 minutes', async () => {
    const w = there({ respondIoContact: [person(1, { syncedAt: ago(5) }), person(2, { syncedAt: ago(5) })], respondIoMessage: [message(1, 1, 2, 'a'), message(2, 1, 2, 'b')] });
    const asked = jest.spyOn(w.rio, 'follow');
    const t = Date.now();
    await w.rio.catchUp(new Date(t));
    expect(w.db.rows.inboxConversation).toHaveLength(2);
    await w.rio.catchUp(new Date(t + 20_000));
    await w.rio.catchUp(new Date(t + 30_000));
    expect(asked.mock.calls).toEqual([[]]);
    await w.db.respondIoContact.update({ where: { id: 2 }, data: { messagesCheckedAt: new Date(t + 40_000) } });
    await w.rio.catchUp(new Date(t + 60_000));
    expect(asked).toHaveBeenLastCalledWith([2]);
    // one that came by the webhook leaves nothing on the contact but the message itself
    w.db.rows.respondIoMessage.push({ ...message(1, 1, 0, 'now'), type: 'text', sentAt: new Date(t + 200_000) });
    await w.rio.catchUp(new Date(t + 230_000));
    expect(asked).toHaveBeenLastCalledWith([1, 2]); // 2 once more: a look begins a minute before the last one
    expect(chatOf(w, 1).lastText).toBe('now');
    expect(asked).toHaveBeenCalledTimes(3);
    await w.rio.catchUp(new Date(t + 15 * 60_000));
    expect(asked).toHaveBeenLastCalledWith();
  });

  it('never by itself: a canary runs the schedules on the production database, and must write no chats there', () => {
    const src = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
    expect(src('inbox', 'inbox-respondio.service.ts')).not.toMatch(/@Cron|setInterval|OnModuleInit|OnApplicationBootstrap/);
    expect(src('respondio', 'respondio-sync.service.ts')).not.toContain('inbox');
  });

  it('the first page opened has every tab, and a list opened at the same moment waits for the same look', async () => {
    const w = there({ respondIoContact: [person(1), person(2)], respondIoMessage: [message(1, 4, 1, 'from TikTok'), message(2, 5, 1, 'from WhatsApp')] });
    const [setup, list] = await Promise.all([w.inbox.setup(mgr), w.inbox.list(mgr, {})]);
    expect(setup.channels.filter((c) => c.respondIo).map((c) => c.key)).toEqual(['whatsapp:respondio:5', 'tiktok']);
    expect(list.total).toBe(2);
  });

  it('a problem is logged and the list opens; the next look is at everything again', async () => {
    const w = there({ respondIoContact: [person(1)], respondIoMessage: [message(1, 1, 2, 'a')] });
    const query = w.db.$queryRawUnsafe;
    w.db.$queryRawUnsafe = async () => { throw new Error('database away'); };
    await expect(w.inbox.list(mgr, {})).resolves.toMatchObject({ total: 0 });
    w.db.$queryRawUnsafe = query;
    await w.rio.catchUp(new Date(Date.now() + 26_000));
    expect((await w.inbox.list(mgr, {})).total).toBe(1);
  });
});

describe('the rules', () => {
  const now = new Date('2026-12-08T10:00:00Z');
  const h = (n: number) => new Date(+now - n * 3600_000);
  const facts = (x: Partial<ChatFacts> = {}): ChatFacts => ({
    contact_id: 1, channel_id: 1, last_in_at: h(2), last_at: h(2), traffic: 'incoming', text: 'Hi', message: null, first_name: 'Ann', last_name: null, phone: null, email: null, profile_pic: null,
    status: 'open', lifecycle: null, blocked: false, employee_id: null, agency_id: null, customer_id: null, follow_up_at: null, has_seller: null, ...x,
  });
  const known = (f: ChatFacts, x: Partial<KnownChat> = {}): KnownChat => ({ id: 'k', status: 'open', resolvedAt: null, resolvedById: null, reopenedAt: null, deletedAt: null, updatedAt: now, ...chatFrom(f, 'facebook'), ...x });

  it('every kind of channel has its place: e-mail and WeChat too since 2026-12-15', () => {
    const of = (source: string, name = 'x') => inboxChannelOf(source, name);
    expect(['facebook', 'instagram', 'line', 'whatsapp_cloud', '360dialog_whatsapp', 'tiktok', 'telegram', 'wechat', 'website_chat', 'viber', 'twilio'].map((s) => of(s))).toEqual(
      ['facebook', 'instagram', 'line', 'whatsapp', 'whatsapp', 'tiktok', 'telegram', 'wechat', 'webchat', 'other', 'other']);
    expect(['outlook', 'gmail', 'other_email', 'microsoft_365'].map((s) => of(s))).toEqual(['email', 'email', 'email', 'email']);
    expect([of('custom_channel', 'TikTok shop'), of('custom_channel', 'Office mail'), of('custom_channel', 'WeChat (The Cloud)')]).toEqual(['tiktok', 'email', 'wechat']);
  });

  it('older messages read in later open nothing again', () => {
    const was = known(facts({ last_in_at: null, traffic: 'outgoing' }), { status: 'resolved', resolvedAt: h(1), resolvedById: 'u' });
    expect(chatChanges(was, facts({ last_in_at: h(50), traffic: 'outgoing' }), now, false)).toEqual({ lastInAt: h(50) });
  });

  it('an answer that turned out not to be delivered leaves the customer waiting again', () => {
    const was = known(facts({ last_at: h(1), traffic: 'outgoing', text: 'Yes' }));
    expect(chatChanges(was, facts(), now, false)).toEqual({ lastAt: h(2), lastText: 'Hi', lastDirection: 'in' });
  });

  it('a chat the 7 days resolved is not opened and resolved in turn', () => {
    const old = facts({ last_at: h(24 * 8), last_in_at: h(24 * 8) });
    expect(newChat(old, 'line', now)).toMatchObject({ status: 'resolved', resolvedAt: now });
    expect(chatChanges(known(old, { status: 'resolved', resolvedAt: h(5) }), old, now, false)).toBeNull();
  });

  it('a name or picture that is gone there is kept here; a picture must be a web address', () => {
    const was = known(facts({ profile_pic: 'https://cdn.chatapi.net/a.png' }));
    expect(was.pictureUrl).toBe('https://cdn.chatapi.net/a.png');
    expect(chatChanges(was, facts({ first_name: null, profile_pic: 'javascript:alert(1)' }), now, false)).toBeNull();
  });

  it('every type of message in words', () => {
    expect(respondIoText('Hello', { type: 'text' })).toBe('Hello');
    expect(respondIoText(null, { type: 'attachment', attachment: { type: 'audio' } })).toBe('[audio]');
    expect(respondIoText(null, { type: 'attachment', attachment: { type: 'x' } })).toBe('[file]');
    expect(respondIoText(null, { type: 'quick_reply', title: 'Choose', replies: ['A', 'B', 3] })).toBe('Choose\nA\nB');
    expect(respondIoText(null, { type: 'whatsapp_template', template: { name: 'hello', components: [{ type: 'BODY', text: 'Dear Ann' }] } })).toBe('Dear Ann');
    expect(respondIoText(null, { type: 'whatsapp_template', template: { name: 'hello' } })).toBe('[template] hello');
    expect([respondIoText(null, { type: 'location' }), respondIoText(null, { type: 'custom_payload' }), respondIoText(' ', null), respondIoText(null, { type: 'A b' })]).toEqual(['[location]', '[message]', '[message]', '[message]']);
  });

  it('only its own file hosts and Meta\'s', () => {
    const ok = ['https://cdn.chatapi.net/files/a.jpg', 'https://files.respond.io/a', 'https://scontent.fbcdn.net/a.jpg', 'https://production--bucket.s3-accelerate.amazonaws.com/1/a.jpg?X-Amz-Signature=x'];
    const bad = ['http://cdn.chatapi.net/a', 'https://chatapi.net.evil.example/a', 'https://evilchatapi.net/a', 'https://cdn.chatapi.net:8443/a', 'https://u@cdn.chatapi.net/a', 'https://169.254.169.254/', 'x', null, 5,
      // respond.io's bucket and no other: not another bucket, not a look-alike, not plain http, not another port
      'https://other.s3-accelerate.amazonaws.com/a', 'https://x.production--bucket.s3-accelerate.amazonaws.com/a', 'https://production--bucket.s3-accelerate.amazonaws.com.evil.example/a',
      'http://production--bucket.s3-accelerate.amazonaws.com/a', 'https://production--bucket.s3-accelerate.amazonaws.com:8443/a', 'https://u:p@production--bucket.s3-accelerate.amazonaws.com/a',
      'https://s3-accelerate.amazonaws.com/production--bucket/a'];
    expect([ok.every(isRespondIoFileUrl), bad.some(isRespondIoFileUrl)]).toEqual([true, false]);
    // of any other address, the log names the host and nothing else
    const at = (url: unknown) => otherFileHost({ type: 'attachment', attachment: { url } });
    expect([at('https://files.example/a/b.jpg?token=secret'), at(ok[0]), at('x'), at(null), otherFileHost(null)]).toEqual(['files.example', null, null, null, null]);
  });

  it('a payload in any shape is a line, and an id is only digits', () => {
    for (const payload of [null, 'x', 5, [], { message: 'text' }, { message: null, sender: 'x' }, { message: { type: 'attachment' } }]) {
      expect(lineFrom({ id: BigInt(5), traffic: 'outgoing', text: null, status: null, sentAt: now, payload }, () => null)).toMatchObject({ id: 'rio:5', direction: 'out', by: null });
    }
    expect(respondIoIds(['rio:12', 'rio:', 'rio:1x', '12', 'rio:99999999999999999999'])).toEqual([BigInt(12)]);
  });
});
