import 'reflect-metadata';
import { ROLES_KEY } from '../../src/auth/guards';
import { InboxController } from '../../src/inbox/inbox.controller';
import { AGENCY_CHAT_REFUSED, CUSTOMER_CHAT_REFUSED } from '../../src/inbox/inbox-space.service';
import { type SpaceScope, chatSpace, historyInSpace, inSpace, sellsToAgencies, spaceOf, spaceWhere } from '../../src/inbox/inbox.rules';
import { MemoryDb } from './memory-db';
import { PEOPLE, as, chat, world } from './world';

/**
 * Agency Inbox (owner, 2026-12-10: "make a place for online sales and a place for agency sales, separate
 * view permission"). Chats with an agency have a place of their own: an agency's seller sees the chats of
 * their own agencies; Online Sale keeps the customers' chats; managers see both.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

describe('the rule, with no database', () => {
  const rows = [
    { id: 'c', contactType: 'customer', agencyId: null, assigneeId: null }, { id: 'u', contactType: 'unknown', agencyId: null, assigneeId: null },
    { id: 's', contactType: 'staff', agencyId: null, assigneeId: null }, { id: 'a1', contactType: 'agency', agencyId: 'ag1', assigneeId: null },
    { id: 'a2', contactType: 'agency', agencyId: 'ag2', assigneeId: null }, { id: 'a3', contactType: 'agency', agencyId: 'ag2', assigneeId: 'e-me' },
    { id: 'a4', contactType: 'agency', agencyId: null, assigneeId: null },
  ];
  const db = new MemoryDb();
  // the `where` (lists, counts) and the check of one chat (open, reply, cards, history) give the same answer
  const seen = (s: SpaceScope) => {
    const byWhere = rows.filter((r) => db.matches('inboxConversation', r, spaceWhere(s))).map((r) => r.id);
    expect(rows.filter((r) => inSpace(s, r)).map((r) => r.id)).toEqual(byWhere);
    return byWhere;
  };

  it('the address names the space; anything else is the Unified Inbox, so the page as it was keeps working', () => {
    expect([spaceOf('agency'), spaceOf('online'), spaceOf(undefined), spaceOf('AGENCY'), spaceOf(['agency'])]).toEqual(['agency', 'online', 'online', 'online', 'online']);
    expect(rows.map(chatSpace)).toEqual(['online', 'online', 'online', 'agency', 'agency', 'agency', 'agency']);
  });

  it('online: every chat but the agencies\'; agency: all of them for a manager, their own agencies\' and the ones given to them for anybody else', () => {
    expect(seen({ space: 'online' })).toEqual(['c', 'u', 's']);
    expect(seen({ space: 'agency', agencyIds: null, employeeId: 'e-mgr' })).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(seen({ space: 'agency', agencyIds: ['ag1'], employeeId: 'e-me' })).toEqual(['a1', 'a3']);
    expect(seen({ space: 'agency', agencyIds: ['ag1', 'ag2'], employeeId: null })).toEqual(['a1', 'a2', 'a3']);
    // nothing of theirs: an empty list, never every chat
    expect(seen({ space: 'agency', agencyIds: [], employeeId: null })).toEqual([]);
    expect(seen({ space: 'agency', agencyIds: [], employeeId: 'e-nobody' })).toEqual([]);
  });

  it('who an agency chat can be given to: Sales and Closer by role or position, never Online Sale', () => {
    expect([sellsToAgencies('sales', 'sales'), sellsToAgencies('closer', null), sellsToAgencies('staff', 'closer'), sellsToAgencies('sales', null)]).toEqual([true, true, true, true]);
    expect([sellsToAgencies('sales', 'online_sale'), sellsToAgencies('hr', null), sellsToAgencies(null, 'businessman')]).toEqual([false, false, false]);
  });

  it('Activity History: a line follows its chat; the templates are both inboxes\'; the rest is Online Sale\'s', () => {
    const agency: SpaceScope = { space: 'agency', agencyIds: ['ag1'], employeeId: null };
    expect(historyInSpace(agency, 'inbox_message', rows[3])).toBe(true);
    expect(historyInSpace(agency, 'inbox_message', rows[4])).toBe(false);
    expect(historyInSpace(agency, 'inbox_message', rows[0])).toBe(false);
    expect(historyInSpace({ space: 'online' }, 'inbox_message', rows[0])).toBe(true);
    expect([historyInSpace(agency, 'inbox_pipeline', null), historyInSpace({ space: 'online' }, 'inbox_pipeline', null)]).toEqual([true, true]);
    expect([historyInSpace(agency, 'inbox_card', null), historyInSpace({ space: 'online' }, 'inbox_card', null)]).toEqual([false, true]);
  });

  it('the guard lets the agencies\' sellers in; the services decide the rest', () => {
    expect(Reflect.getMetadata(ROLES_KEY, InboxController)).toEqual(['manager', 'admin', 'super_admin', 'sales', 'closer']);
  });
});

describe('through the services', () => {
  const sak = as('u-sal');
  const ont = as('u-ont');
  const mgr = as('u-mgr');
  const cls = { id: 'u-cls', name: 'Chai Closer', role: 'closer', activeRole: 'closer' } as any;
  const tomorrow = new Date(Date.now() + 24 * 3600_000);
  const seed = () => world({
    user: [...PEOPLE.user, { id: 'u-cls', name: 'Chai Closer', role: 'closer' }, { id: 'u-oth', name: 'Oth Other', role: 'sales' }],
    employee: [
      ...PEOPLE.employee.map((e) => (e.id === 'e-sal' ? { ...e, teamId: 't1' } : e)),
      { id: 'e-cls', name: 'Chai Closer', userId: 'u-cls', position: 'closer', teamId: 't1' }, { id: 'e-oth', name: 'Oth Other', userId: 'u-oth', position: 'sales' },
    ],
    team: [{ id: 't1', name: 'Team One', leaderId: 'e-cls', isActive: true }],
    agency: [{ id: 'ag1', name: 'Siam One' }, { id: 'ag2', name: 'Siam Two' }, { id: 'ag3', name: 'Siam Three' }, { id: 'ag4', name: 'Siam Four' }],
    agencyAssignment: [
      { agencyId: 'ag1', employeeId: 'e-sal' }, { agencyId: 'ag2', employeeId: 'e-oth' }, { agencyId: 'ag4', employeeId: 'e-sal', isActive: false },
    ],
    // a deal Sak is on brings its agency into sight
    booking: [{ id: 'b1', saleId: 'u-sal', agencyId: 'ag3' }],
    inboxConversation: [
      chat('c', { contactType: 'customer', followUpAt: tomorrow }), chat('a1', { contactType: 'agency', agencyId: 'ag1', followUpAt: tomorrow }),
      chat('a2', { contactType: 'agency', agencyId: 'ag2' }), chat('a3', { contactType: 'agency', agencyId: 'ag2', assigneeId: 'e-sal' }),
      chat('a4', { contactType: 'agency' }), chat('a5', { contactType: 'agency', agencyId: 'ag3' }), chat('a6', { contactType: 'agency', agencyId: 'ag4' }),
    ],
    inboxPipeline: [{ id: 'sales', name: 'Sales', stages: [{ id: 'received', name: 'Received message' }, { id: 'price', name: 'Sent price' }] }],
    inboxCard: [
      { id: 'x1', pipelineId: 'sales', subjectKey: 'chat:a1', conversationId: 'a1', stageId: 'received' },
      { id: 'x2', pipelineId: 'sales', subjectKey: 'chat:a2', conversationId: 'a2', stageId: 'received' },
      { id: 'xc', pipelineId: 'sales', subjectKey: 'chat:c', conversationId: 'c', stageId: 'received' },
    ],
  });
  const ids = (r: { items: { id: string }[] }) => r.items.map((i) => i.id).sort();

  it('each sees their own: a seller their agencies, a team lead the team\'s, a manager every one, Online Sale none and no error', async () => {
    const w = seed();
    expect(ids(await w.inbox.list(sak, { space: 'agency' }))).toEqual(['a1', 'a3', 'a5']);
    expect(ids(await w.inbox.list(cls, { space: 'agency' }))).toEqual(['a1', 'a5']);
    expect(ids(await w.inbox.list(mgr, { space: 'agency' }))).toEqual(['a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
    expect(ids(await w.inbox.list(ont, { space: 'agency' }))).toEqual([]);
    // the counts are of the same chats
    expect((await w.inbox.list(sak, { space: 'agency' })).counts.channels.all).toBe(3);
    // the Unified Inbox keeps the customers' chats, and still refuses a field seller
    expect(ids(await w.inbox.list(mgr, {}))).toEqual(['c']);
    expect(ids(await w.inbox.list(ont, {}))).toEqual(['c']);
    await expect(w.inbox.list(sak, {})).rejects.toMatchObject({ status: 403 });
    await expect(w.inbox.list(cls, {})).rejects.toMatchObject({ status: 403 });
  });

  it('one chat: opened in its own space, refused with the reason otherwise', async () => {
    const w = seed();
    await expect(w.inbox.open(sak, 'a1')).resolves.toMatchObject({ chat: { id: 'a1', agency: { id: 'ag1', name: 'Siam One' } } });
    await expect(w.inbox.note(sak, 'a3', 'Called them')).resolves.toMatchObject({ ok: true });
    for (const call of [() => w.inbox.open(sak, 'a2'), () => w.inbox.change(sak, 'a2', { status: 'resolved' }), () => w.inbox.send(sak, 'a2', 'x'), () => w.inbox.remove(sak, 'a6')]) {
      await expect(call()).rejects.toMatchObject({ status: 403, message: AGENCY_CHAT_REFUSED });
    }
    await expect(w.inbox.open(sak, 'c')).rejects.toMatchObject({ status: 403, message: CUSTOMER_CHAT_REFUSED });
    await expect(w.inbox.open(ont, 'a1')).rejects.toMatchObject({ status: 403, message: AGENCY_CHAT_REFUSED });
    await expect(w.inbox.open(mgr, 'a4')).resolves.toMatchObject({ chat: { id: 'a4' } });
    await expect(w.inbox.open(mgr, 'c')).resolves.toMatchObject({ chat: { id: 'c' } });
    expect(w.db.rows.inboxConversation.find((c) => c.id === 'a2').status).toBe('open');
  });

  it('the page: who they are, and the agencies\' sellers and managers to give a chat to', async () => {
    const w = seed();
    const s = await w.inbox.setup(sak, 'agency');
    expect(s).toMatchObject({ me: { employeeId: 'e-sal', name: 'Sak Sales' }, space: 'agency' });
    expect(s.people.map((p) => p.name)).toEqual(['Chai Closer', 'Mali Manager', 'Oth Other', 'Sak Sales']);
    expect(s.people.every((p) => p.opensInbox)).toBe(true);
    // the Unified Inbox offers what it did
    expect((await w.inbox.setup(ont)).people.map((p) => p.name)).toContain('Ont Online');
    await expect(w.inbox.setup(sak)).rejects.toMatchObject({ status: 403 });
  });

  it('given to a seller: they see it, are told with a link to the Agency Inbox; Online Sale cannot be given one', async () => {
    const w = seed();
    await w.inbox.change(mgr, 'a2', { assigneeId: 'e-sal' });
    expect(ids(await w.inbox.list(sak, { space: 'agency' }))).toEqual(['a1', 'a2', 'a3', 'a5']);
    expect(w.sent.notices).toEqual([{ event: 'lead_assigned', users: ['u-sal'], title: 'A chat was assigned to you', link: '/agency-inbox?chat=a2' }]);
    await expect(w.inbox.change(mgr, 'a4', { assigneeId: 'e-ont' })).rejects.toMatchObject({ status: 400, message: 'Choose an active seller or manager' });
  });

  it('the calendar and Activity History follow the same rule', async () => {
    const w = seed();
    const month = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
    expect((await w.inbox.calendar(mgr, month, 'agency')).map((d) => d.id)).toEqual(['a1']);
    expect((await w.inbox.calendar(mgr, month)).map((d) => d.id)).toEqual(['c']);
    expect((await w.inbox.calendar(sak, month, 'agency')).map((d) => d.id)).toEqual(['a1']);
    expect((await w.inbox.calendar(cls, month, 'agency')).map((d) => d.id)).toEqual(['a1']);

    await w.inbox.note(mgr, 'a1', 'About ag1');
    await w.inbox.note(mgr, 'a2', 'About ag2');
    await w.inbox.note(mgr, 'c', 'About the customer');
    await w.inbox.change(mgr, 'a1', { labels: ['Hot'] });
    await w.settle();
    const records = async (user: any, space?: string) => (await w.history.list(user, { space })).items.map((i) => i.record).sort();
    expect(await records(mgr, 'agency')).toEqual(['Conversation: Person a1', 'Message: Person a1', 'Message: Person a2']);
    expect(await records(mgr)).toEqual(['Message: Person c']);
    expect(await records(sak, 'agency')).toEqual(['Conversation: Person a1', 'Message: Person a1']);
    await expect(w.history.list(sak, {})).rejects.toMatchObject({ status: 403 });
    // and its labels are its own
    expect((await w.inbox.setup(mgr, 'agency')).labels).toEqual(['Hot']);
    expect((await w.inbox.setup(mgr)).labels).toEqual([]);
  });

  it('the board: shared templates, which Online Sale keeps; each inbox shows and moves the cards of its own chats', async () => {
    const w = seed();
    const names = async (user: any, space?: string) => (await w.board.cards(user, 'sales', space)).cards.map((c) => c.name).sort();
    expect(await names(mgr, 'agency')).toEqual(['Person a1', 'Person a2']);
    expect(await names(mgr)).toEqual(['Person c']);
    expect(await names(sak, 'agency')).toEqual(['Person a1']);
    expect((await w.board.pipelines(sak, 'agency')).map((p) => p.name)).toEqual(['Sales']);
    await expect(w.board.move(sak, 'x1', 'price')).resolves.toEqual({ ok: true });
    await expect(w.board.move(sak, 'x2', 'price')).rejects.toMatchObject({ status: 403 });
    await expect(w.board.move(sak, 'xc', 'price')).rejects.toMatchObject({ status: 403 });
    await expect(w.board.add(sak, 'sales', { chatId: 'a2' }, 'agency')).rejects.toMatchObject({ status: 403 });
    await expect(w.board.add(sak, 'sales', { chatId: 'a3' }, 'agency')).resolves.toMatchObject({ id: expect.any(String) });
    await expect(w.board.add(mgr, 'sales', { chatId: 'a4' })).rejects.toMatchObject({ status: 400 }); // an agency chat, on the Unified Inbox's board
    await expect(w.board.add(mgr, 'sales', { customerId: 'nobody' }, 'agency')).rejects.toMatchObject({ status: 400 });
    for (const call of [() => w.board.create(sak, { name: 'Mine', stages: [{ name: 'One' }] }), () => w.board.save(sak, 'sales', {}), () => w.board.remove(sak, 'sales')]) {
      await expect(call()).rejects.toMatchObject({ status: 403 });
    }
    // who can be put on it: the agency chats they see, by name
    expect((await w.board.people(sak, 'Person a', 'agency')).map((p) => p.chatId).sort()).toEqual(['a1', 'a3', 'a5']);
    expect((await w.board.people(mgr, 'Person')).map((p) => p.chatId)).toEqual(['c']);
  });
});
