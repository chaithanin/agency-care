import { OnlineSaleService } from '../../src/online-sale/online-sale.service';
import { OnlineQueueService } from '../../src/online-sale/online-queue.service';
import { OnlineSourcesService } from '../../src/online-sale/online-sources.service';
import { MetaInput, leadAdsFreshness, plainProblem, respondIoFreshness, whatsappFreshness, zohoFreshness } from '../../src/online-sale/source-freshness.rules';
import { OmnichannelService } from '../../src/omnichannel/omnichannel.service';
import { OmnichannelRollupService } from '../../src/omnichannel/omnichannel-rollup.service';
import { ago, anyFilter, askedOf, defaultSort, howLong, leadsLink, originButtons, withChange } from '../../../web/src/pages/online-sale/onlineLeads';
import { defaultSort as serverSort } from '../../src/online-sale/online-queue.rules';

/**
 * "Now data is not synced and does not show correctly" (2026-12-08): how fresh each source is, the
 * dashboard's leads and messages apart, the seller list, Omnichannel's names, and the page's address.
 */
const now = new Date('2026-12-08T05:00:00Z');
const before = (min: number) => new Date(now.getTime() - min * 60_000);
const manager = { id: 'u', role: 'manager', activeRole: 'manager' } as never;

describe('how fresh a source is', () => {
  const zoho = { connected: true, status: 'active', lastError: null, syncEnabled: true, disabledOnServer: false, lastSyncAt: before(10), result: { ok: true, leads: { read: 4, created: 1, linked: 2, review: 1 } } };
  const meta: MetaInput = { connected: true, status: 'active', lastError: null, disabledOnServer: false, pages: 2, checkedAt: before(5), checkedKnown: true };
  const run = { startedAt: before(5), finishedAt: before(1), ok: true, error: null, contacts: 12, messages: 340 };
  const rio = { configured: true, disabledOnServer: false, lastRun: run, lastMessageAt: before(3), messages7: 900, unread: 0, everyMinutes: 15 };
  const brought = { leads: 3, messages: 5, lastAt: before(60) };

  it('Zoho: fine, and every way it is not', () => {
    expect(zohoFreshness(zoho, brought, now)).toMatchObject({ state: 'ok', leads7: 3, messages7: 5, problem: null, note: 'Last read: 4 changed, 1 new, 2 joined to a customer, 1 to review' });
    const state = (o: object) => zohoFreshness({ ...zoho, ...o }, brought, now).state;
    expect([state({ connected: false }), state({ disabledOnServer: true }), state({ syncEnabled: false })]).toEqual(['off', 'off', 'off']);
    expect([state({ status: 'error' }), state({ result: { ok: false, error: 'x' } })]).toEqual(['error', 'error']);
    expect([state({ lastSyncAt: before(91) }), state({ lastSyncAt: null }), state({ result: { ok: true, warnings: ['page 3 skipped'] } })]).toEqual(['warning', 'warning', 'warning']);
  });
  it('Lead Ads and WhatsApp', () => {
    const events = { lastAt: before(30), failed7: 0, lastError: null };
    expect(leadAdsFreshness('facebook', meta, events, brought, now)).toMatchObject({ state: 'ok', deliveredAt: before(30) });
    expect(leadAdsFreshness('instagram', meta, { ...events, failed7: 1 }, brought, now)).toMatchObject({ state: 'error', problem: expect.stringMatching(/^1 lead of the last 7 days/) });
    expect(leadAdsFreshness('facebook', { ...meta, pages: 0 }, events, brought, now).state).toBe('off');
    expect(leadAdsFreshness('facebook', { ...meta, checkedAt: before(50) }, events, brought, now).state).toBe('warning');
    // a time that could not be read is not "the schedule has stopped", and pages that could not be counted are not "none"
    expect(leadAdsFreshness('facebook', { ...meta, pages: null, checkedAt: null, checkedKnown: false }, events, brought, now).state).toBe('ok');
    expect(whatsappFreshness({ ...meta, numbers: 1 }, before(2), 1, brought)).toMatchObject({ state: 'ok', checkedAt: null, note: '1 message from customers in 7 days' });
    expect(whatsappFreshness({ ...meta, numbers: 0 }, null, 0, brought).state).toBe('off');
  });
  it('respond.io: read every 15 minutes, never called live', () => {
    const r = respondIoFreshness({ ...rio, unread: 1200 }, brought, now);
    expect(r).toMatchObject({ state: 'ok', note: '900 messages in 7 days · last read: 12 contacts, 340 messages new or changed · the history of 1,200 contacts is still being read' });
    const state = (o: object) => respondIoFreshness({ ...rio, ...o }, brought, now);
    expect(state({ configured: false }).state).toBe('off');
    expect(state({ lastRun: null })).toMatchObject({ state: 'warning', problem: 'respond.io is connected, but it has not been read yet.' });
    expect(state({ lastRun: undefined }).problem).toBeNull(); // not looked up is not "never ran"
    expect(state({ lastRun: { ...run, ok: false, error: '401 Unauthorized' } })).toMatchObject({ state: 'error', problem: expect.stringContaining('connect it again') });
    expect(state({ lastRun: { ...run, ok: false, finishedAt: null } }).state).toBe('ok'); // still working
    expect(state({ lastRun: { ...run, startedAt: before(46) } }).state).toBe('warning');
    expect(JSON.stringify([r, state({ lastRun: null })])).not.toMatch(/\blive\b|real.?time/i);
  });
  it('says what is wrong in plain words, and never shows a long answer whole', () => {
    expect(plainProblem('Zoho', 'invalid_grant')).toContain('connect it again in Settings');
    expect(plainProblem('Zoho', 'HTTP 429')).toContain('asked too often');
    expect(plainProblem('Zoho', 'fetch failed')).toContain('could not be reached');
    expect(plainProblem('Zoho', null)).toBe('The last read of Zoho failed.');
    expect(plainProblem('Zoho', 'x'.repeat(5000)).length).toBeLessThan(220);
  });

  it('a number that could not be read is not a zero, and respond.io has no line while hidden', async () => {
    const sql: string[] = [];
    const prisma: any = {
      $queryRawUnsafe: async (q: string) => {
        sql.push(q);
        if (q.includes('integration_connections')) return [{ provider: 'zoho', connected: true, status: 'active', last_error: null, sync_enabled: true, last_sync_at: new Date(), last_sync_result: { ok: true } }];
        if (q.includes('GROUP BY q."data_source"')) throw new Error('down');
        return [];
      },
      employee: { findMany: async () => [] }, metaAsset: { findMany: async () => [] }, waMessage: { findFirst: async () => null, count: async () => 0 },
      respondIoSyncRun: { findFirst: async () => null }, respondIoMessage: { findFirst: async () => null, count: async () => 0 }, respondIoContact: { count: async () => 0 },
    };
    const service = new OnlineSourcesService(prisma, { viewer: async () => ({ employeeId: null }) } as never);
    const r = await service.sources(manager);
    expect(r.sources.map((s) => s.key)).toEqual(['zoho', 'fb_lead_ads', 'ig_lead_ads', 'whatsapp', 'respondio']);
    expect(r.sources[0]).toMatchObject({ leads7: null, messages7: null });
    expect(r).toMatchObject({ incomplete: true, missing: ['what each source brought'] });
    // whether there is a token is asked, the token itself is not
    expect(sql.filter((q) => q.includes('refresh_cipher')).every((q) => q.includes('("refresh_cipher" IS NOT NULL) AS connected'))).toBe(true);
    process.env.RESPONDIO_HIDDEN = 'true';
    try { expect((await service.sources(manager)).sources.map((s) => s.key)).not.toContain('respondio'); } finally { delete process.env.RESPONDIO_HIDDEN; }
  });
});

describe('the dashboard', () => {
  const lead = (id: string, o = {}) => ({ id, createdAt: new Date('2026-12-07T20:00:00Z'), originalCreatedAt: null, dataSource: 'respondio', onlineChannel: 'line_official', responseDueAt: null, firstContactedAt: null, ownerIds: [], ownerName: null, status: 'active', ...o });
  const db = (fail = false) => ({
    customerLead: { findMany: async () => [lead('a', { ownerIds: ['e1'] }), lead('b', { ownerName: 'Old Seller' }), lead('c')] },
    employee: { findMany: async () => [] }, appointment: { findMany: async () => [{ leadId: 'a' }] }, booking: { findMany: async () => [] },
    $queryRawUnsafe: async (q: string) => {
      if (q.includes('json_build_object(')) { if (fail) throw new Error('down'); return [{ counts: { lead_unassigned: 40, message_unassigned: 70 } }]; }
      if (q.startsWith('SELECT l."id"')) return [{ id: 'c' }];
      return [{ leads: 2, messages: 268 }];
    },
  });
  const summary = (prisma: object) => {
    const s = new (OnlineSaleService as any)(prisma, {}, {}) as OnlineSaleService;
    jest.spyOn(s, 'viewer').mockResolvedValue({ employeeId: null } as never);
    return s.summary(manager, { from: '2026-12-08', to: '2026-12-08' });
  };
  it('counts leads and messages apart, and the older records that were only added', async () => {
    const r: any = await summary(db());
    expect(r).toMatchObject({ total: 2, unassignedNow: 40, viewing: 1, messages: { total: 1, unassignedNow: 70 }, olderAdded: { leads: 2, messages: 268 } });
    expect(r.byOrigin).toEqual({ respondio: { leads: 2, assigned: 2, viewing: 1, deal: 0 } });
    expect(r.byDay).toEqual([{ day: '2026-12-08', respondio: 2 }]); // 20:00 UTC is the next day in Bangkok
  });
  it('a count that could not be read is left out, not zero', async () => {
    const r: any = await summary(db(true));
    expect(r).toMatchObject({ unassignedNow: null, incomplete: true, messages: { unassignedNow: null } });
  });
});

describe('who holds the records', () => {
  it('people first, those who left last, names without an account by their name', async () => {
    const sql: string[] = [];
    const s = new OnlineQueueService({
      $queryRawUnsafe: async (q: string) => {
        sql.push(q);
        return q.includes('h.id') ? [{ id: 'e2', name: 'Anna', active: false, n: 3 }, { id: 'e1', name: 'Kaew', active: true, n: 9 }, { id: 'gone', name: null, active: null, n: 1 }] : [{ name: 'Bob', n: 2 }];
      },
    } as never, { viewer: async () => ({}) } as never);
    expect(await s.holders(manager)).toEqual([
      { key: 'name:Bob', employeeId: null, name: 'Bob', left: false, records: 2 },
      { key: 'e1', employeeId: 'e1', name: 'Kaew', left: false, records: 9 },
      { key: 'e2', employeeId: 'e2', name: 'Anna', left: true, records: 3 },
    ]);
    expect(sql[0]).toContain('respondio_contacts');
    process.env.RESPONDIO_HIDDEN = 'true';
    try { await s.holders(manager); } finally { delete process.env.RESPONDIO_HIDDEN; }
    expect(sql[2]).not.toContain('respondio');
  });
});

describe('Omnichannel Overview', () => {
  it('a channel the workspace calls something longer has one row, with its messages', async () => {
    const row = (channel: string, msg_in: number) => ({ channel, msg_in, msg_out: 0, opened: 0, frc: 0, frs: 0 });
    const s = new (OmnichannelService as any)({
      $queryRawUnsafe: async () => [row('whatsapp_cloud', 8), row('line', 5), row('gmail', 2)], respondIoChannel: { findMany: async () => [{ source: 'whatsapp_cloud' }, { source: 'line' }] },
    });
    const raw = await s.channels({ from: '2026-12-01', to: '2026-12-08' });
    const list: any[] = Array.isArray(raw) ? raw : Object.values(raw).find(Array.isArray);
    const of = (label: RegExp) => list.filter((c) => label.test(c.label));
    expect(of(/whatsapp/i)).toEqual([expect.objectContaining({ key: 'whatsapp_cloud', connected: true, messagesIn: 8 })]);
    expect(of(/^line/i)).toEqual([expect.objectContaining({ key: 'line', connected: true, messagesIn: 5 })]);
    expect(of(/tiktok/i)).toEqual([expect.objectContaining({ connected: false, messagesIn: 0 })]);
    expect(list.find((c) => c.key === 'gmail')).toMatchObject({ label: 'Email', messagesIn: 2 });
  });
  it('history that has just been read is counted too, not only the last 30 days', async () => {
    const days = (stale: number, found: boolean) => (new (OmnichannelRollupService as any)({ $queryRawUnsafe: async (q: string) => (q.includes('day_basis') ? [{ n: stale }] : [{ found }]) }) as any).windowDays();
    expect(await days(0, false)).toBe(30);
    expect(await days(0, true)).toBeGreaterThan(365);
    expect(await days(1, false)).toBeGreaterThan(365);
  });
});

describe('the address of Online Leads', () => {
  const sp = (s: string) => new URLSearchParams(s);
  it('reads what it is asked, and takes nothing it does not know', () => {
    expect(askedOf(sp('kind=message&view=overdue&search=sea%20view&from=2026-12-01&seller=e1&page=3'))).toEqual({
      kind: 'message', view: 'overdue', sort: 'urgent', origin: '', search: 'sea view', from: '2026-12-01', to: '', seller: 'e1', page: 3,
    });
    expect(askedOf(sp('kind=x&view=x&sort=x&page=-1'))).toMatchObject({ kind: 'lead', view: 'unassigned', sort: 'newest', page: 1 });
  });
  it('has the same usual order as the server', () => {
    for (const v of ['unassigned', 'mine', 'due', 'overdue', 'all'] as const) expect(defaultSort(v)).toBe(serverSort(v));
  });
  it('a filter starts at page one, and a tab in its own order; the other filters stay', () => {
    const s = sp('view=all&sort=name&search=anna&page=4');
    expect(withChange(s, { seller: 'e1' }).toString()).toBe('view=all&sort=name&search=anna&seller=e1');
    expect(withChange(s, { view: 'due' }).toString()).toBe('view=due&search=anna');
    expect(withChange(s, { page: '5' }).get('page')).toBe('5');
    expect([anyFilter(askedOf(s)), anyFilter(askedOf(withChange(s, { search: '' })))]).toEqual([true, false]);
    expect(leadsLink({ kind: 'message', view: 'all', from: '2026-12-01', to: '' })).toBe('/online-sale?kind=message&view=all&from=2026-12-01');
  });
  it('respond.io has a button only while it is shown', () => {
    expect(originButtons(true).map((o) => o.key)).toContain('respondio');
    expect(originButtons(false).map((o) => o.key)).not.toContain('respondio');
  });
  it('says how long ago', () => {
    const t = now.getTime();
    expect([null, before(0), before(5), before(180), before(3 * 1440)].map((d) => ago(d && d.toISOString(), t))).toEqual(['never', 'just now', '5 min ago', '3 h ago', '3 days ago']);
    expect([45, 180, 6 * 1440].map(howLong)).toEqual(['45 min', '3 h', '6 days']);
  });
});
