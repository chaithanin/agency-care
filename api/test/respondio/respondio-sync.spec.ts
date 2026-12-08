import { RespondIoRefusedError } from '../../src/respondio/respondio.client';
import { RespondIoSyncService } from '../../src/respondio/respondio-sync.service';
import { fakeDb } from './fake-db';

/**
 * The sync itself (2026-12-08). It runs on the production database from its first day, so: stopped
 * anywhere, started twice or on two servers, it must end with every message once and every person once.
 */
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const idAt = (ms: number, k = 0) => Math.floor(ms / 1000) * 1_000_000 + k;
const msg = (ms: number, k = 0, traffic = 'incoming') => ({ messageId: idAt(ms, k), traffic, message: { type: 'text', text: `m${k}` } });
const person = (id: number, o: Record<string, unknown> = {}) => ({ id, firstName: `P${id}`, phone: `+6681000${1000 + id}`, lifecycle: 'New Lead', status: 'open', tags: [], ...o });

/** respond.io as the client sees it: newest first, two messages to a page. */
function respondIo(contacts: any[], history: Record<number, any[]>) {
  const s = { contacts, history, calls: 0, failAfter: Infinity, refused: new Set<number>() };
  const client = {
    configured: () => true,
    listChannels: async () => [], listUsers: async () => [], listCustomFields: async () => [], listContactChannels: async () => [],
    async *contactPages() { yield s.contacts; },
    messagePage: async (who: string, cursor: string | null) => {
      const id = Number(who.split(':')[1]);
      if (s.refused.has(id)) throw new RespondIoRefusedError(404, 'gone');
      if (++s.calls > s.failAfter) throw new Error('respond.io 503');
      const all = [...(s.history[id] ?? [])].sort((a, b) => b.messageId - a.messageId);
      const from = cursor ? all.findIndex((m) => String(m.messageId) === cursor) : 0;
      return { items: all.slice(from, from + 2), next: all[from + 2] ? String(all[from + 2].messageId) : null };
    },
  };
  return { s, client: client as never };
}

describe('the respond.io sync', () => {
  const env = { ...process.env };
  beforeEach(() => { process.env.RESPONDIO_CREATE_LEADS = 'true'; delete process.env.RESPONDIO_HIDDEN; delete process.env.RESPONDIO_SYNC_DISABLED; });
  afterAll(() => { process.env = env; });
  const ago = (ms: number) => Date.now() - ms;

  it('a read cut short goes on from its place; no message is missed or kept twice', async () => {
    const db = fakeDb();
    const { s, client } = respondIo([person(1)], { 1: Array.from({ length: 9 }, (_, i) => msg(ago(5 * DAY) + i * MIN, i)) });
    const sync = new RespondIoSyncService(db.prisma, client);
    s.failAfter = 2;
    expect(await sync.run('cron', MIN)).toMatchObject({ ok: false, error: expect.stringContaining('503'), detail: { messages: 0, unread: 1, created: 0 } });
    expect(db.messages.size).toBe(4);
    // two new ones arrive before the next run
    s.history[1].push(msg(ago(MIN), 50), msg(ago(MIN), 51));
    s.failAfter = Infinity;
    await sync.run('cron', MIN);
    await sync.run('cron', MIN);
    expect([...db.messages.keys()].sort()).toEqual(s.history[1].map((m) => String(m.messageId)).sort());
    s.calls = 0;
    expect((await sync.run('cron', MIN))!.detail).toMatchObject({ messages: 0, changed: 0, created: 0, joined: 0 });
    expect(s.calls).toBe(1); // nothing new: one look at the newest page
  });

  it('no customer before its messages are read: not when the read stopped, not when it was refused', async () => {
    const db = fakeDb();
    const { s, client } = respondIo([person(1), person(2)], { 1: [msg(ago(DAY))], 2: [msg(ago(DAY))] });
    const sync = new RespondIoSyncService(db.prisma, client);
    s.refused.add(2); s.failAfter = 0;
    await sync.run('cron', MIN);
    expect(db.leads).toEqual([]);
    s.failAfter = Infinity;
    const r = await sync.run('cron', MIN);
    expect(r).toMatchObject({ ok: true, detail: { created: 1, failed: 1 } });
    expect(db.leads.map((l) => l.externalRecordId)).toEqual(['respondio:contact:1']);
    s.refused.clear();
    await sync.run('cron', MIN);
    expect(db.leads.map((l) => l.externalRecordId)).toEqual(['respondio:contact:1', 'respondio:contact:2']);
  });

  it('an existing customer is joined, and one person is one customer', async () => {
    const db = fakeDb([{ id: 'zoho1', phone: '081-000-1001', dataSource: 'zoho_import' }]);
    const { client } = respondIo([person(1), person(2), person(3, { phone: '0810001002' })], {});
    const r = await new RespondIoSyncService(db.prisma, client).run('cron', MIN);
    expect(r!.detail).toMatchObject({ joined: 2, created: 1 });
    expect(db.leads).toHaveLength(2);
    expect(db.links.get(1)).toMatchObject({ customerLeadId: 'zoho1', matchedBy: 'phone' });
    expect(db.links.get(2)!.customerLeadId).toBe(db.links.get(3)!.customerLeadId);
  });

  it('two servers at the same moment make nobody twice', async () => {
    const db = fakeDb();
    const { client } = respondIo([person(1), person(2), person(3)], {});
    const [a, b] = [new RespondIoSyncService(db.prisma, client), new RespondIoSyncService(db.prisma, client)];
    await a.run('cron', MIN);
    // both find the same new people and decide before either has written
    for (const id of [1, 2, 3]) db.links.delete(id);
    db.leads.length = 0;
    const [x, y] = await Promise.all([a.settle([1, 2, 3]), b.settle([1, 2, 3])]);
    expect(x.created + y.created).toBe(3);
    expect(db.leads.map((l) => l.externalRecordId).sort()).toEqual(['respondio:contact:1', 'respondio:contact:2', 'respondio:contact:3']);
  });

  it('a run that is still at work anywhere is left to it; one that died stops counting', async () => {
    const db = fakeDb();
    const { client } = respondIo([person(1)], {});
    const sync = new RespondIoSyncService(db.prisma, client);
    db.runs.push({ id: 'other', startedAt: new Date(ago(MIN)), finishedAt: null });
    expect(await sync.run('cron', MIN)).toBeNull();
    db.runs[0].startedAt = new Date(ago(13 * MIN));
    expect(await sync.run('cron', MIN)).toMatchObject({ ok: true });
  });

  it('nobody is rung about history; a conversation that begins after the first run has its hour', async () => {
    const db = fakeDb();
    const { s, client } = respondIo([person(1)], { 1: [msg(ago(10 * MIN))] });
    const sync = new RespondIoSyncService(db.prisma, client);
    await sync.run('cron', MIN);
    expect(db.leads[0]).toMatchObject({ responseDueAt: null });
    s.contacts.push(person(2));
    s.history[2] = [msg(Date.now() + 1000)]; // a whole second: an id holds no smaller part
    await sync.run('cron', MIN);
    expect(db.leads[1].responseDueAt).toBeInstanceOf(Date);
  });

  it('a run from before leads were made does not count as the start', async () => {
    const db = fakeDb();
    db.runs.push({ id: 'old', startedAt: new Date(ago(60 * DAY)), finishedAt: new Date(ago(60 * DAY)), detail: null });
    process.env.RESPONDIO_CREATE_LEADS = '';
    const { client } = respondIo([person(1)], { 1: [msg(ago(10 * MIN))] });
    const sync = new RespondIoSyncService(db.prisma, client);
    expect((await sync.run('cron', MIN))!.detail).toMatchObject({ creates: false, created: 0, messages: 1 });
    expect(db.leads).toEqual([]);
    process.env.RESPONDIO_CREATE_LEADS = 'true';
    await sync.run('cron', MIN);
    expect(db.leads[0].responseDueAt).toBeNull();
  });

  it('only the customer stages become leads; a stage nobody knows is named', async () => {
    const db = fakeDb();
    const { client } = respondIo(['New Lead', 'Following Up', 'Rent', 'Agent', 'Hot Lead', 'Hot Lead', null].map((lifecycle, i) => person(i + 1, { lifecycle })), { 3: [msg(ago(DAY))] });
    const r = await new RespondIoSyncService(db.prisma, client).run('cron', MIN);
    expect(db.leads.map((l) => l.externalRecordId).sort()).toEqual(['respondio:contact:1', 'respondio:contact:2']);
    expect(r!.detail.unknownStages).toEqual([{ name: 'Hot Lead', contacts: 2 }]);
    expect(db.messages.size).toBe(1); // Rent's message is kept all the same
  });

  it('mail in New Lead stays messages until somebody moves it on; a customer who has the address is joined', async () => {
    const db = fakeDb([{ id: 'z', email: 'ann@x.com' }]);
    const mail = (id: number, email: string) => person(id, { phone: null, email });
    for (const id of [1, 2, 3]) db.channelOf.set(id, 'outlook');
    const { s, client } = respondIo([mail(1, 'news@shop.com'), mail(2, 'ann@x.com'), mail(3, 'bob@x.com'), mail(4, 'cho@x.com')], Object.fromEntries([1, 2, 3, 4].map((id) => [id, [msg(ago(DAY), id)]])));
    const sync = new RespondIoSyncService(db.prisma, client);
    expect((await sync.run('cron', MIN))!.detail).toMatchObject({ joined: 1, created: 1, messages: 4 });
    expect(db.links.get(2)).toMatchObject({ customerLeadId: 'z', matchedBy: 'email' });
    expect(db.leads.slice(1).map((l) => l.externalRecordId)).toEqual(['respondio:contact:4']); // wrote on LINE
    s.contacts = s.contacts.map((c) => (c.id === 3 ? { ...c, lifecycle: 'Qualified' } : c));
    expect((await sync.run('cron', MIN))!.detail).toMatchObject({ joined: 0, created: 1 });
    expect(db.links.has(1)).toBe(false);
  });

  it('the seller respond.io assigned comes with a customer it makes, never with one that exists', async () => {
    const existing = { id: 'z', phone: '0810001001', ownerIds: [] };
    const db = fakeDb([existing]);
    db.sellerOf.set(1, 'eK').set(2, 'eK');
    const { client } = respondIo([person(1), person(2), person(3)], {});
    await new RespondIoSyncService(db.prisma, client).run('cron', MIN);
    expect(existing.ownerIds).toEqual([]);
    expect(Object.fromEntries(db.leads.slice(1).map((l) => [l.externalRecordId, l.ownerIds]))).toEqual({ 'respondio:contact:2': ['eK'], 'respondio:contact:3': [] });
  });

  it('somebody taken apart by hand stays apart', async () => {
    const db = fakeDb([{ id: 'z', phone: '0810001001' }]);
    db.links.set(1, { respondIoContactId: 1, customerLeadId: null, matchedBy: 'unlinked' });
    const { client } = respondIo([person(1)], {});
    await new RespondIoSyncService(db.prisma, client).run('cron', MIN);
    expect(db.links.get(1)).toMatchObject({ customerLeadId: null });
    expect(db.leads).toHaveLength(1);
  });

  it('the same event twice changes nothing more, and an event alone makes no customer', async () => {
    const db = fakeDb();
    const sync = new RespondIoSyncService(db.prisma, respondIo([], {}).client);
    const ev = { contact: person(9), message: msg(Date.now(), 1) };
    await sync.take(ev); await sync.take(ev);
    expect([db.contacts.size, db.messages.size, db.leads.length]).toEqual([1, 1, 0]);
  });

  it('hidden or switched off: the schedule reads nothing, and "Sync now" says why', async () => {
    const db = fakeDb();
    const { s, client } = respondIo([person(1)], {});
    const sync = new RespondIoSyncService(db.prisma, client);
    for (const name of ['RESPONDIO_HIDDEN', 'RESPONDIO_SYNC_DISABLED']) {
      process.env[name] = 'true';
      await sync.scheduled();
      await expect(sync.manual()).rejects.toThrow(/respond\.io sync is (hidden|switched off)/);
      delete process.env[name];
    }
    expect([db.runs.length, db.contacts.size, s.calls]).toEqual([0, 0, 0]);
  });
});
