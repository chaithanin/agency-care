import { readFileSync } from 'fs';
import { join } from 'path';
import { MetaConnectionService } from '../../src/integrations/meta/meta-connection.service';
import { MetaLeadsService } from '../../src/integrations/meta/meta-leads.service';
import {
  FormState, PageState, formsToRead, isDue, minutesToRegainAccess, pageHealth, readEvery, readSince, waitAfterRefusal,
} from '../../src/integrations/meta/meta-lead-reads.rules';
import { leadReadTables } from './lead-reads-db';

/**
 * Reading Lead Ads forms without going over Meta's call limit (2026-12-08). From 27 Nov 2026 two
 * Pages with 210 and 186 forms were refused (80005) in nearly every run, because every form was read
 * every 15 minutes and a refused Page was called on. Fewer calls must never mean a skipped lead.
 */
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = new Date('2026-12-09T03:00:00Z');
const ago = (ms: number, from = T0) => new Date(from.getTime() - ms);

const form = (over: Partial<FormState> = {}): FormState => ({
  formId: '1', name: 'Form', status: 'ACTIVE', metaCreatedAt: ago(900 * DAY), leadsCount: 4, leadsCountRead: 4, lastLeadAt: null,
  readThrough: ago(HOUR), readAt: ago(HOUR), failedAt: null, error: null, firstSeenAt: ago(60 * DAY), ...over,
});
const page = (over: Partial<PageState> = {}): PageState => ({ readFrom: ago(30 * DAY), listedAt: ago(20 * MIN), retryAt: null, error: null, createdAt: ago(60 * DAY), ...over });

describe('which forms are read', () => {
  it('a form in use every run, a quiet one every 6 hours, an archived one daily', () => {
    expect(readEvery(form({ lastLeadAt: ago(3 * DAY) }), T0)).toBe(15 * MIN);
    expect(readEvery(form({ metaCreatedAt: ago(2 * DAY) }), T0)).toBe(15 * MIN);
    expect(readEvery(form(), T0)).toBe(6 * HOUR);
    expect(readEvery(form({ status: 'ARCHIVED' }), T0)).toBe(DAY);
  });

  it('an old form that gained a lead at Meta is read at once', () => {
    expect(isDue(form({ readAt: ago(5 * MIN), readThrough: ago(5 * MIN) }), T0)).toBe(false);
    expect(isDue(form({ readAt: ago(5 * MIN), readThrough: ago(5 * MIN), leadsCount: 5 }), T0)).toBe(true);
  });

  it('the count is only a hint: a form whose count never moves is still read in its turn', () => {
    const still = { readAt: ago(6 * HOUR), readThrough: ago(6 * HOUR) };
    expect(isDue(form(still), T0)).toBe(true);
    expect(isDue(form({ ...still, leadsCount: null, leadsCountRead: null }), T0)).toBe(true);
  });

  it('the most overdue come first, a backlog is spread over runs, forms in use are never held back', () => {
    const quiet = Array.from({ length: 5 }, (_, i) => form({ formId: `q${i}`, readAt: ago((7 + i) * HOUR), readThrough: ago((7 + i) * HOUR) }));
    const used = form({ formId: 'used', lastLeadAt: ago(DAY), readAt: ago(15 * MIN), readThrough: ago(15 * MIN) });
    const r = formsToRead([used, ...quiet], T0, { limit: 2 });
    expect(r.pick.map((f) => f.formId)).toEqual(['q4', 'q3', 'used']);
    expect(r.left).toBe(3);
  });

  it('starts at the form’s own mark however old, at the Page’s start without one, never past 90 days', () => {
    expect(readSince({ readThrough: ago(20 * DAY) }, page(), T0)).toEqual(ago(20 * DAY + HOUR));
    expect(readSince({ readThrough: null }, page(), T0)).toEqual(ago(30 * DAY));
    expect(readSince({ readThrough: ago(200 * DAY) }, page(), T0)).toEqual(ago(90 * DAY));
  });
});

describe('after a refusal', () => {
  it('waits longer each time, and as long as Meta asks, up to a day', () => {
    expect([0, 1, 2, 3, 9].map((n) => waitAfterRefusal(n) / HOUR)).toEqual([1, 2, 4, 6, 6]);
    expect(waitAfterRefusal(0, 10)).toBe(HOUR);
    expect(waitAfterRefusal(0, 600)).toBe(10 * HOUR);
    expect(waitAfterRefusal(0, 99_999)).toBe(DAY);
  });

  it('reads Meta’s own estimate from the usage header, and survives a header it does not know', () => {
    expect(minutesToRegainAccess('{"101":[{"type":"leadgen","call_count":100,"estimated_time_to_regain_access":45},{"type":"pages","estimated_time_to_regain_access":0}]}')).toBe(45);
    for (const h of [null, '', 'x', '[]', 'null', '{"101":null}', '{"101":[{"type":"leadgen"}]}']) expect(minutesToRegainAccess(h)).toBeNull();
  });

  it('the connection hands that estimate on, and says when a list was cut short', async () => {
    const conn = new MetaConnectionService({} as any, {} as any);
    const real = global.fetch;
    try {
      (global as any).fetch = async () => ({
        status: 400, ok: false, headers: new Headers({ 'x-business-use-case-usage': '{"101":[{"estimated_time_to_regain_access":45}]}' }),
        json: async () => ({ error: { code: 80005, message: 'too many' } }),
      });
      expect(await conn.readAll('T', '/101/leadgen_forms', {})).toMatchObject({ ok: false, error: { code: 80005, waitMinutes: 45 } });
      (global as any).fetch = async () => ({ status: 200, ok: true, json: async () => ({ data: [{ id: '1' }], paging: { next: 'n', cursors: { after: 'a' } } }) });
      expect(await conn.readAll('T', '/1/leads', {})).toMatchObject({ ok: true, more: true });
    } finally { global.fetch = real; }
  });
});

describe('what the Meta Leads page is told', () => {
  it('a Page read on time is fine, and a short wait is not an alarm', () => {
    expect(pageHealth(page(), [form(), form({ status: 'ARCHIVED', readAt: ago(20 * HOUR) })], T0)).toMatchObject({ state: 'ok', unreadSince: null });
    expect(pageHealth(page({ retryAt: ago(-HOUR) }), [form()], T0)).toMatchObject({ state: 'waiting', retryAt: ago(-HOUR) });
    expect(pageHealth(null, [], T0).state).toBe('new');
  });

  it('a Page not read for hours is late, from the oldest mark that is overdue', () => {
    const h = pageHealth(page({ retryAt: ago(-HOUR), error: '80005 too many' }), [
      form({ lastLeadAt: ago(DAY), readAt: ago(4 * HOUR), readThrough: ago(4 * HOUR) }),
      form({ readAt: ago(5 * HOUR), readThrough: ago(5 * HOUR) }), // quiet: still inside its 6 hours
    ], T0);
    expect(h).toMatchObject({ state: 'late', unreadSince: ago(4 * HOUR), forms: 2, lateForms: 1, error: '80005 too many' });
  });

  it('a Page whose forms could not even be listed is late too', () => {
    expect(pageHealth(page({ listedAt: null, createdAt: ago(5 * HOUR) }), [], T0)).toMatchObject({ state: 'late', unreadSince: ago(30 * DAY) });
  });
});

/** Meta with lead forms and a switch that refuses, counting every call the way Meta does. */
function world(pageForms: Record<string, number>) {
  const db = leadReadTables();
  const events: any[] = [];
  const customers: any[] = [];
  const meta = {
    refuse: new Set<string>(), allow: Infinity, noCounts: false, waitMinutes: null as number | null,
    leads: [] as { id: string; formId: string; at: Date }[],
    calls: [] as { page: string; path: string; since?: number }[],
  };
  const pageOf = (formId: string) => formId.slice(0, 3);
  const formsOf = (p: string) => Array.from({ length: pageForms[p] }, (_, i) => `${p}${String(i).padStart(4, '0')}`);
  const no = (code: number, message: string) => ({ ok: false, rows: [], more: true, error: { code, message: `${code} ${message}`, waitMinutes: meta.waitMinutes } });
  const conn: any = {
    systemToken: async () => 'SYS',
    read: async () => ({ ok: true, body: { access_token: 'PAGE' } }),
    readAll: async (_t: string, path: string, params: any) => {
      const list = path.match(/^\/(\d+)\/leadgen_forms$/);
      const p = list ? list[1] : pageOf(path.slice(1));
      const calls = list ? Math.max(1, Math.ceil(pageForms[p] / 100)) : 1;
      const since = params.filtering ? JSON.parse(params.filtering)[0].value * 1000 : undefined;
      for (let i = 0; i < calls; i += 1) meta.calls.push({ page: p, path, since });
      meta.allow -= calls;
      if (meta.refuse.has(p) || meta.allow < 0) return no(80005, 'too many leadgen api calls');
      if (list) {
        if (meta.noCounts && params.fields.includes('leads_count')) return no(100, 'nonexisting field (leads_count)');
        return {
          ok: true, more: false, error: null,
          rows: formsOf(p).map((id) => ({
            id, name: `Form ${id}`, status: 'ACTIVE',
            ...(meta.noCounts ? {} : { created_time: '2019-04-05T10:00:00+0000', leads_count: meta.leads.filter((l) => l.formId === id && l.at <= new Date()).length }),
          })),
        };
      }
      const id = path.split('/')[1];
      return {
        ok: true, more: false, error: null,
        rows: meta.leads.filter((l) => l.formId === id && l.at <= new Date() && l.at.getTime() > since!)
          .map((l) => ({ id: l.id, form_id: id, created_time: l.at.toISOString().replace('.000Z', '+0000'), field_data: [{ name: 'email', values: [`${l.id}@x.co`] }] })),
      };
    },
  };
  const prisma: any = {
    ...db.prisma,
    metaAsset: { findMany: async () => Object.keys(pageForms).map((metaId) => ({ metaId, name: `Page ${metaId}` })) },
    metaLeadEvent: {
      findUnique: async ({ where }: any) => events.find((e) => e.leadgenId === where.leadgenId) ?? null,
      create: async ({ data }: any) => { events.push({ createdAt: new Date(), ...data }); },
      update: async ({ where, data }: any) => Object.assign(events.find((e) => e.leadgenId === where.leadgenId), data),
      updateMany: async ({ where, data }: any) => { const e = events.find((x) => x.leadgenId === where.leadgenId); Object.assign(e, data); return { count: 1 }; },
      findMany: async () => [], groupBy: async () => [],
    },
    customerLead: { findMany: jest.fn(async () => customers), create: async ({ data }: any) => { const c = { id: `c${customers.length}`, ...data }; customers.push(c); return c; } },
    customerRecord: { createMany: async () => ({}), findFirst: async () => null },
  };
  const svc = new MetaLeadsService(prisma, { log: jest.fn() } as any, conn);
  /** the scheduled runs for a length of time */
  const run = async (ms: number) => {
    for (let t = 0; t < ms; t += 15 * MIN) { await svc.poll(null); jest.setSystemTime(Date.now() + 15 * MIN); }
  };
  const taken = () => events.filter((e) => e.outcome === 'new').map((e) => e.leadgenId).sort();
  return { svc, db, meta, events, prisma, run, taken };
}

describe('the read itself', () => {
  beforeEach(() => { delete process.env.META_LEADS_DISABLED; jest.useFakeTimers({ now: T0 }); });
  afterEach(() => jest.useRealTimers());

  it('the two large Pages cost under 45 calls an hour each, not 852 and 752', async () => {
    const w = world({ 101: 210, 102: 186 });
    await w.run(DAY); // the first day also reads the backlog
    w.meta.calls.length = 0;
    await w.run(DAY);
    const perHour = (p: string) => w.meta.calls.filter((c) => c.page === p).length / 24;
    expect({ a: Math.ceil(perHour('101')), b: Math.ceil(perHour('102')) }).toEqual({ a: 41, b: 35 });
    const formsRead = new Set(w.meta.calls.filter((c) => c.path.endsWith('/leads')).map((c) => c.path));
    expect(formsRead.size).toBe(396); // and every form was still read
    expect(w.prisma.customerLead.findMany).not.toHaveBeenCalled(); // no lead, no customer index
  });

  it('stops at the first refusal, leaves that Page alone for a growing time, and still reads the others', async () => {
    const w = world({ 101: 210, 102: 3 });
    w.meta.refuse.add('101');
    const r = await w.svc.poll(null);
    expect(r).toMatchObject({ waiting: 1, forms: 3 });
    expect(r.warnings).toHaveLength(1);
    expect(w.meta.calls.filter((c) => c.page === '101')).toHaveLength(3); // one listing, not 210 reads
    w.meta.calls.length = 0;
    await w.run(DAY);
    // again after 1, 3, 7, 13 and 19 hours
    expect(w.meta.calls.filter((c) => c.page === '101')).toHaveLength(5 * 3);
    expect(w.db.pages.find((p) => p.pageId === '101')).toMatchObject({ refusals: 6 });
  });

  it('a person pressing the button does not call a Page that is waiting', async () => {
    const w = world({ 101: 5 });
    w.meta.refuse.add('101');
    await w.svc.poll(null);
    w.meta.calls.length = 0;
    const r = await w.svc.poll('u1');
    expect(w.meta.calls).toHaveLength(0);
    expect(r.warnings[0]).toMatch(/read again in 60 minutes/);
  });

  it('a Page refused for 12 days is caught up once it answers: old leads, new forms, and behind a newer webhook lead', async () => {
    const w = world({ 101: 60 });
    await w.run(DAY);
    w.meta.refuse.add('101');
    const from = Date.now();
    w.meta.leads.push(
      { id: '9001', formId: '1010007', at: new Date(from + HOUR) }, // older than 7 days when Meta answers again
      { id: '9002', formId: '1010059', at: new Date(from + 5 * DAY) },
      { id: '9003', formId: '1010007', at: new Date(from + 11 * DAY) },
    );
    await w.run(12 * DAY);
    expect(w.taken()).toEqual([]);
    w.events.push({ leadgenId: '9003', formId: '1010007', leadCreatedAt: new Date(from + 11 * DAY), outcome: 'new', createdAt: new Date() }); // the webhook brought the newest
    w.meta.refuse.clear();
    await w.run(8 * HOUR);
    expect(w.taken()).toEqual(['9001', '9002', '9003']);
    expect(w.db.pages[0]).toMatchObject({ refusals: 0, retryAt: null, error: null });
  });

  it('a form made while the Page was refused is read from its first day', async () => {
    const forms = { 101: 2 };
    const w = world(forms);
    await w.run(HOUR);
    w.meta.refuse.add('101');
    forms[101] = 3;
    w.meta.leads.push({ id: '9001', formId: '1010002', at: new Date(Date.now() + HOUR) });
    await w.run(10 * DAY);
    w.meta.refuse.clear();
    await w.run(8 * HOUR);
    expect(w.taken()).toEqual(['9001']);
  });

  it('a read cut short goes on where it stopped, so the last forms are reached too', async () => {
    const w = world({ 101: 60 });
    w.meta.allow = 12;
    expect(await w.svc.poll(null)).toMatchObject({ forms: 11, left: 49, waiting: 1 });
    expect(w.meta.calls).toHaveLength(13); // the listing, 11 forms, and one refusal: not 48 more
    for (let i = 0; i < 12; i += 1) { w.meta.allow = 12; await w.run(6 * HOUR + 15 * MIN); }
    expect(w.db.forms.filter((f) => f.readAt)).toHaveLength(60);
  });

  it('a lead on a years-old form arrives within 45 minutes; without Meta’s counts, within its turn', async () => {
    for (const [noCounts, within] of [[false, 45 * MIN], [true, 6 * HOUR + 15 * MIN]] as const) {
      const w = world({ 101: 210 });
      w.meta.noCounts = noCounts;
      await w.run(DAY);
      w.meta.leads.push({ id: '9001', formId: '1010150', at: new Date(Date.now() + MIN) });
      await w.run(within);
      expect(w.taken()).toEqual(['9001']);
    }
  });

  it('“Read the last 90 days” reads every form back, and what Meta refuses is finished by later runs', async () => {
    const w = world({ 101: 60 });
    w.meta.leads.push({ id: '8001', formId: '1010003', at: ago(80 * DAY) }, { id: '8002', formId: '1010055', at: ago(60 * DAY) });
    await w.run(DAY);
    expect(w.taken()).toEqual([]); // a Page's first read goes back 7 days
    w.meta.allow = 20;
    const r = await w.svc.poll('u1', 90);
    expect(r.left).toBeGreaterThan(0);
    w.meta.allow = Infinity;
    await w.run(4 * HOUR);
    expect(w.taken()).toEqual(['8001', '8002']);
  });

  it('a lead that could not be taken in holds the mark until it is in', async () => {
    const w = world({ 101: 1 });
    await w.run(HOUR);
    w.db.forms[0].readThrough = ago(3 * DAY);
    w.meta.leads.push({ id: '9001', formId: '1010000', at: ago(2 * DAY) }, { id: '9002', formId: '1010000', at: ago(DAY) });
    const create = w.prisma.customerLead.create;
    w.prisma.customerLead.create = async () => { throw new Error('db down'); };
    expect(await w.svc.poll(null)).toMatchObject({ errors: 2 });
    expect(w.db.forms[0].readThrough).toEqual(ago(2 * DAY));
    w.prisma.customerLead.create = create;
    await w.run(30 * MIN);
    expect(w.taken()).toEqual(['9001', '9002']);
    expect(w.db.forms[0].readThrough.getTime()).toBeGreaterThan(T0.getTime());
  });

  it('a lead an instance stopped half way with is taken in later, however old it is', async () => {
    const w = world({ 101: 1 });
    await w.run(HOUR);
    w.db.forms[0].readThrough = ago(3 * DAY);
    w.meta.leads.push({ id: '9001', formId: '1010000', at: ago(2 * DAY) });
    w.events.push({ leadgenId: '9001', outcome: 'pending', createdAt: new Date() }); // a moment ago: could still be at work
    await w.svc.poll(null);
    expect(w.taken()).toEqual([]);
    jest.setSystemTime(Date.now() + 16 * MIN);
    await w.svc.poll(null);
    expect(w.taken()).toEqual(['9001']);
  });

  it('a mark an administrator moved back during a read is not moved forward by that read', async () => {
    const w = world({ 101: 1 });
    await w.run(HOUR);
    const readAll = (w.svc as any).conn.readAll;
    (w.svc as any).conn.readAll = async (...a: any[]) => {
      if (a[1].endsWith('/leads')) w.db.forms[0].readThrough = ago(90 * DAY);
      return readAll(...a);
    };
    w.db.forms[0].readAt = ago(DAY);
    await w.svc.poll(null);
    expect(w.db.forms[0].readThrough).toEqual(ago(90 * DAY));
  });

  it('an answer cut off on the way does not move the mark, so its leads are read later', async () => {
    const w = world({ 101: 1 });
    await w.run(HOUR);
    const real = { fetch: global.fetch, readAll: (w.svc as any).conn.readAll };
    const before = new Date(w.db.forms[0].readThrough);
    w.meta.leads.push({ id: '9001', formId: '1010000', at: new Date(Date.now() + MIN) });
    jest.setSystemTime(Date.now() + 30 * MIN);
    try {
      (global as any).fetch = async () => ({ status: 200, ok: true, json: async () => { throw new Error('Unexpected end of JSON input'); } });
      const cut = new MetaConnectionService({} as any, {} as any);
      (w.svc as any).conn.readAll = async (...a: [string, string, any]) => (a[1].endsWith('/leads') ? cut.readAll(...a) : real.readAll(...a));
      expect((await w.svc.poll(null)).warnings[0]).toContain('could not be read');
    } finally { global.fetch = real.fetch; }
    expect(w.db.forms[0].readThrough).toEqual(before);
    (w.svc as any).conn.readAll = real.readAll;
    jest.setSystemTime(Date.now() + HOUR);
    await w.svc.poll(null);
    expect(w.taken()).toEqual(['9001']);
  });

  it('one form that times out, or one Page, does not keep the rest from being read', async () => {
    const w = world({ 101: 3, 102: 2 });
    const readAll = (w.svc as any).conn.readAll;
    (w.svc as any).conn.readAll = async (...a: any[]) => { if (a[1] === '/1010000/leads') throw new Error('The operation was aborted due to timeout'); return readAll(...a); };
    const r = await w.svc.poll(null);
    expect(r.warnings).toEqual(['Page 101: not read — The operation was aborted due to timeout']);
    expect(w.db.forms.filter((f) => f.pageId === '102' && f.readAt)).toHaveLength(2);
    jest.setSystemTime(Date.now() + 15 * MIN);
    await w.svc.poll(null);
    expect(w.db.forms.filter((f) => f.pageId === '101' && f.readAt)).toHaveLength(2);
  });

  it('forms that always time out do not use up the runs of the others', async () => {
    const w = world({ 101: 30 });
    const readAll = (w.svc as any).conn.readAll;
    (w.svc as any).conn.readAll = async (...a: any[]) => { if (/^\/101000\d\/leads$/.test(a[1])) throw new Error('timeout'); return readAll(...a); }; // ten of the thirty
    await w.run(6 * HOUR);
    expect(w.db.forms.filter((f) => f.readAt)).toHaveLength(20);
    w.db.forms.forEach((f) => { if (f.readAt) f.readAt = f.readThrough = new Date(Date.now() - 7 * HOUR); }); // all due again
    await w.svc.poll(null);
    expect(w.db.forms.filter((f) => f.readAt && f.readAt.getTime() > Date.now() - HOUR)).toHaveLength(20);
  });

  it('a list too slow with the counts is read without them', async () => {
    const w = world({ 101: 3 });
    const readAll = (w.svc as any).conn.readAll;
    (w.svc as any).conn.readAll = async (...a: any[]) => { if (a[2].fields.includes('leads_count')) throw new Error('timeout'); return readAll(...a); };
    expect(await w.svc.poll(null)).toMatchObject({ forms: 3, warnings: [] });
  });

  it('a form with more leads than one read takes is tried hourly, keeps its mark and is shown as not read', async () => {
    const w = world({ 101: 2 });
    await w.run(HOUR);
    const mark = new Date(w.db.forms[0].readThrough);
    const readAll = (w.svc as any).conn.readAll;
    const asked: any[] = [];
    (w.svc as any).conn.readAll = async (...a: any[]) => { const r = await readAll(...a); if (a[1] !== '/1010000/leads') return r; asked.push(a[3]); return { ...r, more: true }; };
    w.db.forms[0].lastLeadAt = new Date(); // in use, so it would be due in every run
    await w.run(5 * HOUR);
    expect(asked).toEqual([200, 200, 200, 200, 200]);
    expect(w.db.forms[0].readThrough).toEqual(mark);
    expect((await w.svc.list({})).pages[0]).toMatchObject({ state: 'late', lateForms: 1, error: expect.stringContaining('more leads than one read takes') });
  });

  it('the schedule waits for the start-up tables, or the refused time would never be read back', async () => {
    const w = world({ 101: 2 });
    w.prisma.migrationsDone = false;
    await w.svc.scheduled();
    expect(w.db.pages).toHaveLength(0);
    w.prisma.migrationsDone = true;
    await w.svc.scheduled();
    expect(w.db.pages).toHaveLength(1);
  });

  it('the page’s list says which Page is behind, since when, and when the next try is', async () => {
    const w = world({ 101: 4, 102: 4 });
    await w.run(HOUR);
    expect((await w.svc.list({})).pages.map((p) => p.state)).toEqual(['ok', 'ok']);
    w.meta.refuse.add('101');
    await w.run(12 * HOUR);
    const r = await w.svc.list({});
    expect(r.reading).toBe('on');
    expect(r.pages.map((p) => [p.name, p.state])).toEqual([['Page 101', 'late'], ['Page 102', 'ok']]);
    expect(r.pages[0]).toMatchObject({ forms: 4, lateForms: 4, error: expect.stringContaining('80005') });
    expect(r.pages[0].unreadSince!.getTime()).toBeLessThan(T0.getTime() + HOUR);
    expect(r.pages[0].retryAt!.getTime()).toBeGreaterThan(Date.now());
    process.env.META_LEADS_DISABLED = 'true';
    expect((await w.svc.list({})).reading).toBe('off');
    delete process.env.META_LEADS_DISABLED;
  });
});

describe('the tables', () => {
  const api = (...p: string[]) => readFileSync(join(__dirname, '..', '..', ...p), 'utf8').replace(/\r\n/g, '\n');

  it('start-up creates every column the schema names', () => {
    const schema = api('prisma', 'schema.prisma');
    const boot = api('src', 'prisma', 'prisma.service.ts');
    for (const [model, table] of [['MetaLeadPage', 'meta_lead_pages'], ['MetaLeadForm', 'meta_lead_forms']]) {
      const body = schema.split(`model ${model} {`)[1].split('\n}')[0];
      const want = body.split('\n').map((l) => l.trim()).filter((l) => /^[a-z]/.test(l)).map((l) => l.match(/@map\("(\w+)"\)/)?.[1] ?? l.split(/\s/)[0]);
      const ddl = boot.split(`CREATE TABLE IF NOT EXISTS "${table}"`)[1].split('`')[0];
      expect([...ddl.matchAll(/^\s*"(\w+)" /gm)].map((m) => m[1]).sort()).toEqual(want.sort());
    }
  });

  it('the refused time is read back once: only Pages enabled by then, only while the table is empty', () => {
    const seed = api('src', 'prisma', 'prisma.service.ts').split('INSERT INTO "meta_lead_pages"')[1].split('`')[0];
    expect(seed).toContain("TIMESTAMPTZ '2026-11-27 18:00:00+00'"); // the last run that read every form began after this
    expect(seed).toContain('NOT EXISTS (SELECT 1 FROM "meta_lead_pages")');
    expect(seed).toContain('"enabled"');
  });
});
