import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ROLES_KEY } from '../../src/auth/guards';
import { CustomerSightService } from '../../src/common/customer-sight';
import { WorkVisibilityService } from '../../src/common/work-visibility';
import { InboxController } from '../../src/inbox/inbox.controller';
import { InboxLeadService } from '../../src/inbox/inbox-lead.service';
import { NO_SUCH_CUSTOMER, accountOf, leadChat, leadChatsWhere, type AccountNames } from '../../src/inbox/inbox-lead.rules';
import { buttonChannels, chatLine, chatName, firstChat, inboxChatLink, inboxSearchLink, leadChatsUrl } from '../../../web/src/utils/dealChat';
import { MemoryDb } from './memory-db';
import { INSTA, NUMBER, PAGE, PEOPLE, ago, as, chat, world } from './world';

/**
 * Chat from a deal (owner, 2026-12-09, request 52, the deal window of the Online Pipeline: "A button that
 * opens a small chat window with the customer on their channel (Facebook, WhatsApp, ...)"). The window lists
 * the customer's chats from GET /online-sale/inbox/lead/:leadId/conversations and opens one in the Inbox's
 * own chat. Who may ask, which chats are theirs, and in which order.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
afterEach(() => { delete process.env.RESPONDIO_HIDDEN; });

const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('which chats are the customer\'s, with no database', () => {
  const rows = [
    { id: 'mine', customerLeadId: 'l1', contactType: 'customer', accountId: NUMBER, deletedAt: null },
    { id: 'blocked', customerLeadId: 'l1', contactType: 'customer', accountId: PAGE, deletedAt: null, blockedAt: new Date() },
    { id: 'rio', customerLeadId: 'l1', contactType: 'customer', accountId: 'respondio:7', deletedAt: null },
    { id: 'deleted', customerLeadId: 'l1', contactType: 'customer', accountId: 'line', deletedAt: new Date() },
    { id: 'agency', customerLeadId: 'l1', contactType: 'agency', accountId: INSTA, deletedAt: null },
    { id: 'other', customerLeadId: 'l2', contactType: 'customer', accountId: NUMBER, deletedAt: null },
    // the same person by name and number, but nobody linked the chat to them: not guessed
    { id: 'unlinked', customerLeadId: null, contactType: 'unknown', accountId: NUMBER, deletedAt: null, name: 'Nina', contactId: '66812345678' },
  ];
  const db = new MemoryDb();
  const of = (leadId: string) => rows.filter((r) => db.matches('inboxConversation', r, leadChatsWhere(leadId))).map((r) => r.id);

  it('linked to the customer, not deleted, never an agency\'s; a blocked one is offered, marked', () => {
    expect(of('l1')).toEqual(['mine', 'blocked', 'rio']);
    expect(of('l2')).toEqual(['other']);
    expect(of('nobody')).toEqual([]);
  });

  it('respond.io\'s only while respond.io is shown', () => {
    process.env.RESPONDIO_HIDDEN = 'true';
    expect(of('l1')).toEqual(['mine', 'blocked']);
  });

  it('the account they wrote to, in words', () => {
    const names: AccountNames = {
      respondIo: new Map([[7, { name: 'City Garden LINE' }]]),
      meta: [
        { kind: 'whatsapp_number', metaId: NUMBER, name: 'Sales line', label: null }, { kind: 'whatsapp_number', metaId: '2', name: 'Meta name', label: ' Rental ' },
        { kind: 'page', metaId: PAGE, name: 'Test Page', label: null }, { kind: 'instagram', metaId: INSTA, name: 'test.insta', label: null },
      ],
      line: [{ accountId: 'line:a1', name: 'Rental OA' }],
    };
    const at = (channel: string, accountId: string) => accountOf({ channel, accountId }, names);
    expect([at('whatsapp', NUMBER), at('whatsapp', '2'), at('facebook', PAGE), at('instagram', INSTA)]).toEqual(['Sales line', 'Rental', 'Test Page', 'test.insta']);
    expect([at('line', 'line'), at('line', 'line:a1'), at('line', 'line:gone')]).toEqual(['Main LINE account', 'Rental OA', null]);
    expect([at('line', 'respondio:7'), at('tiktok', 'respondio:9')]).toEqual(['City Garden LINE', null]);
    // a Page id is not looked up among the WhatsApp numbers
    expect(at('whatsapp', PAGE)).toBeNull();
  });

  it('whose turn it is, as the Inbox says it; nobody waits on a blocked contact', () => {
    const names: AccountNames = { respondIo: new Map(), meta: [], line: [] };
    const base = { id: 'x', channel: 'whatsapp', accountId: NUMBER, status: 'open', blockedAt: null, lastAt: ago(1), lastInAt: ago(1), lastText: 'Hi', lastDirection: 'in' };
    expect(leadChat(base, names)).toMatchObject({ channelLabel: 'WhatsApp', respondIo: false, waiting: 'us', blocked: false });
    expect(leadChat({ ...base, lastDirection: 'out' }, names).waiting).toBe('customer');
    expect(leadChat({ ...base, status: 'resolved' }, names).waiting).toBeNull();
    expect(leadChat({ ...base, blockedAt: new Date() }, names)).toMatchObject({ waiting: null, blocked: true });
    expect(leadChat({ ...base, channel: 'webchat', accountId: 'respondio:3' }, names)).toMatchObject({ channelLabel: 'Website chat', respondIo: true });
  });
});

describe('through the services', () => {
  const mgr = as('u-mgr');
  const ont = as('u-ont');
  const sak = as('u-sal');
  const seed = () => {
    const w = world({
      team: [],
      customerLead: [
        { id: 'l1', name: 'Nina', phone: '0812345678', ownerIds: ['e-ont'] },
        { id: 'l2', name: 'Sak\'s customer', ownerIds: ['e-sal'] },
        { id: 'l3', name: 'On Ont\'s deal' },
        { id: 'l4', name: 'Nobody\'s', mobile: '0899999999' },
      ],
      // Ont made a deal for l3: its customer is in their sight
      booking: [{ id: 'b1', createdById: 'u-ont', leadId: 'l3' }],
      respondIoChannel: [{ id: 7, name: 'City Garden LINE', source: 'line' }],
      inboxConversation: [
        chat('wa', { channel: 'whatsapp', accountId: NUMBER, contactId: '66812345678', customerLeadId: 'l1', contactType: 'customer', lastAt: ago(5) }),
        chat('fb', { channel: 'facebook', accountId: PAGE, contactId: 'psid-1', customerLeadId: 'l1', contactType: 'customer', lastAt: ago(1), lastDirection: 'out' }),
        chat('rio', { channel: 'line', accountId: 'respondio:7', contactId: '501', customerLeadId: 'l1', contactType: 'customer', lastAt: ago(3) }),
        chat('ig', { channel: 'instagram', accountId: INSTA, contactId: 'ig-1', customerLeadId: 'l1', contactType: 'customer', lastAt: ago(0.5), blockedAt: ago(0.2) }),
        chat('gone', { channel: 'line', accountId: 'line', customerLeadId: 'l1', contactType: 'customer', lastAt: ago(0.1), deletedAt: ago(0.1) }),
        chat('ag', { channel: 'line', accountId: 'line', contactId: 'U-ag', customerLeadId: 'l1', contactType: 'agency', agencyId: 'ag1', lastAt: ago(0.1) }),
        // Nina's number on WhatsApp, never linked to her: not hers here
        chat('loose', { channel: 'whatsapp', accountId: NUMBER, contactId: '66899990000', name: 'Nina', lastAt: ago(0.1) }),
        chat('sak', { customerLeadId: 'l2', contactType: 'customer' }),
      ],
    });
    const visibility = new WorkVisibilityService(w.db as any);
    const leads = new InboxLeadService(w.db as any, w.spaces, new CustomerSightService(w.db as any, visibility), w.rio, w.lineAccounts);
    return { ...w, leads };
  };

  it('the customer\'s chats, newest first, with the channel and the account they came in on', async () => {
    const w = seed();
    const r = await w.leads.chats(mgr, 'l1');
    expect(r.customer).toEqual({ id: 'l1', name: 'Nina', phone: '0812345678' });
    expect(r.chats.map((c) => c.id)).toEqual(['ig', 'fb', 'rio', 'wa']);
    expect(r.chats.map((c) => [c.channel, c.account, c.respondIo])).toEqual([
      ['instagram', 'test.insta', false], ['facebook', 'Test Page', false], ['line', 'City Garden LINE', true], ['whatsapp', 'Sales line', false],
    ]);
    expect(r.chats.map((c) => [c.blocked, c.waiting])).toEqual([[true, null], [false, 'customer'], [false, 'us'], [false, 'us']]);
    expect(r.chats[1]).toMatchObject({ channelLabel: 'Facebook', status: 'open', lastText: 'Hello' });
  });

  it('a customer with no linked chat has none, and the number to look for them by', async () => {
    const w = seed();
    await expect(w.leads.chats(mgr, 'l4')).resolves.toEqual({ customer: { id: 'l4', name: 'Nobody\'s', phone: '0899999999' }, chats: [] });
  });

  it('Online Sale: the customers in their sight; any other is "not found", as one that does not exist', async () => {
    const w = seed();
    expect((await w.leads.chats(ont, 'l1')).chats.map((c) => c.id)).toEqual(['ig', 'fb', 'rio', 'wa']);
    await expect(w.leads.chats(ont, 'l3')).resolves.toMatchObject({ chats: [] });
    for (const id of ['l2', 'l4', 'nobody', '']) await expect(w.leads.chats(ont, id)).rejects.toMatchObject({ status: 404, message: NO_SUCH_CUSTOMER });
    // a manager sees every customer, and still nothing of one that is not there
    await expect(w.leads.chats(mgr, 'l2')).resolves.toMatchObject({ chats: [{ id: 'sak' }] });
    await expect(w.leads.chats(mgr, 'nobody')).rejects.toMatchObject({ status: 404 });
  });

  it('a field seller is refused as the Unified Inbox refuses them, even about their own customer', async () => {
    const w = seed();
    await expect(w.leads.chats(sak, 'l2')).rejects.toMatchObject({ status: 403 });
  });

  it('respond.io\'s chats only while respond.io is shown', async () => {
    const w = seed();
    process.env.RESPONDIO_HIDDEN = 'true';
    expect((await w.leads.chats(mgr, 'l1')).chats.map((c) => c.id)).toEqual(['ig', 'fb', 'wa']);
  });

  it('only reads: no chat is changed, nothing is sent, nobody is told', async () => {
    const w = seed();
    const before = JSON.stringify(w.db.rows.inboxConversation);
    await w.leads.chats(mgr, 'l1');
    await w.leads.chats(ont, 'l1');
    expect(JSON.stringify(w.db.rows.inboxConversation)).toBe(before);
    expect([w.sent.line, w.sent.lineFrom, w.sent.notices, w.sent.changed]).toEqual([[], [], [], []]);
    expect(w.db.rows.auditLog).toEqual([]);
  });

  it('the route: GET, under the Inbox\'s guard, where the deal window asks', () => {
    const fn = InboxController.prototype.leadChats;
    expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe('lead/:leadId/conversations');
    expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(RequestMethod.GET);
    // no route of its own that would let anybody else in
    expect(Reflect.getMetadata(ROLES_KEY, fn)).toBeUndefined();
    expect(Reflect.getMetadata(ROLES_KEY, InboxController)).toEqual(['manager', 'admin', 'super_admin', 'sales', 'closer']);
    expect(`/${Reflect.getMetadata(PATH_METADATA, InboxController)}/lead/l-1/conversations`).toBe(leadChatsUrl('l-1'));
    expect(PEOPLE.employee.find((e) => e.id === 'e-ont')!.position).toBe('online_sale');
  });
});

describe('the deal window', () => {
  const c = (id: string, x: Record<string, unknown> = {}) => ({
    id, channel: 'whatsapp', channelLabel: 'WhatsApp', account: null, respondIo: false, status: 'open', waiting: 'us', blocked: false,
    lastAt: new Date().toISOString(), lastInAt: null, lastText: null, lastDirection: 'in', ...x,
  }) as any;

  it('opens the newest chat that can still be written to, else the newest; nothing when there is none', () => {
    expect(firstChat([c('a', { blocked: true }), c('b'), c('c')])).toBe('b');
    expect(firstChat([c('a', { blocked: true }), c('b', { blocked: true })])).toBe('a');
    expect(firstChat([])).toBeNull();
  });

  it('the button shows each channel once, newest first, three at most', () => {
    expect(buttonChannels([c('1', { channel: 'facebook' }), c('2'), c('3', { channel: 'facebook' }), c('4', { channel: 'line' }), c('5', { channel: 'instagram' })]))
      .toEqual(['facebook', 'whatsapp', 'line']);
    expect(buttonChannels([])).toEqual([]);
  });

  it('the picker names the channel, the account and the time', () => {
    expect(chatName(c('1', { account: 'Sales line' }))).toBe('WhatsApp, Sales line');
    expect(chatName(c('1', { channel: 'line', account: 'City Garden LINE', respondIo: true }))).toBe('LINE, City Garden LINE (respond.io)');
    expect(chatName(c('1', { channel: 'facebook' }))).toBe('Facebook');
    const now = new Date('2026-12-11T05:00:00Z');
    expect(chatLine(c('1', { lastAt: '2026-12-11T03:05:00Z' }), now)).toBe('Waiting on us · 10:05');
    expect(chatLine(c('1', { blocked: true, lastAt: '2026-12-10T03:05:00Z' }), now)).toBe('Blocked · Yesterday');
    expect(chatLine(c('1', { status: 'resolved', waiting: null, lastAt: '2026-12-01T03:05:00Z' }), now)).toBe('Resolved · 1 Dec');
  });

  it('Open in Inbox opens the chat; with no chat, the Inbox searches for the number, else the name', () => {
    expect(inboxChatLink('c 1')).toBe('/online-sale/inbox?chat=c+1');
    expect(inboxSearchLink({ name: 'Nina', phone: '+66 81 234 5678' })).toBe('/online-sale/inbox?search=%2B66+81+234+5678');
    expect(inboxSearchLink({ name: 'Nina Ray', phone: ' ' })).toBe('/online-sale/inbox?search=Nina+Ray');
    expect(inboxSearchLink({ name: ' ', phone: null })).toBe('/online-sale/inbox');
    // the Inbox reads both from its address
    expect(web('pages', 'online-sale', 'inbox', 'ListView.tsx')).toMatch(/sp\.get\('chat'\)/);
    expect(web('pages', 'online-sale', 'inbox', 'ChatList.tsx')).toMatch(/FILTER_KEYS = \[[^\]]*'search'/);
  });

  it('the deal window mounts the Chat button for the people who use the Unified Inbox, beside the customer', () => {
    const page = web('pages', 'DealsPage.tsx');
    expect(page).toContain("import DealChatButton from '../components/deal/DealChatButton';");
    const actions = page.slice(page.indexOf('customerActions={data.lead && !changingLink'), page.indexOf('<DealJourney dealId={id}'));
    expect(actions).toContain('{seesOnlineSale(user) && <DealChatButton leadId={data.lead.id} name={data.lead.name} />}');
    expect(page.match(/<DealChatButton/g)).toHaveLength(1);
    expect(web('auth', 'onlineSaleAccess.tsx')).toMatch(/export function seesOnlineSale/);
  });

  it('the button opens the small window, which is the Inbox\'s own chat and answer box', () => {
    const button = web('components', 'deal', 'DealChatButton.tsx');
    expect(button).toContain('<DealChatDialog leadId={leadId} name={name} initial={list} onClose={() => setOpen(false)} />');
    expect(button).toContain('leadChatsUrl(leadId)');
    const dialog = web('components', 'deal', 'DealChatDialog.tsx');
    expect(dialog).toMatch(/<ChatPane key=\{open\.id\} id=\{open\.id\}[^>]*compact/);
    expect(dialog).toContain("api.get<Setup>('/online-sale/inbox/setup')");
    expect(dialog).toContain('useInboxRefresh(refresh)');
    expect(dialog).toContain('fullScreen={phone}');
    expect(dialog).toContain("height: '70vh'");
    expect(dialog).toContain('No chat with this customer yet');
    expect(dialog).toContain('href={inboxSearchLink(list.customer)}');
    expect(dialog).toContain('href={inboxChatLink(open.id)}');
    // it sends nothing itself: the answer goes out from the Inbox's own box, as from the Inbox
    expect(dialog).not.toMatch(/\/reply|\/files|\/templates|api\.post/);
    // and the Inbox's chat looks as it did wherever it is not asked to be small
    const pane = web('pages', 'online-sale', 'inbox', 'ChatPane.tsx');
    expect(pane).toContain('const small = !!onBack || compact;');
    expect(web('pages', 'online-sale', 'inbox', 'ListView.tsx')).not.toContain('compact');
  });
});
