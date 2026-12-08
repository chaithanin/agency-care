import { customerFromDm, parseDirectMessages } from '../../src/integrations/meta/meta-messaging.rules';
import { templatesFrom, templateBody, templateText } from '../../src/integrations/meta/meta-whatsapp.rules';
import { INSTA, NUMBER, PAGE, ago, as, world } from './world';

/** Unified Inbox (owner, 2026-12-08): Facebook and Instagram messages, and the files people send. */
/* eslint-disable @typescript-eslint/no-explicit-any */
const msg = (mid: string, x: Record<string, unknown> = {}, from = '42', to = PAGE) => ({ sender: { id: from }, recipient: { id: to }, timestamp: Date.now(), message: { mid, text: 'Is it near the beach?', ...x } });
const hook = (messaging: unknown[], object = 'page', id = PAGE) => ({ object, entry: [{ id, time: 1, messaging }] });

afterEach(() => jest.restoreAllMocks());

describe('reading the webhook', () => {
  it('messages in and out, files by kind; reads, reactions and deleted messages are left out', () => {
    const out = parseDirectMessages(hook([
      msg('1'), msg('2', { text: undefined, attachments: [{ type: 'image', payload: { url: 'https://x.fbcdn.net/1' } }] }), { ...msg('3', { is_echo: true }, PAGE, '42') },
      msg('4', { is_deleted: true }), { sender: { id: '42' }, recipient: { id: PAGE }, timestamp: 1, read: { watermark: 1 } }, { ...msg('5'), sender: { id: 'x/../y' } }, { ...msg('6'), timestamp: 'soon' },
    ]));
    expect(out.map((m) => [m.mid, m.channel, m.direction, m.contactId, m.type, m.text])).toEqual([
      ['1', 'facebook', 'in', '42', 'text', 'Is it near the beach?'], ['2', 'facebook', 'in', '42', 'image', '[image]'], ['3', 'facebook', 'out', '42', 'text', 'Is it near the beach?'],
    ]);
    expect(parseDirectMessages(hook([msg('1', {}, '42', INSTA)], 'instagram', INSTA))[0].channel).toBe('instagram');
    for (const other of [null, {}, { object: 'page' }, { object: 'user', entry: [] }, { object: 'page', entry: [{ id: PAGE, changes: [{ field: 'leadgen' }] }] }]) expect(parseDirectMessages(other)).toEqual([]);
  });

  it('a new person is an unassigned Online Lead with the 1-hour target', () => {
    expect(customerFromDm({ channel: 'instagram', contactId: '123456', sentAt: new Date() }, null, new Date())).toMatchObject({
      name: 'Instagram contact 3456', leadType: 'online', onlineChannel: 'instagram', ownerIds: [], externalRecordId: 'meta:instagram:123456', responseDueAt: expect.any(Date),
    });
  });
});

describe('taking messages in', () => {
  it('one customer and one chat for each person, however many messages and retries', async () => {
    const w = world();
    w.conn.profile = { first_name: 'Ann', last_name: 'Example' };
    await w.dm.fromWebhook(hook([msg('1')]));
    await w.dm.fromWebhook(hook([msg('1')]));
    await w.dm.fromWebhook(hook([msg('2', { text: 'And the price?' })]));
    expect(w.db.rows.customerLead).toMatchObject([{ name: 'Ann Example', onlineChannel: 'facebook', ownerIds: [] }]);
    expect(w.db.rows.inboxConversation).toMatchObject([{ channel: 'facebook', accountId: PAGE, contactId: '42', name: 'Ann Example', contactType: 'customer', lastText: 'And the price?' }]);
    expect(w.db.rows.inboxMessage).toHaveLength(2);
    expect(w.sent.notices).toEqual([]);
  });

  it('only the Pages switched on in Settings', async () => {
    const w = world();
    expect(await w.dm.fromWebhook(hook([msg('1', {}, '42', '999')], 'page', '999'))).toEqual({ messages: 0 });
    w.db.rows.metaAsset.find((a) => a.metaId === PAGE)!.enabled = false;
    expect(await w.dm.fromWebhook(hook([msg('2')]))).toEqual({ messages: 0 });
    expect(w.db.rows.customerLead).toHaveLength(0);
  });

  it('an answer typed in Meta’s own inbox is an answer, and does not make a customer by itself', async () => {
    const w = world();
    await w.dm.fromWebhook(hook([msg('0', { is_echo: true }, PAGE, '77')]));
    expect(w.db.rows.customerLead).toHaveLength(0);
    await w.dm.fromWebhook(hook([msg('1')]));
    expect(w.db.rows.customerLead[0].firstContactedAt).toBeNull();
    await w.dm.fromWebhook(hook([msg('2', { is_echo: true, text: 'Yes, 200 metres' }, PAGE, '42')]));
    expect(w.db.rows.customerLead[0].firstContactedAt).toBeInstanceOf(Date);
    expect(w.db.rows.inboxConversation.find((c) => c.contactId === '42')).toMatchObject({ lastDirection: 'out', lastText: 'Yes, 200 metres' });
  });
});

describe('files people send', () => {
  const body = (bytes: number, type = 'image/jpeg') => new Response(Buffer.alloc(bytes, 1), { headers: { 'content-type': type } });
  const tick = () => new Promise((r) => setTimeout(r, 20));

  it('are copied when they arrive, and read from our own storage after that', async () => {
    const w = world();
    w.files.onModuleInit();
    const fetch = jest.spyOn(global, 'fetch').mockImplementation(async () => body(10));
    await w.dm.fromWebhook(hook([msg('1', { text: undefined, attachments: [{ type: 'image', payload: { url: 'https://scontent.fbcdn.net/a.jpg' } }] })]));
    await tick();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1]).toMatchObject({ redirect: 'error' });
    const m = w.db.rows.inboxMessage[0];
    expect(await w.inbox.file(as('u-mgr'), m.conversationId, m.id)).toMatchObject({ mime: 'image/jpeg', name: expect.stringMatching(/^image-.*\.jpg$/) });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('a link to anywhere else is never fetched, and what could run as a page is only a download', async () => {
    const w = world();
    const fetch = jest.spyOn(global, 'fetch').mockImplementation(async () => body(10, 'text/html'));
    const file = (id: string, url: string) => ({ id, channel: 'facebook', accountId: PAGE, type: 'file', sentAt: new Date(), raw: { attachments: [{ payload: { url } }] } });
    expect(await w.files.of(file('a', 'https://169.254.169.254/latest/meta-data'))).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    const kept = await w.files.of(file('b', 'https://scontent.fbcdn.net/page.html'));
    expect((await w.files.read(kept!)).mime).toBe('application/octet-stream');
  });

  it('LINE: with our token, by a numeric id only', async () => {
    const w = world();
    const fetch = jest.spyOn(global, 'fetch').mockImplementation(async () => body(10));
    const m = (id: string, raw: unknown) => ({ id, channel: 'line', accountId: 'line', type: 'image', sentAt: ago(1), raw });
    expect(await w.files.of(m('x', { id: '../../v2/bot/info' }))).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    await w.files.of(m('y', { id: '123' }));
    expect(fetch.mock.calls[0][0]).toBe('https://api-data.line.me/v2/bot/message/123/content');
  });
});

describe('WhatsApp templates', () => {
  const t = (text: string, x: object = {}) => ({ name: 'n', language: 'th', status: 'APPROVED', category: 'MARKETING', components: [{ type: 'BODY', text }, { type: 'FOOTER', text: 'GTG' }], ...x });
  it('a blank used twice is asked for once; named blanks are sent by name', () => {
    const [a, b] = templatesFrom([t('Hi {{1}}, yes {{1}} and {{2}}'), t('Hi {{first_name}}', { parameter_format: 'NAMED' })]);
    expect(a.fields).toEqual(['1', '2']);
    expect(templateText(a, ['Ann', 'Bo'])).toBe('Hi Ann, yes Ann and Bo');
    expect(b.named).toBe(true);
    expect(templateBody(b, ['Ann']).components![0].parameters).toEqual([{ type: 'text', parameter_name: 'first_name', text: 'Ann' }]);
    // what somebody types is never read as a blank
    expect(templateText(a, ['{{2}}', 'Bo'])).toBe('Hi {{2}}, yes {{2}} and Bo');
  });
  it('a status never reaches a chat that is not ours', async () => {
    const w = world();
    await expect(w.wa.fromWebhook({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: NUMBER }, statuses: [{ id: 'unknown', status: 'read', timestamp: '1' }] } }] }] })).resolves.toMatchObject({ messages: 0 });
  });
});
