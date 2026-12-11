import { NUMBER, PAGE, ago, as, chat, world } from './world';

/** Unified Inbox (owner, 2026-12-08): the chats, over the real services and an in-memory database. */
/* eslint-disable @typescript-eslint/no-explicit-any */
const mgr = as('u-mgr');
const ont = as('u-ont');
const bkkDay = (hoursFromNow = 0) => new Date(Date.now() + (hoursFromNow + 7) * 3600_000).toISOString().slice(0, 10);
const ids = (r: { items: { id: string }[] }) => r.items.map((i) => i.id).sort();
const lead = (id: string, x = {}) => ({ id, name: `Customer ${id}`, createdAt: ago(48), ...x });
const wa = (id: string, x = {}) => ({ id, wamid: `w-${id}`, phoneNumberId: NUMBER, waId: '66811112222', direction: 'in', text: `text ${id}`, sentAt: ago(1), ...x });

afterEach(() => { delete process.env.META_WA_REPLIES_ENABLED; delete process.env.META_DM_REPLIES_ENABLED; jest.restoreAllMocks(); });

describe('who may use it', () => {
  it('Online Sale and managers; a field seller is refused the Unified Inbox on every service', async () => {
    // a field seller may open the Agency Inbox (agency-inbox.spec.ts), never a chat with a customer or its card
    const w = world({ inboxConversation: [chat('a')], inboxCard: [{ id: 'x', pipelineId: 'sales', subjectKey: 'chat:a', conversationId: 'a', stageId: 'received' }] });
    await expect(w.inbox.setup(ont)).resolves.toMatchObject({ me: { employeeId: 'e-ont', name: 'Ont Online' } });
    const sak = as('u-sal');
    for (const call of [
      () => w.inbox.setup(sak), () => w.inbox.list(sak, {}), () => w.inbox.open(sak, 'a'), () => w.inbox.change(sak, 'a', { status: 'resolved' }), () => w.inbox.remove(sak, 'a'),
      () => w.inbox.send(sak, 'a', 'x'), () => w.inbox.note(sak, 'a', 'x'), () => w.inbox.sendFile(sak, 'a', undefined, ''), () => w.inbox.file(sak, 'a', 'm'), () => w.inbox.templates(sak, 'a'),
      () => w.inbox.sendTemplate(sak, 'a', {}), () => w.inbox.draft(sak, 'a'), () => w.inbox.makeTask(sak, 'a', {} as any), () => w.inbox.remind(sak, 'a', {}), () => w.inbox.calendar(sak, '2026-12'),
      () => w.board.pipelines(sak), () => w.board.cards(sak, 'sales'), () => w.board.add(sak, 'sales', {}), () => w.board.create(sak, {}), () => w.board.save(sak, 'sales', {}), () => w.board.remove(sak, 'sales'),
      () => w.board.move(sak, 'x', 'y'), () => w.board.takeOff(sak, 'x'), () => w.board.people(sak, 'ann'), () => w.history.list(sak, {}), () => w.history.excel(sak, {}),
    ]) await expect(call()).rejects.toMatchObject({ status: 403 });
  });

  it('each channel says whether it works, and what is missing', async () => {
    const all = (await world().inbox.channels()).map((c) => [c.key, c.connected]);
    expect(all).toEqual([[`whatsapp:${NUMBER}`, true], ['facebook', true], ['instagram', true], ['line', true], ['email', false]]);
    const fb = (await world({}, { scopes: [] }).inbox.channels()).find((c) => c.key === 'facebook')!;
    expect(fb).toMatchObject({ connected: false, note: 'Meta has not given us the permission pages_messaging yet.' });
    expect((await world({ metaAsset: [] }).inbox.channels())[0]).toMatchObject({ key: 'whatsapp', connected: false });
  });
});

describe('messages come in', () => {
  const lineEvent = (id: string, text: string, user = 'U1', type = 'user') => ({ timestamp: Date.now(), source: { type, userId: user }, message: { id, type: 'text', text } });

  it('LINE: one chat for each person, a repeated webhook once, no groups and no bot commands', async () => {
    const w = world({ employee: [{ id: 'e1', name: 'Sak Sales', lineUserId: 'U2' }], agency: [{ id: 'ag1', name: 'Siam Test', lineUserId: 'U3' }] });
    await w.intake.lineMessage(lineEvent('1', 'Hello'));
    await w.intake.lineMessage(lineEvent('1', 'Hello'));
    await w.intake.lineMessage(lineEvent('2', 'Are you there?'));
    await w.intake.lineMessage(lineEvent('3', 'help'));
    await w.intake.lineMessage(lineEvent('4', 'Lunch?', 'U9', 'group'));
    await w.intake.lineMessage(lineEvent('5', 'I am late', 'U2'));
    await w.intake.lineMessage(lineEvent('6', 'Price list please', 'U3'));
    expect(w.db.rows.inboxMessage.map((m) => m.text)).toEqual(['Hello', 'Are you there?', 'I am late', 'Price list please']);
    expect(w.db.rows.inboxConversation.map((c) => [c.contactId, c.contactType, c.name, c.lastText])).toEqual([
      ['U1', 'unknown', null, 'Are you there?'], ['U2', 'staff', 'Sak Sales', 'I am late'], ['U3', 'agency', 'Siam Test', 'Price list please'],
    ]);
  });

  it('the bot keeps quiet for a day after a colleague has answered', async () => {
    const w = world();
    expect(await w.intake.lineMessage(lineEvent('1', 'Hello'))).toEqual({ answeredByUs: false });
    await w.inbox.send(mgr, w.db.rows.inboxConversation[0].id, 'Good morning');
    expect(await w.intake.lineMessage(lineEvent('2', 'Thanks'))).toEqual({ answeredByUs: true });
    w.db.rows.inboxMessage.find((m) => m.direction === 'out')!.sentAt = ago(25);
    expect(await w.intake.lineMessage(lineEvent('3', 'Hello again'))).toEqual({ answeredByUs: false });
  });

  it('a problem here never reaches the webhook', async () => {
    const w = world();
    w.db.inboxConversation.create = async () => { throw new Error('no table'); };
    await expect(w.intake.lineMessage(lineEvent('1', 'Hello'))).resolves.toEqual({ answeredByUs: false });
    await expect(w.intake.whatsapp({ phoneNumberId: NUMBER, waId: '1', direction: 'in', text: 'x', sentAt: new Date(), customerLeadId: null })).resolves.toBeUndefined();
  });

  it('WhatsApp messages from before the Inbox appear, once, the old ones resolved', async () => {
    const w = world({
      customerLead: [lead('c1')],
      waMessage: [wa('old', { waId: '661', sentAt: ago(24 * 30) }), wa('1', { waId: '662', sentAt: ago(5), customerLeadId: 'c1' }), wa('2', { waId: '662', direction: 'out', text: 'Our answer', sentAt: ago(4) })],
    });
    const r = await w.inbox.list(mgr, {});
    expect(r.items.map((i) => [i.name, i.status, i.waiting, i.lastText])).toEqual([['Customer c1', 'open', 'customer', 'Our answer'], ['+661', 'resolved', null, 'text old']]);
    expect(await w.intake.catchUpWhatsApp(new Date(), true)).toBe(0);
    expect(w.db.rows.inboxConversation).toHaveLength(2);
    // the messages are not copied
    expect(w.db.rows.inboxMessage).toHaveLength(0);
  });

  it('a customer who was deleted lets go of their chat, which is then unassigned', async () => {
    const w = world({ customerLead: [lead('c1', { ownerIds: ['e-sal'] })], inboxConversation: [chat('a', { customerLeadId: 'c1', contactType: 'customer' }), chat('b', { customerLeadId: 'gone', contactType: 'customer', name: 'Still Here' })] });
    const r = await w.inbox.list(mgr, { state: 'unassigned' });
    expect(r.items.map((i) => [i.id, i.name, i.customer, i.contactType])).toEqual([['b', 'Still Here', null, 'unknown']]);
    expect(w.db.rows.inboxConversation.map((c) => c.customerLeadId)).toEqual(['c1', null]);
  });
});

describe('the list and its filters', () => {
  const seed = () => world({
    customerLead: [lead('mine', { ownerIds: ['e-ont'], primaryType: 'prospect' }), lead('free', { phone: '0899998888' }), lead('named', { ownerName: 'Somebody old' }), lead('lost', { status: 'lost', ownerIds: ['e-sal'], nextFollowUpAt: ago(48) }),
      lead('due', { ownerIds: ['e-sal'], nextFollowUpAt: ago(30) })],
    inboxConversation: [
      chat('1', { customerLeadId: 'mine', contactType: 'customer' }), chat('2', { customerLeadId: 'free', contactType: 'customer', lastDirection: 'out', labels: ['VIP'] }), chat('3', { customerLeadId: 'named', contactType: 'customer' }),
      chat('4', { customerLeadId: 'lost', contactType: 'customer', status: 'resolved' }), chat('5', { assigneeId: 'e-ont' }), chat('6', { contactType: 'staff' }), chat('7', { customerLeadId: 'due', contactType: 'customer' }),
      chat('8', { blockedAt: new Date(), labels: ['Rude'] }), chat('9', { deletedAt: new Date(), labels: ['Gone'] }),
      // with an agency: in the Agency Inbox (2026-12-10), so in none of the lists, counts or labels below
      chat('g', { contactType: 'agency', agencyId: 'ag1', labels: ['Agent'], followUpAt: new Date(Date.now() + 3600_000 * 24) }),
      chat('w', { channel: 'whatsapp', accountId: NUMBER, contactId: '66812345678', name: null, followUpAt: new Date(Date.now() + 3600_000 * 24) }),
    ],
    inboxMessage: [
      { conversationId: '6', direction: 'in', text: 'Is 50% off real?', sentAt: ago(24 * 40) }, { conversationId: '5', direction: 'note', text: 'secret word', sentAt: ago(24 * 40) },
      { conversationId: 'g', direction: 'in', text: 'Is 50% commission real?', sentAt: ago(24 * 40) },
    ],
    waMessage: [wa('w1', { waId: '66812345678', text: 'Sea view please', sentAt: ago(1) })],
  });

  it('every filter, over the same chats', async () => {
    const w = seed();
    const get = async (q: object) => ids(await w.inbox.list(ont, q));
    expect(await get({})).toEqual(['1', '2', '3', '4', '5', '6', '7', 'w']);
    expect(await get({ state: 'waiting_us' })).toEqual(['1', '3', '5', '6', '7', 'w']);
    expect(await get({ state: 'waiting_customer' })).toEqual(['2']);
    // no owner, and no owner's name typed in either: the same "no seller" as the Online Leads queue
    expect(await get({ state: 'unassigned' })).toEqual(['2', '6', 'w']);
    expect(await get({ state: 'resolved' })).toEqual(['4']);
    expect(await get({ state: 'blocked' })).toEqual(['8']);
    expect(await get({ assignee: 'me' })).toEqual(['1', '5']);
    expect(await get({ assignee: 'e-sal' })).toEqual(['4', '7']);
    expect(await get({ contact: 'staff' })).toEqual(['6']);
    expect(await get({ contact: 'agency' })).toEqual([]);
    expect(await get({ stage: 'prospect' })).toEqual(['1']);
    expect(await get({ stage: 'closed' })).toEqual(['4']);
    expect(await get({ label: 'VIP' })).toEqual(['2']);
    expect(await get({ channel: `whatsapp:${NUMBER}` })).toEqual(['w']);
    expect(await get({ channel: 'line', state: 'waiting_customer' })).toEqual(['2']);
    // a closed customer's date is nobody's follow-up any more
    expect(await get({ followUp: 'overdue' })).toEqual(['7']);
    expect(await get({ followUp: 'tomorrow' })).toEqual(['w']);
    expect(await get({ followUp: 'all' })).toEqual(['7', 'w']);
    // a word that is not one of ours filters nothing
    expect(await get({ state: 'nonsense', channel: 'fax', stage: 'x' })).toHaveLength(8);
  });

  it('search: names, phones as written, labels, and words in either kind of message', async () => {
    const w = seed();
    const get = async (search: string) => ids(await w.inbox.list(ont, { search }));
    expect(await get('customer mine')).toEqual(['1']);
    expect(await get('081 234 5678')).toEqual(['w']);
    expect(await get('089 999 8888')).toEqual(['2']);
    expect(await get('vip')).toEqual(['2']);
    expect(await get('50%')).toEqual(['6']);
    expect(await get('SEA VIEW')).toEqual(['w']);
    expect(await get('secret word')).toEqual(['5']);
    expect(await get('rude')).toEqual([]);
  });

  it('dates are days in Bangkok, and a note is not a message', async () => {
    const w = seed();
    const old = bkkDay(-24 * 40);
    expect(ids(await w.inbox.list(ont, { from: old, to: old }))).toEqual(['6']);
    expect(ids(await w.inbox.list(ont, { from: bkkDay(-2) }))).toEqual(['w']);
  });

  it('counts follow the channel, and say the same as the filter', async () => {
    const w = seed();
    const r = await w.inbox.list(ont, {});
    expect(r.counts).toEqual({
      // each LINE account is counted as each WhatsApp number is (2026-12-10); 'line' is the main one
      channels: { all: 8, line: 7, 'line:line': 7, whatsapp: 1, [`whatsapp:${NUMBER}`]: 1 },
      states: { waiting_us: 6, waiting_customer: 1, unassigned: 3, resolved: 1, blocked: 1 }, followUps: { overdue: 1, today: 0, tomorrow: 1, all: 2 },
    });
    expect((await w.inbox.list(ont, { channel: 'line' })).counts.states.waiting_us).toBe(5);
    expect((await w.inbox.setup(ont)).labels).toEqual(['Rude', 'VIP']);
  });

  it('closes by itself after 7 quiet days, unless a follow-up is still to come or it was just reopened', async () => {
    const old = { lastAt: ago(24 * 8), lastInAt: ago(24 * 8) };
    const w = world({
      customerLead: [lead('c', { nextFollowUpAt: new Date(Date.now() + 3600_000 * 48) })],
      inboxConversation: [chat('quiet', old), chat('planned', { ...old, customerLeadId: 'c' }), chat('again', { ...old, reopenedAt: ago(2) }), chat('new')],
    });
    const r = await w.inbox.list(mgr, {});
    expect(Object.fromEntries(r.items.map((i) => [i.id, i.status]))).toEqual({ quiet: 'resolved', planned: 'open', again: 'open', new: 'open' });
    await w.settle();
    expect((await w.history.list(mgr, {})).items[0]).toMatchObject({ staff: 'System', record: 'Conversation: Person quiet', details: 'Status: Open → Resolved, no message for 7 days' });
  });
});

describe('one chat', () => {
  it('WhatsApp messages and our notes in order, with who wrote what', async () => {
    const w = world({
      inboxConversation: [chat('w', { channel: 'whatsapp', accountId: NUMBER, contactId: '66811112222', name: 'Ann' })],
      waMessage: [wa('1', { sentAt: ago(3) }), wa('2', { direction: 'out', text: 'Yes', sentAt: ago(1), sentById: 'u-ont', status: 'read' }), wa('other', { waId: '999' }), wa('pic', { type: 'image', text: '[image]', sentAt: ago(0.5), raw: { image: { id: '5' } } })],
      inboxMessage: [{ id: 'n', conversationId: 'w', direction: 'note', text: 'Wants two rooms', sentAt: ago(2), sentById: 'u-mgr' }],
    });
    const o = await w.inbox.open(mgr, 'w');
    expect(o.messages.map((m) => [m.id, m.direction, m.by])).toEqual([['1', 'in', null], ['n', 'note', 'Mali Manager'], ['2', 'out', 'Ont Online'], ['pic', 'in', null]]);
    expect(o.messages[3].file).toMatchObject({ kind: 'image' });
    expect(o.messages[0]).not.toHaveProperty('raw');
    expect(o.reply).toMatchObject({ can: false, why: 'off', files: true, templates: false, max: 4096 });
    await expect(w.inbox.open(mgr, 'nothing')).rejects.toMatchObject({ status: 404 });
  });

  it('labels, resolve and block are checked first, then written together with one line of history', async () => {
    const w = world({ inboxConversation: [chat('a')] });
    await expect(w.inbox.change(mgr, 'a', { labels: ['ok'], status: 'closed' })).rejects.toMatchObject({ status: 400 });
    expect(w.db.rows.inboxConversation[0].labels).toEqual([]);
    const o = await w.inbox.change(mgr, 'a', { labels: ['VIP'], status: 'resolved' });
    expect(o.chat).toMatchObject({ labels: ['VIP'], status: 'resolved', waiting: null });
    await w.inbox.change(mgr, 'a', { status: 'resolved' }); // the same again is no change
    await w.settle();
    expect((await w.history.list(mgr, {})).items.map((i) => i.details)).toEqual(['Labels: none → VIP · Status: Open → Resolved']);
    expect((await w.inbox.change(mgr, 'a', { blocked: true })).reply).toMatchObject({ can: false, why: 'blocked' });
    await expect(w.inbox.send(mgr, 'a', 'Hi')).rejects.toMatchObject({ status: 400 });
    expect(w.sent.line).toEqual([]);
  });

  it('a follow-up is the customer’s own date, so the Online Leads queue agrees', async () => {
    const w = world({ customerLead: [lead('c'), lead('lost', { status: 'lost' })], inboxConversation: [chat('a', { customerLeadId: 'c' }), chat('b'), chat('l', { customerLeadId: 'lost' })] });
    const day = bkkDay(48);
    const o = await w.inbox.change(mgr, 'a', { followUpOn: day });
    expect(o.chat.followUpOn).toBe(day);
    expect(w.db.rows.customerLead[0].nextFollowUpAt).toEqual(new Date(`${day}T18:00:00+07:00`));
    expect(w.db.rows.inboxConversation[0].followUpAt).toBeNull();
    // no customer, or a closed one: the chat's own
    for (const id of ['b', 'l']) expect((await w.inbox.change(mgr, id, { followUpOn: day })).chat.followUpOn).toBe(day);
    expect(w.db.rows.customerLead[1].nextFollowUpAt).toBeNull();
    expect((await w.inbox.change(mgr, 'a', { followUpOn: null })).chat.followUpOn).toBeNull();
    await expect(w.inbox.change(mgr, 'a', { followUpOn: '2020-01-01' })).rejects.toMatchObject({ status: 400 });
    expect((await w.inbox.calendar(mgr, day.slice(0, 7))).map((i) => [i.id, i.on, i.overdue]).sort()).toEqual([['b', day, false], ['l', day, false]]);
  });

  it('deleted: off the list, still there, and back when they write again', async () => {
    const w = world({ inboxConversation: [chat('a', { contactId: 'U1' })] });
    await w.inbox.remove(mgr, 'a');
    expect((await w.inbox.list(mgr, {})).total).toBe(0);
    await expect(w.inbox.open(mgr, 'a')).rejects.toMatchObject({ status: 404 });
    await w.intake.lineMessage({ timestamp: Date.now() + 1000, source: { type: 'user', userId: 'U1' }, message: { id: '7', type: 'text', text: 'Hello again' } });
    expect(ids(await w.inbox.list(mgr, {}))).toEqual(['a']);
  });
});

describe('giving a chat to somebody', () => {
  const base = () => world({
    customerLead: [lead('free'), lead('owned', { ownerIds: ['e-sal'] }), lead('walkin', { leadType: 'walk_in' })],
    inboxConversation: [chat('f', { customerLeadId: 'free' }), chat('o', { customerLeadId: 'owned' }), chat('w', { customerLeadId: 'walkin' }), chat('n')],
  });

  it('a customer with no seller gets this person, and they are told once', async () => {
    const w = base();
    expect((await w.inbox.change(mgr, 'f', { assigneeId: 'e-sal' })).chat.assignee).toEqual({ id: 'e-sal', name: 'Sak Sales', via: 'customer' });
    expect((await w.inbox.change(mgr, 'w', { assigneeId: 'e-sal' })).chat.assignee).toMatchObject({ id: 'e-sal', via: 'customer' });
    expect(w.db.rows.customerLead.map((c) => c.ownerIds)).toEqual([['e-sal'], ['e-sal'], ['e-sal']]);
    expect(w.sent.notices.map((n) => [n.users, n.link])).toEqual([[['u-sal'], '/customers/free'], [['u-sal'], '/customers/walkin']]);
  });

  it('a customer who has a seller keeps them: only the chat changes hands, and goes back', async () => {
    const w = base();
    expect((await w.inbox.change(mgr, 'o', { assigneeId: 'e-ont' })).chat.assignee).toEqual({ id: 'e-ont', name: 'Ont Online', via: 'chat' });
    expect(w.db.rows.customerLead[1].ownerIds).toEqual(['e-sal']);
    expect(w.sent.notices).toEqual([{ event: 'lead_assigned', users: ['u-ont'], title: 'A chat was assigned to you', link: '/online-sale/inbox?chat=o' }]);
    expect((await w.inbox.change(mgr, 'o', { assigneeId: null })).chat.assignee).toMatchObject({ id: 'e-sal', via: 'customer' });
  });

  it('a field seller cannot open the Inbox, so they cannot be given a chat that is only here', async () => {
    const w = base();
    await expect(w.inbox.change(mgr, 'n', { assigneeId: 'e-sal' })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('does not use the Inbox') });
    await expect(w.inbox.change(mgr, 'n', { assigneeId: 'e-gone' })).rejects.toMatchObject({ status: 400 });
    expect((await w.inbox.change(mgr, 'n', { assigneeId: 'e-ont' })).chat.assignee).toMatchObject({ id: 'e-ont' });
  });
});

describe('answering', () => {
  const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body }) as any;

  it('LINE: sent, kept, and the customer counts as answered', async () => {
    const w = world({ customerLead: [lead('c')], inboxConversation: [chat('a', { customerLeadId: 'c' })] });
    await w.inbox.send(ont, 'a', ' We are open until six ');
    expect(w.sent.line).toEqual([{ to: 'U-a', text: 'We are open until six' }]);
    expect(w.db.rows.inboxMessage).toMatchObject([{ direction: 'out', text: 'We are open until six', sentById: 'u-ont', status: 'sent' }]);
    expect(w.db.rows.customerLead[0].firstContactedAt).toBeInstanceOf(Date);
    expect((await w.inbox.list(ont, {})).items[0].waiting).toBe('customer');
    w.line.fails = 'monthly limit';
    await expect(w.inbox.send(ont, 'a', 'Again')).rejects.toMatchObject({ message: 'LINE did not send it: monthly limit' });
    expect(w.db.rows.inboxMessage).toHaveLength(1);
  });

  it('a note is never sent, and does not count as an answer', async () => {
    const w = world({ customerLead: [lead('c')], inboxConversation: [chat('a', { customerLeadId: 'c' })] });
    await w.inbox.note(mgr, 'a', 'Call him tonight');
    expect(w.sent.line).toEqual([]);
    expect(w.db.rows.customerLead[0].firstContactedAt).toBeNull();
    expect((await w.inbox.list(ont, {})).items[0]).toMatchObject({ waiting: 'us', lastText: 'Hello' });
    await expect(w.inbox.note(mgr, 'a', '  ')).rejects.toMatchObject({ status: 400 });
  });

  it('WhatsApp: from the number the chat is on, and only while the switch is on', async () => {
    const w = world({ inboxConversation: [chat('w', { channel: 'whatsapp', accountId: NUMBER, contactId: '66811112222' })], waMessage: [wa('1')] });
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(json({ messages: [{ id: 'wamid.out' }] }));
    await expect(w.inbox.send(mgr, 'w', 'Hi')).rejects.toMatchObject({ status: 403 });
    expect(fetch).not.toHaveBeenCalled();
    process.env.META_WA_REPLIES_ENABLED = 'true';
    await w.inbox.send(mgr, 'w', 'Hi');
    expect(String(fetch.mock.calls[0][0])).toContain(`/${NUMBER}/messages`);
    expect(w.db.rows.waMessage.at(-1)).toMatchObject({ direction: 'out', text: 'Hi', sentById: 'u-mgr' });
    expect((await w.inbox.open(mgr, 'w')).chat).toMatchObject({ lastText: 'Hi', waiting: 'customer' });
  });

  it('a file goes to WhatsApp and is kept, so it can be opened again; other kinds are refused before anything is sent', async () => {
    process.env.META_WA_REPLIES_ENABLED = 'true';
    const w = world({ inboxConversation: [chat('w', { channel: 'whatsapp', accountId: NUMBER, contactId: '66811112222' }), chat('l')], waMessage: [wa('1')] });
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValueOnce(json({ id: 'media1' })).mockResolvedValueOnce(json({ messages: [{ id: 'wamid.file' }] }));
    const file = (mimetype: string, originalname = 'plan.pdf', bytes = 4) => ({ buffer: Buffer.alloc(bytes, 1), originalname, mimetype });
    for (const bad of [file('text/html', 'x.html'), file('image/png', 'x.png', 6 * 1024 * 1024), undefined]) await expect(w.inbox.sendFile(mgr, 'w', bad, '')).rejects.toMatchObject({ status: 400 });
    await expect(w.inbox.sendFile(mgr, 'l', file('application/pdf'), '')).rejects.toMatchObject({ message: 'Files can be sent on WhatsApp only' });
    expect(fetch).not.toHaveBeenCalled();
    // multer hands over a Thai name as latin1
    await w.inbox.sendFile(mgr, 'w', file('application/pdf', Buffer.from('ราคา.pdf', 'utf8').toString('latin1')), 'The plan');
    const row = w.db.rows.waMessage.at(-1)!;
    expect(row.text).toBe('[document] ราคา.pdf The plan');
    expect(await w.inbox.file(mgr, 'w', row.id)).toMatchObject({ mime: 'application/pdf', name: 'ราคา.pdf' });
    // a file belongs to its chat: another chat's address does not open it
    await expect(w.inbox.file(mgr, 'l', row.id)).rejects.toMatchObject({ status: 404 });
  });

  it('a template: every blank filled in, and the words kept as they were read', async () => {
    process.env.META_WA_REPLIES_ENABLED = 'true';
    const w = world({ inboxConversation: [chat('w', { channel: 'whatsapp', accountId: NUMBER, contactId: '66811112222', lastInAt: ago(50) })], waMessage: [wa('1', { sentAt: ago(50) })] });
    w.conn.templates = [
      { name: 'hello', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hello {{1}}, this is {{2}}.' }] },
      { name: 'waiting', language: 'en', status: 'PENDING', components: [{ type: 'BODY', text: 'x' }] },
      { name: 'photo', language: 'en', status: 'APPROVED', components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'x' }] },
    ];
    expect((await w.inbox.templates(mgr, 'w')).map((t) => [t.name, t.fields])).toEqual([['hello', ['1', '2']]]);
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(json({ messages: [{ id: 'wamid.t' }] }));
    await expect(w.inbox.send(mgr, 'w', 'Free text')).rejects.toMatchObject({ status: 400 });
    await expect(w.inbox.sendTemplate(mgr, 'w', { name: 'hello', language: 'en', values: ['Ann', ' '] })).rejects.toMatchObject({ status: 400 });
    await expect(w.inbox.sendTemplate(mgr, 'w', { name: 'waiting', language: 'en', values: [] })).rejects.toMatchObject({ status: 400 });
    expect(fetch).not.toHaveBeenCalled();
    await w.inbox.sendTemplate(mgr, 'w', { name: 'hello', language: 'en', values: ['Ann', 'Mali'] });
    expect(JSON.parse((fetch.mock.calls[0][1] as any).body).template).toEqual({ name: 'hello', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Ann' }, { type: 'text', text: 'Mali' }] }] });
    expect(w.db.rows.waMessage.at(-1)).toMatchObject({ type: 'template', text: 'Hello Ann, this is Mali.' });
  });

  it('Facebook: within 24 hours, with the Page’s own token; Meta’s copy of it is not a second message', async () => {
    process.env.META_DM_REPLIES_ENABLED = 'true';
    const w = world({ inboxConversation: [chat('f', { channel: 'facebook', accountId: PAGE, contactId: '42' }), chat('old', { channel: 'facebook', accountId: PAGE, contactId: '43', lastInAt: ago(25) })] });
    w.conn.profile = { access_token: 'page-token' };
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(json({ message_id: 'm.1' }));
    await w.inbox.send(ont, 'f', 'Hi there');
    expect((fetch.mock.calls[0][1] as any).headers.Authorization).toBe('Bearer page-token');
    await w.dm.fromWebhook({ object: 'page', entry: [{ id: PAGE, messaging: [{ sender: { id: PAGE }, recipient: { id: '42' }, timestamp: Date.now(), message: { mid: 'm.1', text: 'Hi there', is_echo: true } }] }] });
    expect(w.db.rows.inboxMessage).toHaveLength(1);
    await expect(w.inbox.send(ont, 'old', 'Hi')).rejects.toMatchObject({ status: 400 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('no AI on the server, no draft', async () => {
    const w = world({ inboxConversation: [chat('a')] });
    expect((await w.inbox.setup(mgr)).ai).toBe(false);
    await expect(w.inbox.draft(mgr, 'a')).rejects.toMatchObject({ status: 503 });
  });
});

describe('tasks', () => {
  const seed = () => world({
    customerLead: [lead('c')],
    inboxConversation: [chat('w', { channel: 'whatsapp', accountId: NUMBER, contactId: '66811112222', customerLeadId: 'c' }), chat('l', { agencyId: 'ag1' })],
    waMessage: [wa('m1', { sentAt: ago(3) }), wa('m2', { type: 'image', text: '[image]', sentAt: ago(2), raw: { image: { id: '9' } } }), wa('m3', { type: 'document', text: '[document] a.pdf', sentAt: ago(1), raw: { document: { id: '10', filename: 'a.pdf' } } })],
    inboxMessage: [{ id: 'n1', conversationId: 'w', direction: 'note', text: 'Ours', sentAt: ago(1) }, { id: 'x1', conversationId: 'l', direction: 'in', text: 'Other chat', sentAt: ago(1) }],
    inboxFile: [{ messageId: 'm2', path: 'inbox/p', mime: 'image/jpeg', name: 'photo.jpg', size: 5 }],
  });
  // a task about a customer is a follow-up with its day and time (owner, 2026-12-09, 53.jpg; task-due.rules.ts)
  const form = (x = {}) => ({ title: 'Send the plan', assignedToId: 'e-sal', dueDate: '2099-01-15', dueTime: '10:00', ...x }) as any;

  it('from one message: about its customer, linked both ways, the person told, and only once', async () => {
    const w = seed();
    const made = await w.inbox.makeTask(mgr, 'w', form({ messageIds: ['m1'] }));
    expect(w.db.rows.task).toMatchObject([{ id: made.id, customerLeadId: 'c', customerName: 'Customer c', sourceType: 'wa_message', sourceId: 'm1', assignedToId: 'e-sal' }]);
    expect(w.sent.notices.map((n) => n.users)).toEqual([['u-sal']]);
    const o = await w.inbox.open(mgr, 'w');
    expect(o.messages.find((m) => m.id === 'm1')!.task).toMatchObject({ id: made.id, canOpen: true });
    expect(o.tasks).toMatchObject([{ id: made.id, title: 'Send the plan', messages: 1, people: ['Sak Sales'] }]);
    expect((await w.inbox.list(mgr, {})).items.find((i) => i.id === 'w')).toMatchObject({ taskCount: 1, tasks: [{ title: 'Send the plan' }] });
    await expect(w.inbox.makeTask(mgr, 'w', form({ messageIds: ['m1'] }))).rejects.toMatchObject({ status: 409 });
  });

  it('from several: their files go with it, and it says how many did not', async () => {
    const w = seed();
    jest.spyOn(w.wa, 'download').mockResolvedValue(null); // Meta no longer has the document
    const made = await w.inbox.makeTask(mgr, 'w', form({ messageIds: ['m1', 'm2', 'm3', 'n1'] }));
    expect(made.filesMissing).toBe(1);
    expect(w.db.rows.attachment).toMatchObject([{ entity: 'task', entityId: made.id, name: 'photo.jpg', path: 'inbox/p' }]);
    const o = await w.inbox.open(mgr, 'w');
    expect(o.messages.filter((m) => m.task?.id === made.id).map((m) => m.id).sort()).toEqual(['m1', 'm2', 'm3', 'n1']);
    // the same messages can go into another task
    await expect(w.inbox.makeTask(mgr, 'w', form({ messageIds: ['m1', 'm2'] }))).resolves.toHaveProperty('id');
  });

  it('about the whole chat, with its agency', async () => {
    const w = seed();
    await w.inbox.makeTask(mgr, 'l', form({}));
    expect(w.db.rows.task[0]).toMatchObject({ sourceType: 'inbox_chat', agencyId: 'ag1' });
    expect((await w.inbox.open(mgr, 'l')).tasks).toMatchObject([{ messages: 0 }]);
  });

  it('a message of another chat cannot be taken', async () => {
    const w = seed();
    await expect(w.inbox.makeTask(mgr, 'w', form({ messageIds: ['m1', 'x1'] }))).rejects.toMatchObject({ status: 404 });
    expect(w.db.rows.task).toHaveLength(0);
  });

  it('remind me: a task for yourself at that time, never in the past', async () => {
    const w = seed();
    const date = bkkDay(24);
    await w.inbox.remind(ont, 'w', { messageId: 'm1', date, time: '09:00' });
    expect(w.db.rows.task[0]).toMatchObject({ assignedToId: 'e-ont', dueTime: '09:00', title: 'Reminder: Customer c, "text m1"', sourceType: 'inbox_reminder', customerLeadId: 'c' });
    for (const bad of [{ date: bkkDay(-24), time: '09:00' }, { date, time: '25:00' }, { time: '09:00' }, {}]) await expect(w.inbox.remind(ont, 'w', bad)).rejects.toMatchObject({ status: 400 });
    await expect(w.inbox.remind(ont, 'w', { messageId: 'x1', date, time: '09:00' })).rejects.toMatchObject({ status: 404 });
    expect(w.db.rows.task).toHaveLength(1);
  });
});
