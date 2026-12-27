import { readFileSync } from 'fs';
import { join } from 'path';
import { ago, as, chat, INSTA, NUMBER, PAGE, PEOPLE, world } from './world';
import { mailIsChat, respondIoText } from '../../src/inbox/inbox-respondio.rules';
import {
  COMPANY_DEPARTMENTS, DEPARTMENTS, DEPARTMENT_LABEL, INBOX_VIEWS, STAFF_GROUPS, cleanDepartment, departmentOf, departmentWhere, inboxViewWhere, takesAccountDepartment, viewCounts,
} from '../../src/inbox/inbox.rules';
import { CHANNEL_NAME, COMPANY_BUTTONS, DEPARTMENT_BUTTONS, DEPARTMENTS as WEB_DEPARTMENTS, departmentLabel } from '../../../web/src/utils/inbox';
import { LINE_SECTIONS } from '../../src/line-account/line-account.rules';
import { INBOX_ACCOUNT_DEPARTMENT_STATEMENTS, INBOX_DEPARTMENT_STATEMENTS } from '../../src/inbox/inbox-departments.migrations';
import { MemoryDb } from './memory-db';

/**
 * The owner's feedback of 15 Dec 2026 on the Unified Inbox and the Agency Inbox (#49): "more channels:
 * email, Telegram, WeChat", and "department categories for LINE groups and other conversations, with a
 * filter". The mail respond.io reads was dropped; it now comes in for the people we know. Telegram and
 * WeChat come in as respond.io holds them. A manager puts a chat in a department.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const mgr = as('u-mgr');
const ont = as('u-ont');
const sak = as('u-sal');

/** A project's Page, two mailboxes, Telegram and WeChat, as respond.io names them. */
const CHANNELS = [
  { id: 1, name: 'Harmonia City Garden', source: 'facebook' }, { id: 3, name: 'Sales mailbox', source: 'outlook' }, { id: 6, name: 'Info box', source: 'gmail' },
  { id: 7, name: 'GTG Telegram', source: 'telegram' }, { id: 8, name: 'GTG WeChat', source: 'wechat' },
];
let seq = 0;
const message = (contactId: number, channelId: number, hours: number, text: string | null, x: Record<string, any> = {}) => {
  const sentAt = ago(hours);
  return { id: BigInt(Math.floor(+sentAt / 1000)) * BigInt(1_000_000) + BigInt(++seq), contactId, channelId, traffic: 'incoming', text, sentAt, payload: { message: { type: 'text', text } }, ...x };
};
/** An e-mail as the sync keeps it: the subject on its own, the text in `text`, the whole envelope in `payload`. */
const mail = (contactId: number, channelId: number, hours: number, subject: string, text: string, x: Record<string, any> = {}) =>
  message(contactId, channelId, hours, text, { type: 'email', subject, payload: { message: { type: 'email', subject, message: text } }, ...x });
const person = (id: number, x: Record<string, unknown> = {}) => ({ id, firstName: `Person ${id}`, ...x });
const there = (seed: Record<string, any[]>) => world({ respondIoChannel: CHANNELS, ...seed });
type World = ReturnType<typeof there>;
const chatOf = (w: World, contactId: number) => w.db.rows.inboxConversation.find((c) => c.contactId === String(contactId));
const names = (r: { items: { name: string }[] }) => r.items.map((i) => i.name).sort();
beforeEach(() => { seq = 0; });
afterEach(() => { delete process.env.RESPONDIO_HIDDEN; });

describe('e-mail from respond.io', () => {
  it('the mail of a person we know is a chat; unsorted mail, an automatic address and other stages stay in Conversations', () => {
    const f = (x: Record<string, unknown>) => mailIsChat({ customer_id: null, agency_id: null, lifecycle: null, phone: null, email: 'ann@example.com', ...x } as any);
    // joined here, an agent by its stage, or in a customer stage by the rules that make a lead
    expect([
      f({ customer_id: 'c1' }), f({ agency_id: 'ag1' }), f({ lifecycle: 'Agent' }), f({ lifecycle: 'Following Up' }), f({ lifecycle: '🔥 Qualified' }),
      f({ lifecycle: 'New Lead', phone: '0812345678' }), f({ lifecycle: 'Sold', email: 'noreply@bank.example', phone: '0812345678' }),
    ]).toEqual([true, true, true, true, true, true, true]);
    expect([
      f({}), f({ lifecycle: 'New Lead' }), f({ lifecycle: 'Email / Billing / System' }), f({ lifecycle: 'Business Contact' }), f({ lifecycle: 'Spam / accidental' }),
      f({ lifecycle: 'Following Up', email: 'noreply@bank.example' }), f({ lifecycle: 'Hot Lead' }),
    ]).toEqual([false, false, false, false, false, false, false]);
  });

  it('an e-mail in words is its subject, then its text', () => {
    expect(respondIoText('Dear Mali,\nIs unit 8 free?', { type: 'email', subject: 'Price', message: 'x' })).toBe('Price\n\nDear Mali,\nIs unit 8 free?');
    expect([respondIoText(null, { type: 'email', subject: 'Only a subject' }), respondIoText(' ', { type: 'email' }), respondIoText('Hi', { type: 'text' })]).toEqual(['Only a subject', '[email]', 'Hi']);
  });

  const mailbox = () => there({
    team: [], booking: [],
    customerLead: [{ id: 'c1', name: 'Ann Customer', email: 'ann@example.com' }],
    agency: [{ id: 'ag1', name: 'Siam One' }],
    agencyAssignment: [{ agencyId: 'ag1', employeeId: 'e-sal' }],
    respondIoContact: [
      person(1, { lifecycle: 'Following Up', email: 'bob@example.com' }), person(2, { lifecycle: 'New Lead', email: 'supplier@example.com' }),
      person(3, { email: 'ann@example.com' }), person(4, { email: 'agent@siam.example' }), person(5, { lifecycle: 'Following Up', email: 'noreply@bank.example' }),
      person(6, { lifecycle: 'Qualified' }),
    ],
    respondIoContactLink: [{ respondIoContactId: 3, customerLeadId: 'c1' }, { respondIoContactId: 4, agencyId: 'ag1' }],
    respondIoMessage: [
      mail(1, 3, 3, 'Price list', 'Could you send the price list?'), mail(1, 3, 2, 'Re: Price list', 'Here it is', { traffic: 'outgoing', payload: { message: { type: 'email', subject: 'Re: Price list' }, sender: { source: 'user' } } }),
      mail(2, 3, 2, 'Invoice 42', 'Please pay'), mail(3, 6, 4, 'Viewing', 'Saturday is fine'), mail(4, 3, 5, 'Commission', 'For the October deals'),
      mail(5, 3, 1, 'Your statement', 'Attached'),
      // a mail that reached a chat channel is not a line of that chat
      message(6, 1, 6, 'Sea view?'), mail(6, 1, 5, 'Forwarded', 'From the Page'),
    ],
  });

  it('comes in as chats of its own channel; the rest of the mailboxes does not', async () => {
    const w = mailbox();
    await w.rio.follow();
    expect(w.db.rows.inboxConversation.map((c) => [c.channel, c.accountId, c.contactId, c.contactType, c.lastDirection, c.lastText]).sort()).toEqual([
      ['email', 'respondio:3', '1', 'unknown', 'out', 'Re: Price list Here it is'],
      ['email', 'respondio:3', '4', 'agency', 'in', 'Commission For the October deals'],
      ['email', 'respondio:6', '3', 'customer', 'in', 'Viewing Saturday is fine'],
      ['facebook', 'respondio:1', '6', 'unknown', 'in', 'Sea view?'],
    ]);
    const tabs = (await w.inbox.setup(mgr)).channels;
    expect(tabs.find((t) => t.key === 'email')).toMatchObject({ label: 'Email', respondIo: true, note: null });
    const { counts } = await w.inbox.list(mgr, {});
    expect([counts.channels.email, counts.channels.facebook]).toEqual([2, 1]);
    // the customer's chat goes by the customer's name
    expect(names(await w.inbox.list(mgr, { channel: 'email' }))).toEqual(['Ann Customer', 'Person 1']);
  });

  it('the chat is the mail, subject first; it is read here and answered in respond.io', async () => {
    const w = mailbox();
    await w.rio.follow();
    const { id } = chatOf(w, 1)!;
    const o = await w.inbox.open(ont, id);
    expect(o.messages.map((m: any) => [m.direction, m.text, m.by])).toEqual([['in', 'Price list\n\nCould you send the price list?', null], ['out', 'Re: Price list\n\nHere it is', null]]);
    expect(o.reply).toMatchObject({ can: false, why: 'respondio' });
    expect(o.chat).toMatchObject({ channel: 'email', accountLabel: 'Sales mailbox (respond.io)', contact: 'bob@example.com' });
    await expect(w.inbox.send(ont, id, 'Hi')).rejects.toMatchObject({ status: 400 });
    // the Page's chat does not show the mail that reached it
    expect((await w.inbox.open(ont, chatOf(w, 6)!.id)).messages.map((m: any) => m.text)).toEqual(['Sea view?']);
  });

  it('found by its address and by the day of its mail, not by the words of the mail', async () => {
    const w = mailbox();
    await w.rio.follow();
    // Bangkok days, wide enough for any hour the test runs at
    const day = (daysAgo: number) => new Date(Date.now() + 7 * 3600_000 - daysAgo * 24 * 3600_000).toISOString().slice(0, 10);
    expect(names(await w.inbox.list(mgr, { search: 'bob@' }))).toEqual(['Person 1']);
    expect(names(await w.inbox.list(mgr, { search: 'price list' }))).toEqual([]);
    expect(names(await w.inbox.list(mgr, { channel: 'email', from: day(1), to: day(0) }))).toEqual(['Ann Customer', 'Person 1']);
    expect(names(await w.inbox.list(mgr, { channel: 'email', from: day(30), to: day(20) }))).toEqual([]);
  });

  it('nobody sees more for it: an agency\'s mail is in the Agency Inbox for its own seller; a field seller still cannot open the Unified Inbox', async () => {
    const w = mailbox();
    await w.rio.follow();
    expect(names(await w.inbox.list(sak, { space: 'agency' }))).toEqual(['Person 4']);
    expect(names(await w.inbox.list(ont, { space: 'agency' }))).toEqual([]);
    expect(names(await w.inbox.list(ont, {}))).toEqual(['Ann Customer', 'Person 1', 'Person 6']);
    await expect(w.inbox.list(sak, {})).rejects.toMatchObject({ status: 403 });
    await expect(w.inbox.open(ont, chatOf(w, 4)!.id)).rejects.toMatchObject({ status: 403 });
  });

  it('mail sorted later in respond.io comes in then; a chat that is here stays when the stage moves away', async () => {
    const w = mailbox();
    await w.rio.follow();
    expect(chatOf(w, 2)).toBeUndefined();
    await w.db.respondIoContact.update({ where: { id: 2 }, data: { lifecycle: 'Qualified' } });
    await w.db.respondIoContact.update({ where: { id: 1 }, data: { lifecycle: 'Business Contact' } });
    await w.rio.follow();
    expect([chatOf(w, 2)?.channel, chatOf(w, 1)?.channel]).toEqual(['email', 'email']);
  });

  it('while respond.io is hidden, the mail is hidden with it', async () => {
    const w = mailbox();
    await w.rio.follow();
    process.env.RESPONDIO_HIDDEN = 'true';
    expect((await w.inbox.list(mgr, { channel: 'email' })).total).toBe(0);
    expect((await w.inbox.setup(mgr)).channels.find((t) => t.key === 'email')).toMatchObject({ respondIo: false, note: 'Agency Care does not receive email yet.' });
  });

  it('a mailbox with nobody we know yet says where the rest of the mail is', async () => {
    const w = there({ respondIoContact: [person(2, { lifecycle: 'New Lead' })], respondIoMessage: [mail(2, 3, 1, 'Invoice', 'Pay')] });
    await w.rio.follow();
    expect(w.db.rows.inboxConversation).toEqual([]);
    expect((await w.inbox.setup(mgr)).channels.find((t) => t.key === 'email')!.note).toContain('Conversations');
  });
});

describe('Telegram and WeChat, as respond.io holds them', () => {
  it('each is a channel with its own tab and name', async () => {
    const w = there({ respondIoContact: [person(1), person(2)], respondIoMessage: [message(1, 7, 2, 'From Telegram'), message(2, 8, 1, '你好')] });
    await w.rio.follow();
    expect(w.db.rows.inboxConversation.map((c) => [c.channel, c.accountId])).toEqual([['telegram', 'respondio:7'], ['wechat', 'respondio:8']]);
    const tabs = (await w.inbox.setup(mgr)).channels.filter((t) => t.respondIo);
    expect(tabs.map((t) => [t.key, t.label])).toEqual([['telegram', 'Telegram'], ['wechat', 'WeChat']]);
    const o = await w.inbox.open(mgr, chatOf(w, 2)!.id);
    expect([o.chat.channel, o.chat.accountLabel, o.reply.why]).toEqual(['wechat', 'GTG WeChat (respond.io)', 'respondio']);
    expect(names(await w.inbox.list(mgr, { channel: 'wechat' }))).toEqual(['Person 2']);
  });
});

describe('departments', () => {
  it('the same words as the LINE sections; a chat put in one, else its LINE account\'s section', () => {
    expect(DEPARTMENTS).toBe(LINE_SECTIONS);
    expect([cleanDepartment('juristic'), cleanDepartment(null), cleanDepartment(''), cleanDepartment('Finance'), cleanDepartment(3)])
      .toEqual(['juristic', null, null, { error: 'Choose a department from the list' }, { error: 'Choose a department from the list' }]);
    const accounts = [{ id: 'oa2', section: 'juristic' }];
    expect([
      departmentOf({ department: 'hr', channel: 'line', accountId: 'line:oa2' }, accounts), departmentOf({ department: null, channel: 'line', accountId: 'line:oa2' }, accounts),
      departmentOf({ department: null, channel: 'line', accountId: 'line' }, accounts), departmentOf({ department: null, channel: 'line', accountId: 'line' }, []),
      departmentOf({ department: null, channel: 'line', accountId: 'respondio:5' }, accounts), departmentOf({ department: null, channel: 'email', accountId: 'respondio:3' }, accounts),
    ]).toEqual(['hr', 'juristic', 'sales', null, null, null]);
    expect(departmentWhere('nope', accounts)).toBeNull();
    expect(departmentWhere('hr', [])).toEqual({ OR: [{ department: 'hr' }] });
    // the same chats by the `where` (lists, counts) as by the rule for one chat
    const db = new MemoryDb();
    const rows = [
      { id: 'a', department: 'juristic', channel: 'email', accountId: 'respondio:3' }, { id: 'b', department: null, channel: 'line', accountId: 'line:oa2' },
      { id: 'c', department: 'sales', channel: 'line', accountId: 'line:oa2' }, { id: 'd', department: null, channel: 'line', accountId: 'line' }, { id: 'e', department: null, channel: 'facebook', accountId: 'p' },
    ];
    for (const d of DEPARTMENTS) {
      const byWhere = rows.filter((r) => db.matches('inboxConversation', r, departmentWhere(d, accounts)!)).map((r) => r.id);
      expect(rows.filter((r) => departmentOf(r, accounts) === d).map((r) => r.id)).toEqual(byWhere);
    }
  });

  it('the column is added and never changes a row', () => {
    expect(INBOX_DEPARTMENT_STATEMENTS).toEqual([
      'ALTER TABLE "inbox_conversations" ADD COLUMN IF NOT EXISTS "department" TEXT',
      'CREATE INDEX IF NOT EXISTS "inbox_conversations_department_idx" ON "inbox_conversations"("department")',
    ]);
    for (const s of INBOX_DEPARTMENT_STATEMENTS) expect(s).not.toMatch(/\b(DROP|UPDATE|DELETE|NOT NULL|DEFAULT|RENAME)\b/i);
  });

  const OA = { lineAccount: [{ id: 'oa2', name: 'Premiere Residence', section: 'juristic', enabled: true }] };
  const seed = () => world({
    ...OA,
    user: [...PEOPLE.user, { id: 'u-adm', name: 'Ada Admin', role: 'admin' }],
    team: [], booking: [],
    agency: [{ id: 'ag1', name: 'Siam One' }, { id: 'ag2', name: 'Siam Two' }],
    agencyAssignment: [{ agencyId: 'ag1', employeeId: 'e-sal' }],
    inboxConversation: [
      chat('g1', { accountId: 'line:oa2', contactId: 'G1', groupKind: 'group', name: 'Juristic team' }), chat('g2', { accountId: 'line:oa2', contactId: 'G2', groupKind: 'group', name: 'Rental team' }),
      chat('m1', { name: 'Main chat' }), chat('w1', { channel: 'whatsapp', accountId: '15550001111', contactId: '66811112222', name: 'WhatsApp chat' }),
      chat('a1', { contactType: 'agency', agencyId: 'ag1', name: 'Agency one' }), chat('a2', { contactType: 'agency', agencyId: 'ag2', name: 'Agency two' }),
    ],
  });
  const ids = (r: { items: { id: string }[] }) => r.items.map((i) => i.id).sort();

  it('a manager puts a chat in one; Activity History says from what to what; anybody else is refused', async () => {
    const w = seed();
    expect([(await w.inbox.setup(mgr)).setsDepartment, (await w.inbox.setup(ont)).setsDepartment, (await w.inbox.setup(as('u-noemp'))).setsDepartment]).toEqual([true, false, true]);
    const o = await w.inbox.change(mgr, 'g2', { department: 'rental' });
    expect(o.chat).toMatchObject({ department: 'rental', departmentChosen: true, section: 'juristic' });
    await w.inbox.change(mgr, 'w1', { department: 'online' });
    await w.settle();
    expect(w.db.rows.auditLog.map((a) => [a.entityId, a.metadata.changes, a.metadata.before, a.metadata.after])).toEqual([
      ['g2', ['department'], { department: null }, { department: 'Rental' }], ['w1', ['department'], { department: null }, { department: 'Online' }],
    ]);
    await expect(w.inbox.change(ont, 'm1', { department: 'hr' })).rejects.toMatchObject({ status: 403 });
    await expect(w.inbox.change(mgr, 'm1', { department: 'finance' })).rejects.toMatchObject({ status: 400 });
    // somebody else's change that leaves the department as it is, is no change of it
    await expect(w.inbox.change(ont, 'w1', { department: 'online', labels: ['VIP'] })).resolves.toMatchObject({ chat: { department: 'online', labels: ['VIP'] } });
    // taken away again: the LINE group counts in its account's section once more
    expect((await w.inbox.change(mgr, 'g2', { department: null })).chat).toMatchObject({ department: 'juristic', departmentChosen: false });
    expect(w.db.rows.inboxConversation.find((c) => c.id === 'm1')!.department).toBeNull();
  });

  it('the filter: put in it, or on a LINE account of that section; its counts follow it; the old `section` still works', async () => {
    const w = seed();
    await w.inbox.change(mgr, 'g2', { department: 'rental' });
    await w.inbox.change(mgr, 'w1', { department: 'juristic' });
    expect([ids(await w.inbox.list(ont, { department: 'juristic' })), ids(await w.inbox.list(ont, { department: 'rental' })), ids(await w.inbox.list(ont, { department: 'sales' })), ids(await w.inbox.list(ont, { department: 'hr' }))])
      .toEqual([['g1', 'w1'], ['g2'], ['m1'], []]);
    expect(ids(await w.inbox.list(ont, { section: 'juristic' }))).toEqual(['g1', 'w1']);
    expect(ids(await w.inbox.list(ont, { department: 'nonsense' }))).toEqual(['g1', 'g2', 'm1', 'w1']);
    const page = await w.inbox.list(ont, { department: 'juristic' });
    expect([page.total, page.counts.states.waiting_us]).toEqual([2, 2]);
    expect(new Map(page.items.map((i: any) => [i.id, [i.department, i.departmentChosen]]))).toEqual(new Map([['g1', ['juristic', false]], ['w1', ['juristic', true]]]));
  });

  it('it sorts, it never shows more: an agency seller sees only their own agencies\' chats in a department', async () => {
    const w = seed();
    await w.inbox.change(mgr, 'a1', { department: 'sales' });
    await w.inbox.change(mgr, 'a2', { department: 'sales' });
    expect(ids(await w.inbox.list(sak, { space: 'agency', department: 'sales' }))).toEqual(['a1']);
    // 2026-12-27: in the Agency Inbox a department button has every chat of it this person may see -
    // a manager the main LINE account's customer chat (Sales) too; the seller above, still their own agency's
    expect(ids(await w.inbox.list(mgr, { space: 'agency', department: 'sales' }))).toEqual(['a1', 'a2', 'm1']);
    await expect(w.inbox.change(sak, 'a1', { department: 'hr' })).rejects.toMatchObject({ status: 403 });
    await expect(w.inbox.change(sak, 'a2', { department: 'hr' })).rejects.toMatchObject({ status: 403 });
  });
});

describe('the Agency Inbox\'s department buttons (owner, 2026-12-27)', () => {
  const accounts = [{ id: 'oa2', section: 'juristic' }];
  const byAccount = [
    { channel: 'whatsapp', accountId: '1555', department: 'after_sales' }, { channel: 'facebook', accountId: 'p1', department: 'purchasing' },
    { channel: 'line', accountId: 'respondio:9', department: 'hr' },
    // our own LINE accounts have their section: an account department there is never read
    { channel: 'line', accountId: 'line:oa2', department: 'rental' }, { channel: 'line', accountId: 'line', department: 'rental' },
  ];

  it('two new departments, at the end of their group; nothing stored is renamed', () => {
    expect(DEPARTMENTS).toEqual(['sales', 'after_sales', 'rental', 'juristic', 'accounting', 'it', 'purchasing', 'hr', 'online', 'other']);
    expect([DEPARTMENT_LABEL.after_sales, DEPARTMENT_LABEL.purchasing, DEPARTMENT_LABEL.sales]).toEqual(['After-sales support', 'Purchasing', 'Sales']);
    expect(COMPANY_DEPARTMENTS).toEqual(['it', 'purchasing', 'hr', 'accounting', 'other']);
    expect(INBOX_VIEWS).toEqual([...DEPARTMENTS, 'company', 'staff_groups']);
    expect([takesAccountDepartment({ channel: 'whatsapp', accountId: '1' }), takesAccountDepartment({ channel: 'line', accountId: 'respondio:9' }),
      takesAccountDepartment({ channel: 'line', accountId: 'line' }), takesAccountDepartment({ channel: 'line', accountId: 'line:oa2' })]).toEqual([true, true, false, false]);
  });

  it('a chat: put in a department, else its LINE account\'s section, else its account\'s department - by the where and by the rule alike', () => {
    expect([
      departmentOf({ department: null, channel: 'whatsapp', accountId: '1555' }, accounts, byAccount),
      departmentOf({ department: 'juristic', channel: 'whatsapp', accountId: '1555' }, accounts, byAccount),
      departmentOf({ department: null, channel: 'facebook', accountId: 'p1' }, accounts, byAccount),
      departmentOf({ department: null, channel: 'facebook', accountId: 'p2' }, accounts, byAccount),
      departmentOf({ department: null, channel: 'line', accountId: 'respondio:9' }, accounts, byAccount),
      departmentOf({ department: null, channel: 'line', accountId: 'line:oa2' }, accounts, byAccount),
      departmentOf({ department: null, channel: 'line', accountId: 'line' }, accounts, byAccount),
      departmentOf({ department: null, channel: 'line', accountId: 'line' }, [], byAccount),
    ]).toEqual(['after_sales', 'juristic', 'purchasing', null, 'hr', 'juristic', 'sales', null]);
    const db = new MemoryDb();
    const rows = [
      { id: 'a', department: null, channel: 'whatsapp', accountId: '1555' }, { id: 'b', department: 'juristic', channel: 'whatsapp', accountId: '1555' },
      { id: 'c', department: null, channel: 'facebook', accountId: 'p1' }, { id: 'd', department: null, channel: 'facebook', accountId: 'p2' },
      { id: 'e', department: null, channel: 'line', accountId: 'respondio:9' }, { id: 'f', department: null, channel: 'line', accountId: 'line:oa2' },
      { id: 'g', department: null, channel: 'line', accountId: 'line' }, { id: 'h', department: 'it', channel: 'email', accountId: 'respondio:3' },
      { id: 'i', department: 'other', channel: 'facebook', accountId: 'p1' },
    ];
    for (const d of DEPARTMENTS) {
      const byWhere = rows.filter((r) => db.matches('inboxConversation', r, departmentWhere(d, accounts, byAccount)!)).map((r) => r.id);
      expect([d, rows.filter((r) => departmentOf(r, accounts, byAccount) === d).map((r) => r.id)]).toEqual([d, byWhere]);
    }
    // Company communication is its five departments together; the counts say what each button shows
    const company = rows.filter((r) => db.matches('inboxConversation', r, inboxViewWhere('company', accounts, byAccount)!)).map((r) => r.id);
    expect(company).toEqual(['c', 'e', 'h', 'i']);
    const counts = viewCounts(rows.map((r) => ({ ...r, n: 1 })), 4, accounts, byAccount);
    expect(counts).toMatchObject({ after_sales: 1, juristic: 2, purchasing: 1, hr: 1, sales: 1, it: 1, other: 1, company: 4, staff_groups: 4, rental: 0 });
    for (const d of DEPARTMENTS) expect([d, counts[d]]).toEqual([d, rows.filter((r) => db.matches('inboxConversation', r, departmentWhere(d, accounts, byAccount)!)).length]);
    expect([inboxViewWhere('nope', accounts), inboxViewWhere('staff_groups', accounts)]).toEqual([null, STAFF_GROUPS]);
  });

  it('the table is new; nothing else changes', () => {
    expect(INBOX_ACCOUNT_DEPARTMENT_STATEMENTS).toHaveLength(1);
    const [sql] = INBOX_ACCOUNT_DEPARTMENT_STATEMENTS;
    expect(sql).toMatch(/^CREATE TABLE IF NOT EXISTS "inbox_account_departments" \(/);
    expect(sql).toContain('PRIMARY KEY ("channel", "account_id")');
    expect(sql).not.toMatch(/\b(DROP|UPDATE|DELETE|ALTER|RENAME|INSERT)\b/i);
    const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
    expect(schema).toMatch(/model InboxAccountDepartment \{[\s\S]*?@@id\(\[channel, accountId\]\)\s*@@map\("inbox_account_departments"\)/);
  });

  const seedAll = () => world({
    lineAccount: [{ id: 'oa2', name: 'Premiere Residence', section: 'juristic', enabled: true }],
    user: [...PEOPLE.user], team: [], booking: [],
    agency: [{ id: 'ag1', name: 'Siam One' }, { id: 'ag2', name: 'Siam Two' }],
    agencyAssignment: [{ agencyId: 'ag1', employeeId: 'e-sal' }],
    respondIoChannel: [{ id: 9, name: 'GTG After Sales', source: 'line' }],
    inboxConversation: [
      chat('g1', { accountId: 'line:oa2', contactId: 'G1', groupKind: 'group', name: 'Juristic team' }),
      chat('g3', { contactId: 'G3', groupKind: 'room', contactType: 'staff', name: 'IT room' }),
      chat('g4', { contactId: 'G4', groupKind: 'group', contactType: 'agency', agencyId: 'ag1', name: 'Agency group' }),
      chat('w1', { channel: 'whatsapp', accountId: NUMBER, contactId: '66811112222', name: 'Customer on WhatsApp', contactType: 'customer' }),
      chat('f1', { channel: 'facebook', accountId: PAGE, contactId: 'F1', name: 'Customer on Facebook', contactType: 'customer' }),
      chat('r1', { accountId: 'respondio:9', contactId: '901', name: 'From respond.io' }),
      chat('a1', { channel: 'whatsapp', accountId: NUMBER, contactId: '66833334444', contactType: 'agency', agencyId: 'ag1', name: 'Agency one' }),
      chat('a2', { channel: 'whatsapp', accountId: NUMBER, contactId: '66855556666', contactType: 'agency', agencyId: 'ag2', name: 'Agency two' }),
    ],
  });
  const ids = (r: { items: { id: string }[] }) => r.items.map((i) => i.id).sort();

  it('a manager gives our accounts a department; LINE accounts keep their section; nobody else may; Activity History says it', async () => {
    const w = seedAll();
    const list = await w.inbox.accounts(mgr);
    expect(list.map((a: any) => [a.channel, a.accountId, a.label, a.department])).toEqual([
      ['facebook', PAGE, 'Facebook Test Page', null], ['instagram', INSTA, 'Instagram test.insta', null], ['line', 'respondio:9', 'LINE: GTG After Sales (respond.io)', null],
      ['whatsapp', NUMBER, 'WhatsApp Sales line', null],
    ].sort((a, b) => String(a[2]).localeCompare(String(b[2]))));
    await expect(w.inbox.accounts(ont)).rejects.toMatchObject({ status: 403 });
    await expect(w.inbox.setAccountDepartment(ont, { channel: 'whatsapp', accountId: NUMBER, department: 'after_sales' })).rejects.toMatchObject({ status: 403 });
    await expect(w.inbox.setAccountDepartment(mgr, { channel: 'line', accountId: 'line:oa2', department: 'hr' })).rejects.toMatchObject({ status: 400 });
    await expect(w.inbox.setAccountDepartment(mgr, { channel: 'whatsapp', accountId: 'not-ours', department: 'hr' })).rejects.toMatchObject({ status: 400 });
    await expect(w.inbox.setAccountDepartment(mgr, { channel: 'whatsapp', accountId: NUMBER, department: 'finance' })).rejects.toMatchObject({ status: 400 });
    const after = await w.inbox.setAccountDepartment(mgr, { channel: 'whatsapp', accountId: NUMBER, department: 'after_sales' });
    expect(after.find((a: any) => a.channel === 'whatsapp')).toMatchObject({ department: 'after_sales', chats: 3 });
    await w.inbox.setAccountDepartment(mgr, { channel: 'line', accountId: 'respondio:9', department: 'it' });
    await w.inbox.setAccountDepartment(mgr, { channel: 'line', accountId: 'respondio:9', department: null });
    await w.settle();
    expect(w.db.rows.inboxAccountDepartment.map((r: any) => [r.channel, r.accountId, r.department, r.updatedById])).toEqual([['whatsapp', NUMBER, 'after_sales', 'u-mgr']]);
    expect(w.db.rows.auditLog.map((a: any) => [a.entity, a.entityId, a.metadata.before, a.metadata.after])).toEqual([
      ['inbox_account', `whatsapp:${NUMBER}`, { department: null }, { department: 'After-sales support' }],
      ['inbox_account', 'line:respondio:9', { department: null }, { department: 'IT' }],
      ['inbox_account', 'line:respondio:9', { department: 'IT' }, { department: null }],
    ]);
  });

  it('a button has every chat of it this person may see, customers and agencies; the counts say the same', async () => {
    const w = seedAll();
    await w.inbox.setAccountDepartment(mgr, { channel: 'whatsapp', accountId: NUMBER, department: 'after_sales' });
    await w.inbox.change(mgr, 'f1', { department: 'it' });
    // a manager: the customers' chats and the agencies' together
    const page = await w.inbox.list(mgr, { space: 'agency', department: 'after_sales' });
    expect(ids(page)).toEqual(['a1', 'a2', 'w1']);
    expect(page.items.find((i: any) => i.id === 'w1')).toMatchObject({ department: 'after_sales', departmentChosen: false });
    expect(ids(await w.inbox.list(mgr, { space: 'agency', department: 'company' }))).toEqual(['f1']);
    expect(ids(await w.inbox.list(mgr, { space: 'agency', department: 'staff_groups' }))).toEqual(['g1', 'g3']);
    expect(ids(await w.inbox.list(mgr, { space: 'agency', department: 'juristic' }))).toEqual(['g1']);
    expect(page.counts.departments).toMatchObject({ all: 3, after_sales: 3, juristic: 1, it: 1, company: 1, staff_groups: 2, sales: 2 });
    // without a button, the Agency Inbox is the agencies' chats, as before
    expect(ids(await w.inbox.list(mgr, { space: 'agency' }))).toEqual(['a1', 'a2', 'g4']);
    // an agency seller: their own agency's chats only, in a button too
    expect(ids(await w.inbox.list(sak, { space: 'agency', department: 'after_sales' }))).toEqual(['a1']);
    expect((await w.inbox.list(sak, { space: 'agency', department: 'after_sales' })).counts.departments).toMatchObject({ after_sales: 1, staff_groups: 0, company: 0 });
    // the Unified Inbox keeps its department filter to its own chats, and has no buttons
    const unified = await w.inbox.list(ont, { department: 'after_sales' });
    expect([ids(unified), unified.counts.departments]).toEqual([['w1'], undefined]);
  });
});

describe('the page', () => {
  const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  const inbox = (f: string) => web('pages', 'online-sale', 'inbox', f);

  it('offers the server\'s departments, by the same words', () => {
    expect(WEB_DEPARTMENTS).toEqual(DEPARTMENTS.map((d) => [d, DEPARTMENT_LABEL[d]]));
    expect([departmentLabel('juristic'), departmentLabel(null), departmentLabel('nope')]).toEqual(['Juristic', null, null]);
  });

  it('the list filters by department, an old link by section still does; a manager alone has the box on the chat', () => {
    const list = inbox('ChatList.tsx');
    expect(list).toContain("onFilter({ department: e.target.value, section: '' })");
    expect(list).toContain("get('department') || get('section')");
    const pane = inbox('ChatPane.tsx');
    expect(pane).toMatch(/\{setup\.setsDepartment && \(\s*<TextField select size="small" label="Department"/);
    expect(pane).toContain('save({ department: e.target.value || null }');
  });

  it('the Agency Inbox has the department buttons, as the owner listed them; Company communication opens its own row (2026-12-27)', () => {
    expect(DEPARTMENT_BUTTONS.map((b) => b.label)).toEqual(['Sales agency', 'After-sales support', 'Rental', 'Company communication', 'Juristic', 'Online']);
    expect(COMPANY_BUTTONS.map((b) => b.key)).toEqual(['company', 'it', 'purchasing', 'hr', 'accounting', 'other', 'staff_groups']);
    expect(COMPANY_BUTTONS.find((b) => b.key === 'staff_groups')!.label).toBe('All company groups');
    // every button is one the server knows
    for (const b of [...DEPARTMENT_BUTTONS, ...COMPANY_BUTTONS]) expect(INBOX_VIEWS).toContain(b.key);
    const list = inbox('ListView.tsx');
    expect(list).toMatch(/\{space === 'agency' && \(\s*<DepartmentBar value=\{sp\.get\('department'\) \|\| sp\.get\('section'\) \|\| ''\} counts=\{data\?\.counts\.departments\} onPick=\{\(d\) => set\(\{ department: d, section: '' \}\)\} \/>/);
    const bar = inbox('DepartmentBar.tsx');
    expect(bar).toContain("button('', 'All', !value)");
    expect(bar).toContain("onPick(company ? '' : 'company')");
    expect(bar).toContain('aria-pressed');
    // the buttons show the department there, so the filter panel neither repeats nor counts it
    const chats = inbox('ChatList.tsx');
    expect(chats).toContain("const active = PANEL_KEYS.filter((k) => get(k) && !(buttons && (k === 'department' || k === 'section'))).length;");
    expect(chats).toContain('{!buttons && <TextField {...field} select label="Department"');
  });

  it('a manager sets the accounts\' departments from the Agency Inbox; the list is read again after', () => {
    const page = web('pages', 'online-sale', 'InboxPage.tsx');
    expect(page).toContain("{space === 'agency' && setup?.setsDepartment && <Button size=\"small\" variant=\"outlined\" startIcon={<AccountTreeRoundedIcon />} onClick={() => setAccounts(true)}>Account departments</Button>}");
    expect(page).toContain("usePageState('inbox.accounts', false, { step: true })");
    expect(page).toContain('onChanged={() => setListKey((k) => k + 1)}');
    const dialog = inbox('AccountDepartmentsDialog.tsx');
    expect(dialog).toContain("api.get<InboxAccount[]>('/online-sale/inbox/accounts')");
    expect(dialog).toContain("api.put<InboxAccount[]>('/online-sale/inbox/accounts/department', { channel: a.channel, accountId: a.accountId, department: department || null })");
    const routes = readFileSync(join(__dirname, '..', '..', 'src', 'inbox', 'inbox.controller.ts'), 'utf8');
    expect(routes).toContain("@Get('accounts')");
    expect(routes).toContain("@Put('accounts/department')");
  });

  it('WeChat and e-mail have their names and their own icons', () => {
    expect([CHANNEL_NAME.wechat, CHANNEL_NAME.email, CHANNEL_NAME.telegram]).toEqual(['WeChat', 'Email', 'Telegram']);
    const avatar = inbox('ChannelAvatar.tsx');
    for (const c of ['wechat', 'email', 'telegram']) expect(avatar).toMatch(new RegExp(`\\b${c}: '#[0-9A-F]{6}'`));
    expect(avatar).toMatch(/wechat: ForumRoundedIcon/);
    expect(web('components', 'LeadSourceIcon.tsx')).toContain("wechat: { channel: 'wechat', label: 'WeChat' }");
  });
});
