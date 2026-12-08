import { NUMBER, PAGE, ago, as, chat, world } from './world';

/**
 * Unified Inbox (2026-12-08): what the review of the first version found. Two things at once, things in
 * the wrong order, and people who are not who they were.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const mgr = as('u-mgr');
const ont = as('u-ont');
const WA = '66811112222';
const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
const msg = (mid: string, x: Record<string, unknown> = {}, from = '42', to = PAGE, ts = Date.now()) => ({ sender: { id: from }, recipient: { id: to }, timestamp: ts, message: { mid, text: 'hi', ...x } });
const hook = (messaging: unknown[]) => ({ object: 'page', entry: [{ id: PAGE, time: 1, messaging }] });
const bkkDay = (days: number) => new Date(Date.now() + days * 86_400_000 + 7 * 3600_000).toISOString().slice(0, 10);

afterEach(() => { jest.restoreAllMocks(); delete process.env.META_WA_REPLIES_ENABLED; });

describe('at the same moment', () => {
  it.each([['two first messages', '1', '2'], ['the same webhook twice', '1', '1']])('%s make one lead', async (_, a, b) => {
    const w = world();
    for (const t of ['customerLead', 'inboxMessage', 'inboxConversation']) for (const k of ['findFirst', 'findUnique', 'create']) { const f = w.db[t][k]; w.db[t][k] = async (q: unknown) => { await wait(2); return f(q); }; }
    await Promise.all([w.dm.fromWebhook(hook([msg(a)])), w.dm.fromWebhook(hook([msg(b)]))]);
    expect(w.db.rows.customerLead).toHaveLength(1);
    expect(w.db.rows.customerRecord).toHaveLength(1);
    expect(w.db.rows.inboxConversation).toMatchObject([{ customerLeadId: w.db.rows.customerLead[0].id }]);
  });

  it('our answer and their next question: the question is the last one, whichever is written last', async () => {
    const w = world({ customerLead: [{ id: 'k', name: 'K' }], inboxConversation: [chat('c1', { channel: 'facebook', accountId: PAGE, contactId: '42', customerLeadId: 'k' })] });
    const create = w.db.inboxMessage.create;
    w.db.inboxMessage.create = async (q: any) => { const r = await create(q); if (q.data.direction === 'out') await wait(10); return r; };
    const t = Date.now();
    await Promise.all([w.dm.fromWebhook(hook([msg('1', { is_echo: true, text: 'Our answer' }, PAGE, '42', t - 900)])), w.dm.fromWebhook(hook([msg('2', { text: 'Their question' }, '42', PAGE, t)]))]);
    expect(w.db.rows.inboxConversation[0]).toMatchObject({ lastText: 'Their question', lastDirection: 'in' });
  });

  it('a message already on its way when somebody presses Resolve brings the chat back', async () => {
    const w = world({ inboxConversation: [chat('c1', { contactId: 'U1' })] });
    await w.inbox.change(mgr, 'c1', { status: 'resolved' });
    await w.intake.lineMessage({ timestamp: Date.now() - 1500, source: { type: 'user', userId: 'U1' }, message: { id: '88', type: 'text', text: 'One more question' } });
    expect(w.db.rows.inboxConversation[0]).toMatchObject({ status: 'open', lastText: 'One more question' });
  });
});

describe('taking messages in', () => {
  it('three photos sent at once are three, each with its own file', async () => {
    const w = world();
    w.files.onModuleInit();
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(Buffer.alloc(5, 1), { headers: { 'content-type': 'image/jpeg' } }));
    const photo = (n: number) => ({ type: 'image', payload: { url: `https://scontent.fbcdn.net/${n}.jpg` } });
    const body = hook([msg('1', { text: 'The room', attachments: [photo(1), photo(2), photo(3)] })]);
    await w.dm.fromWebhook(body);
    await w.dm.fromWebhook(body);
    await wait(20);
    expect((global.fetch as jest.Mock).mock.calls.map((c) => c[0])).toEqual([1, 2, 3].map((n) => `https://scontent.fbcdn.net/${n}.jpg`));
    expect(w.db.rows.inboxFile).toHaveLength(3);
    const { messages } = await w.inbox.open(mgr, w.db.rows.inboxConversation[0].id);
    expect(messages.map((m: any) => m.text)).toEqual(['[image] The room', '[image]', '[image]']);
  });

  it('LINE delivers a message a second time: the bot still keeps quiet after a colleague', async () => {
    const w = world({ inboxConversation: [chat('c1', { contactId: 'U1' })] });
    await w.inbox.send(mgr, 'c1', 'Hello');
    const again = { timestamp: Date.now(), source: { type: 'user', userId: 'U1' }, message: { id: '77', type: 'text', text: 'ok' } };
    expect([await w.intake.lineMessage(again), await w.intake.lineMessage(again)]).toEqual([{ answeredByUs: true }, { answeredByUs: true }]);
  });

  it('an old WhatsApp chat that is still to be followed up starts out open', async () => {
    const wa = (id: string, customerLeadId: string) => ({ id, wamid: id, phoneNumberId: NUMBER, waId: `66${id.slice(1)}`, direction: 'in', text: 'x', sentAt: ago(240), customerLeadId });
    const w = world({ customerLead: [{ id: 'k1', name: 'Kay', nextFollowUpAt: ago(-24) }, { id: 'k2', name: 'Lee' }], waMessage: [wa('m1', 'k1'), wa('m2', 'k2')] });
    const { items } = await w.inbox.list(mgr, {});
    expect(items.map((i: any) => [i.name, i.status]).sort()).toEqual([['Kay', 'open'], ['Lee', 'resolved']]);
    expect(w.db.rows.auditLog).toEqual([]);
  });

  it('the 24 hours run from their last message, even when our answer is the first this page hears of them', async () => {
    process.env.META_WA_REPLIES_ENABLED = 'true';
    const w = world({ waMessage: [{ id: 'm1', wamid: 'w1', phoneNumberId: NUMBER, waId: WA, direction: 'in', text: 'x', sentAt: ago(2) }] });
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ messages: [{ id: 'out1' }] })));
    await w.wa.reply('u-noemp', WA, 'Hello');
    expect((await w.inbox.open(mgr, w.db.rows.inboxConversation[0].id)).reply).toMatchObject({ can: true, why: null });
  });
});

describe('sending', () => {
  it('WhatsApp took it and we could not keep it: nobody is told to send it again', async () => {
    process.env.META_WA_REPLIES_ENABLED = 'true';
    const w = world({
      waMessage: [{ id: 'm1', wamid: 'w1', phoneNumberId: NUMBER, waId: WA, direction: 'in', text: 'x', sentAt: ago(2) }],
      inboxConversation: [chat('c1', { channel: 'whatsapp', accountId: NUMBER, contactId: WA })],
    });
    const posts = jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ id: 'media1', messages: [{ id: 'out1' }] })));
    const create = w.db.waMessage.create;
    w.db.waMessage.create = async () => { throw new Error('database away'); };
    await expect(w.inbox.send(mgr, 'c1', 'Hello')).resolves.toEqual({ ok: true });
    await expect(w.inbox.sendFile(mgr, 'c1', { buffer: Buffer.from('x'), originalname: 'a.pdf', mimetype: 'application/pdf' }, '')).resolves.toEqual({ ok: true });
    expect(posts).toHaveBeenCalledTimes(3);
    // away for a moment only: kept at the second try
    let tries = 0;
    w.db.waMessage.create = async (q: unknown) => { if (!tries++) throw new Error('for a moment'); return create(q); };
    await w.inbox.send(mgr, 'c1', 'And this');
    expect(w.db.rows.waMessage.map((m) => m.text)).toEqual(['x', 'And this']);
  });

  it('a page a stranger sends is a plain download on the task too', async () => {
    const w = world({
      waMessage: [{ id: 'm1', wamid: 'w1', phoneNumberId: NUMBER, waId: WA, direction: 'in', type: 'document', text: '[document]', sentAt: ago(1), raw: { document: { id: '999', filename: 'quote.html' } } }],
      inboxConversation: [chat('c1', { channel: 'whatsapp', accountId: NUMBER, contactId: WA })],
    });
    w.conn.read = async () => ({ ok: true, body: { url: 'https://lookaside.fbsbx.com/x', mime_type: 'text/html' } });
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response('<script>1</script>'));
    await w.inbox.makeTask(mgr, 'c1', { title: 'Look', messageIds: ['m1'] } as any);
    expect(w.db.rows.attachment).toMatchObject([{ name: 'quote.html', contentType: 'application/octet-stream' }]);
  });

  it('a reminder is refused at an hour when nothing rings', async () => {
    const w = world({ inboxConversation: [chat('c1')] });
    for (const time of ['22:30', '21:56', '06:59']) await expect(w.inbox.remind(ont, 'c1', { date: bkkDay(1), time })).rejects.toMatchObject({ status: 400, message: 'Reminders ring between 07:00 and 21:55. Choose a time in those hours' });
    await w.inbox.remind(ont, 'c1', { date: bkkDay(1), time: '21:55' });
    expect(await w.tasks.ringTasksAtTheirTime(new Date(`${bkkDay(1)}T21:55:00+07:00`))).toBe(1);
  });

  it('the second of a customer’s two sellers can be given the chat, and is told', async () => {
    const w = world({ customerLead: [{ id: 'k1', name: 'Kay', ownerIds: ['e-sal', 'e-ont'] }], inboxConversation: [chat('c1', { customerLeadId: 'k1' })] });
    expect((await w.inbox.change(mgr, 'c1', { assigneeId: 'e-ont' })).chat.assignee).toMatchObject({ id: 'e-ont', name: 'Ont Online' });
    expect(w.sent.notices.map((n) => n.users)).toEqual([['u-ont']]);
    expect((await w.inbox.change(mgr, 'c1', { assigneeId: 'e-sal' })).chat.assignee).toMatchObject({ id: 'e-sal' });
    expect(w.db.rows.inboxConversation[0].assigneeId).toBeNull();
    expect(w.db.rows.customerLead[0].ownerIds).toEqual(['e-sal', 'e-ont']);
  });
});

describe('boards', () => {
  it('Online Sale finds online leads, its own customers and whoever has a chat; a manager finds everybody', async () => {
    const walkIn = { leadType: 'walk_in', ownerIds: ['e-sal'] };
    const w = world({
      customerLead: [{ id: 'k1', name: 'Kay Field', ...walkIn }, { id: 'k2', name: 'Kay Online' }, { id: 'k3', name: 'Kay Mine', ...walkIn, ownerIds: ['e-ont'] }, { id: 'k4', name: 'Kay Writes', ...walkIn }],
      inboxConversation: [chat('c4', { customerLeadId: 'k4' })],
    });
    const names = async (u: any) => (await w.board.people(u, 'kay')).map((p) => p.name).sort();
    expect(await names(mgr)).toEqual(['Kay Field', 'Kay Mine', 'Kay Online', 'Kay Writes']);
    expect(await names(ont)).toEqual(['Kay Mine', 'Kay Online', 'Kay Writes']);
    const [p] = await w.board.pipelines(ont);
    await expect(w.board.add(ont, p.id, { customerId: 'k1' })).rejects.toMatchObject({ status: 400 });
    for (const customerId of ['k2', 'k3', 'k4']) await w.board.add(ont, p.id, { customerId });
    await w.board.add(mgr, p.id, { customerId: 'k1' });
    expect(w.db.rows.inboxCard).toHaveLength(4);
  });

  it('a stage left with only deleted people can be removed', async () => {
    const w = world({ inboxConversation: [chat('c1')] });
    const [p] = await w.board.pipelines(mgr);
    await w.board.add(mgr, p.id, { chatId: 'c1', stageId: 'price' });
    const without = { name: p.name, stages: p.stages.filter((s) => s.id !== 'price') };
    await expect(w.board.save(mgr, p.id, without)).rejects.toMatchObject({ status: 400 });
    await w.inbox.remove(mgr, 'c1');
    expect((await w.board.save(mgr, p.id, without)).stages).toHaveLength(3);
    expect(w.db.rows.inboxCard).toHaveLength(0);
  });

  it('a chat on a board whose person is known by now is that customer, and cannot be added again', async () => {
    const w = world({ customerLead: [{ id: 'k1', name: 'Kay', phone: '+66', ownerIds: ['e-sal'], nextFollowUpAt: ago(-120) }], inboxConversation: [chat('c1')] });
    const [p] = await w.board.pipelines(mgr);
    await w.board.add(mgr, p.id, { chatId: 'c1' });
    w.db.rows.inboxConversation[0].customerLeadId = 'k1';
    expect((await w.board.cards(mgr, p.id)).cards).toMatchObject([{ name: 'Kay', phone: '+66', seller: 'Sak Sales', customerId: 'k1', chatId: 'c1', followUpOn: bkkDay(5) }]);
    await expect(w.board.add(mgr, p.id, { customerId: 'k1' })).rejects.toMatchObject({ status: 409 });
  });

  it('an old copy of a template does not remove the stage a colleague added since', async () => {
    const w = world();
    const [old] = await w.board.pipelines(mgr);
    const was = old.stages.map((s) => s.id);
    await w.board.save(ont, old.id, { name: old.name, stages: [...old.stages, { name: 'Visited' }], was });
    await expect(w.board.save(mgr, old.id, { name: 'Sales 2', stages: old.stages, was })).rejects.toMatchObject({ status: 409 });
    expect((await w.board.pipelines(mgr))[0].stages.map((s) => s.name)).toContain('Visited');
  });
});
