import { MetaWhatsAppService } from '../../src/integrations/meta/meta-whatsapp.service';
import { canReply, nextStatus, parseWaWebhook, textOf } from '../../src/integrations/meta/meta-whatsapp.rules';

/**
 * WhatsApp inbox (2026-11-26, Meta Ads Management Center phase 2). Messages to an ENABLED number
 * join their customer or become an unassigned Online Lead; replies are off until the owner turns
 * them on, and only inside WhatsApp's 24-hour window.
 */
const hook = (msgs: Record<string, unknown>[], phoneNumberId = '555', statuses: Record<string, unknown>[] = []) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: phoneNumberId }, contacts: [{ wa_id: '66811111111', profile: { name: 'Ann' } }], messages: msgs, statuses } }] }],
});
const now = Math.floor(Date.now() / 1000);
const text = (id: string, from = '66811111111', ts = now) => ({ id, from, timestamp: String(ts), type: 'text', text: { body: 'Is unit A320 free?' } });

describe('the rules', () => {
  it('reads messages and statuses, and every type says something', () => {
    const p = parseWaWebhook(hook([text('w1'), { id: 'w2', from: '66811111111', timestamp: String(now), type: 'image', image: { caption: 'this one' } }], '555', [{ id: 'o1', status: 'read', timestamp: String(now) }]));
    expect(p.messages.map((m) => [m.wamid, m.text, m.profileName])).toEqual([['w1', 'Is unit A320 free?', 'Ann'], ['w2', '[image] this one', 'Ann']]);
    expect(p.statuses).toEqual([{ wamid: 'o1', status: 'read', at: expect.any(Date) }]);
    expect(parseWaWebhook({ object: 'page', entry: [] }).messages).toEqual([]);
    expect(textOf({ type: 'sticker' })).toBe('[sticker]');
  });

  it('24 hours, and a status never goes backwards', () => {
    expect(canReply(new Date(Date.now() - 23 * 3_600_000))).toBe(true);
    expect(canReply(new Date(Date.now() - 25 * 3_600_000))).toBe(false);
    expect(canReply(null)).toBe(false);
    expect(nextStatus('read', 'delivered')).toBe('read');
    expect(nextStatus('sent', 'delivered')).toBe('delivered');
  });
});

function setup(numbers = [{ metaId: '555' }]) {
  const customers: any[] = [{ id: 'c1', name: 'Bo', phone: '0822222222', mobile: null, externalRecordId: null, ownerIds: ['e1'] }];
  const messages: any[] = [];
  const records: any[] = [];
  const prisma: any = {
    metaAsset: { findMany: async () => numbers },
    waMessage: {
      findUnique: async ({ where }: any) => messages.find((m) => m.wamid === where.wamid) ?? null,
      findFirst: async ({ where }: any) => [...messages].filter((m) => m.waId === where.waId && (!where.direction || m.direction === where.direction) && (!where.customerLeadId || m.customerLeadId)).sort((a, b) => b.sentAt - a.sentAt)[0] ?? null,
      findMany: async () => [...messages].sort((a, b) => b.sentAt - a.sentAt),
      create: async ({ data }: any) => { if (messages.some((m) => m.wamid === data.wamid)) throw new Error('unique'); messages.push({ id: `m${messages.length}`, ...data }); return data; },
      update: async ({ where, data }: any) => Object.assign(messages.find((m) => m.wamid === where.wamid), data),
    },
    customerLead: {
      findFirst: async ({ where }: any) => customers.find((c) => c.externalRecordId === where.externalRecordId) ?? null,
      findMany: async ({ where }: any = {}) => (where?.id?.in ? customers.filter((c) => where.id.in.includes(c.id)) : customers),
      create: async ({ data }: any) => { const c = { id: `n${customers.length}`, ...data }; customers.push(c); return { id: c.id }; },
    },
    customerRecord: { create: async ({ data }: any) => { records.push(data); return data; } },
  };
  const conn: any = { systemToken: async () => 'SYS', version: 'v21.0' };
  const svc = new MetaWhatsAppService(prisma, { log: jest.fn() } as any, conn);
  return { svc, customers, messages, records };
}

describe('taking messages in', () => {
  afterEach(() => { delete process.env.META_WA_REPLIES_ENABLED; });

  it('a new sender becomes one unassigned Online Lead, however many messages they send', async () => {
    const { svc, customers, messages } = setup();
    await svc.fromWebhook(hook([text('w1')]));
    await svc.fromWebhook(hook([text('w2'), text('w1')])); // w1 again: Meta retried
    const lead = customers.find((c) => c.dataSource === 'meta_whatsapp');
    expect(lead).toMatchObject({ name: 'Ann', phone: '+66811111111', onlineChannel: 'whatsapp', ownerIds: [], externalRecordId: 'meta:wa:66811111111' });
    expect(customers.filter((c) => c.dataSource === 'meta_whatsapp')).toHaveLength(1);
    expect(messages.map((m) => [m.wamid, m.customerLeadId])).toEqual([['w1', lead.id], ['w2', lead.id]]);
  });

  it('a known phone joins its customer and nothing is created', async () => {
    const { svc, customers, messages } = setup();
    await svc.fromWebhook(hook([text('w9', '66822222222')]));
    expect(customers).toHaveLength(1);
    expect(messages[0].customerLeadId).toBe('c1');
  });

  it('a number that is not enabled is ignored entirely', async () => {
    const { svc, customers, messages } = setup([]);
    await svc.fromWebhook(hook([text('w1')]));
    expect(messages).toHaveLength(0);
    expect(customers).toHaveLength(1);
  });

  it('replies are refused until switched on, and outside 24 hours', async () => {
    const { svc, messages } = setup();
    (global as any).fetch = jest.fn();
    await svc.fromWebhook(hook([text('w1', '66811111111', now - 30 * 3600)]));
    await expect(svc.reply('u1', '66811111111', 'Yes')).rejects.toThrow(/switched off/);
    process.env.META_WA_REPLIES_ENABLED = 'true';
    await expect(svc.reply('u1', '66811111111', 'Yes')).rejects.toThrow(/24 hours/);
    expect((global as any).fetch).not.toHaveBeenCalled();
    expect(messages).toHaveLength(1);
  });

  it('a reply inside the window is sent from the business number and kept', async () => {
    const { svc, messages } = setup();
    process.env.META_WA_REPLIES_ENABLED = 'true';
    const calls: any[] = [];
    (global as any).fetch = jest.fn(async (url: string, init: any) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'out1' }] }) }; });
    await svc.fromWebhook(hook([text('w1')]));
    await svc.reply('u1', '66811111111', ' Yes, it is free ');
    expect(calls[0].url).toMatch(/\/555\/messages/);
    expect(JSON.parse(calls[0].init.body)).toMatchObject({ messaging_product: 'whatsapp', to: '66811111111', text: { body: 'Yes, it is free' } });
    expect(calls[0].url).not.toContain('SYS');
    expect(messages.find((m) => m.wamid === 'out1')).toMatchObject({ direction: 'out', status: 'sent', sentById: 'u1' });
    await svc.fromWebhook(hook([], '555', [{ id: 'out1', status: 'read', timestamp: String(now) }]));
    expect(messages.find((m) => m.wamid === 'out1').status).toBe('read');
  });
});
