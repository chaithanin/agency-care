import { createHmac } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { buildIndex } from '../../src/integrations/zoho/zoho-import.rules';
import { MetaLeadsService } from '../../src/integrations/meta/meta-leads.service';
import { MetaWebhookController } from '../../src/integrations/meta/meta-webhook.controller';
import { answersOf, contactOf, decide, leadgenChanges, signatureValid } from '../../src/integrations/meta/meta-leads.rules';
import { leadReadTables } from './lead-reads-db';

/**
 * Lead Ads → Online Lead (2026-11-26, Meta Ads Management Center phase 2). A lead becomes an
 * unassigned Online Lead, or joins the customer it already is; never twice; nobody is messaged.
 */
const lead = (id: string, answers: Record<string, string>, extra: Record<string, unknown> = {}) => ({
  id, created_time: '2026-11-26T10:00:00+0700', form_id: '700', campaign_id: '11', campaign_name: 'Leads Nov', ad_id: '33', platform: 'ig',
  field_data: Object.entries(answers).map(([name, v]) => ({ name, values: [v] })), ...extra,
});

describe('the rules', () => {
  it('reads Meta’s standard questions, and a custom question never becomes a name', () => {
    const a = answersOf({ field_data: [{ name: 'full_name', values: ['Ann Lee'] }, { name: 'email', values: [' ANN@X.CO '] }, { name: 'budget?', values: ['3-5M'] }, { name: 'empty', values: [''] }] });
    expect(a).toEqual({ full_name: 'Ann Lee', email: 'ANN@X.CO', 'budget?': '3-5M' });
    expect(contactOf(a)).toMatchObject({ name: 'Ann Lee', email: 'ann@x.co', phone: null });
    expect(contactOf({ 'what is your name?': 'x' }).name).toBeNull();
  });

  it('several matches never wait: a new lead, with the candidates recorded', () => {
    const idx = buildIndex([{ id: 'a', email: 'ann@x.co' }, { id: 'b', email: 'ann@x.co' }, { id: 'c', phone: '0811111111' }]);
    expect(decide({ email: 'ann@x.co', phone: null }, idx)).toMatchObject({ outcome: 'possible_duplicate', candidates: ['a', 'b'] });
    expect(decide({ email: null, phone: '+66811111111' }, idx)).toMatchObject({ outcome: 'link_phone', customerId: 'c' });
    expect(decide({ email: 'new@x.co', phone: null }, idx).outcome).toBe('new');
  });

  it('accepts only a body signed with the app secret, and nothing at all without one', () => {
    const raw = Buffer.from('{"object":"page"}');
    const sig = `sha256=${createHmac('sha256', 's3cret').update(raw).digest('hex')}`;
    expect(signatureValid(raw, sig, 's3cret')).toBe(true);
    expect(signatureValid(raw, sig, 'other')).toBe(false);
    expect(signatureValid(raw, sig, undefined)).toBe(false);
    expect(signatureValid(Buffer.from('{"object":"page","x":1}'), sig, 's3cret')).toBe(false);
  });

  it('takes only leadgen changes on Pages', () => {
    const body = { object: 'page', entry: [{ changes: [{ field: 'leadgen', value: { leadgen_id: '9', page_id: '101', form_id: '700' } }, { field: 'feed', value: {} }] }] };
    expect(leadgenChanges(body)).toEqual([{ leadgenId: '9', pageId: '101', formId: '700' }]);
    expect(leadgenChanges({ object: 'instagram', entry: body.entry })).toEqual([]);
  });
});

function setup() {
  const customers: any[] = [
    { id: 'c1', name: 'Bo', email: 'bo@x.co', phone: null, mobile: null, externalRecordId: null, ownerIds: ['e1'] },
    { id: 'c2', name: 'Zoho Ann', email: 'zann@x.co', phone: null, mobile: null, externalRecordId: 'zoho:Leads:5', ownerIds: [] },
  ];
  const records: any[] = [{ customerLeadId: 'c2', kind: 'attribution', data: { source: 'zoho', socialLeadId: '9002' } }];
  const events: any[] = [];
  const prisma: any = {
    customerLead: {
      findMany: async () => customers,
      findUnique: async ({ where }: any) => customers.find((c) => c.id === where.id) ?? null,
      update: async ({ where, data }: any) => Object.assign(customers.find((c) => c.id === where.id), data),
      create: async ({ data }: any) => { const c = { id: `n${customers.length}`, ...data }; customers.push(c); return { id: c.id }; },
    },
    customerRecord: {
      createMany: async ({ data }: any) => { records.push(...data); return { count: data.length }; },
      findFirst: async ({ where }: any) => records.find((r) => r.kind === where.kind && r.data?.[where.data.path[0]] === where.data.equals) ?? null,
    },
    metaLeadEvent: {
      findUnique: async ({ where }: any) => events.find((e) => e.leadgenId === where.leadgenId) ?? null,
      create: async ({ data }: any) => {
        if (events.some((e) => e.leadgenId === data.leadgenId)) throw new Error('unique');
        events.push({ createdAt: new Date(), candidates: [], ...data }); return data;
      },
      update: async ({ where, data }: any) => Object.assign(events.find((e) => e.leadgenId === where.leadgenId), data),
      updateMany: async ({ where, data }: any) => {
        const e = events.find((x) => x.leadgenId === where.leadgenId && x.outcome === 'error');
        if (e) Object.assign(e, data);
        return { count: e ? 1 : 0 };
      },
    },
    ...leadReadTables().prisma,
    metaAsset: { findMany: async () => [{ metaId: '101', name: 'Harmonia City Garden', kind: 'page', enabled: true, visible: true }] },
  };
  const reads: { path: string; params: any }[] = [];
  const conn: any = {
    systemToken: async () => 'SYS',
    read: async (_t: string, path: string) => (path === '/101' ? { ok: true, body: { access_token: 'PAGE' } }
      : path === '/9100' ? { ok: true, body: lead('9100', { full_name: 'Web Hook', email: 'hook@x.co' }) }
        : { ok: true, body: { name: 'Nov form' } }),
    readAll: async (token: string, path: string, params: any) => {
      reads.push({ path, params: { ...params, token } });
      if (path === '/101/leadgen_forms') return { ok: true, rows: [{ id: '700', name: 'Nov form' }] };
      return { ok: true, rows: [lead('9001', { full_name: 'Ann Lee', email: 'ann@x.co' }), lead('9003', { email: 'BO@x.co', phone_number: '0899999999' })] };
    },
  };
  const svc = new MetaLeadsService(prisma, { log: jest.fn() } as any, conn);
  return { svc, customers, records, events, reads };
}

describe('taking leads in', () => {
  beforeEach(() => { delete process.env.META_LEADS_DISABLED; });

  it('a new person becomes an unassigned Online Lead, a known one joins and only fills blanks', async () => {
    const { svc, customers, records, events, reads } = setup();
    const r = await svc.poll('u1');
    expect(r).toMatchObject({ pages: 1, forms: 1, read: 2, created: 1, linked: 1, errors: 0 });
    const ann = customers.find((c) => c.email === 'ann@x.co');
    expect(ann).toMatchObject({ leadType: 'online', onlineChannel: 'instagram', ownerIds: [], dataSource: 'meta_lead_ads', externalRecordId: 'meta:lead:9001', source: 'Instagram Lead Ads: Nov form' });
    expect(ann.followUpAt).toBeUndefined(); // no reminder fires
    expect(customers.find((c) => c.id === 'c1')).toMatchObject({ email: 'bo@x.co', phone: '0899999999', ownerIds: ['e1'] });
    expect(records.filter((x) => x.customerLeadId === 'c1').map((x) => x.kind).sort()).toEqual(['attribution', 'meta_lead']);
    expect(events.map((e) => [e.leadgenId, e.outcome])).toEqual([['9001', 'new'], ['9003', 'link_email']]);
    // the forms and leads are read with the Page's token, from the last 7 days on a first read
    expect(reads.every((x) => x.params.token === 'PAGE')).toBe(true);
    const since = JSON.parse(reads.find((x) => x.path === '/700/leads')!.params.filtering)[0].value;
    expect(Math.round((Date.now() / 1000 - since) / 86400)).toBe(7);
  });

  it('the same lead twice is one lead', async () => {
    const { svc, customers } = setup();
    await svc.poll(null);
    const n = customers.length;
    const again = await svc.poll('u1', 30); // read back over the same days
    expect(again).toMatchObject({ read: 2, created: 0, linked: 0 });
    expect(customers).toHaveLength(n);
  });

  it('a lead the Zoho import already brought in (its Social Lead ID) is not created again', async () => {
    const { svc, customers, events } = setup();
    const before = customers.length;
    const r = await svc.ingest(lead('9002', { email: 'someone@x.co' }) as any, { pageId: '101', formName: null }, 'poll', buildIndex(customers));
    expect(r).toBe('already_imported');
    expect(customers).toHaveLength(before);
    expect(events[0]).toMatchObject({ outcome: 'already_imported', customerLeadId: 'c2' });
  });

  it('the Zoho customer gets the form\'s phone where it had none, and keeps the email it had (2026-12-12)', async () => {
    const { svc, customers } = setup();
    const r = await svc.ingest(lead('9002', { email: 'someone@x.co', phone_number: '+66 81 234 5678' }) as any, { pageId: '101', formName: null }, 'poll', buildIndex(customers));
    expect(r).toBe('already_imported');
    // the blank phone is filled; the email Zoho gave is never overwritten
    expect(customers.find((c) => c.id === 'c2')).toMatchObject({ phone: '+66 81 234 5678', email: 'zann@x.co' });
  });

  it('a Zoho customer whose phone and email are both there is not touched', async () => {
    const { svc, customers } = setup();
    Object.assign(customers.find((c) => c.id === 'c2'), { phone: '0811111111' });
    const update = jest.spyOn((svc as any).prisma.customerLead, 'update');
    await svc.ingest(lead('9002', { email: 'someone@x.co', phone_number: '0899999999' }) as any, { pageId: '101', formName: null }, 'poll', buildIndex(customers));
    expect(update).not.toHaveBeenCalled();
    expect(customers.find((c) => c.id === 'c2')).toMatchObject({ phone: '0811111111', email: 'zann@x.co' });
  });

  it('a failure is kept as an error and the next read retries it', async () => {
    const { svc, customers, events } = setup();
    const idx = buildIndex(customers);
    const create = (svc as any).prisma.customerLead.create;
    (svc as any).prisma.customerLead.create = async () => { throw new Error('db down'); };
    expect(await svc.ingest(lead('9500', { email: 'z@x.co' }) as any, { pageId: '101', formName: null }, 'poll', idx)).toBe('error');
    expect(events[0]).toMatchObject({ outcome: 'error', error: 'db down' });
    (svc as any).prisma.customerLead.create = create;
    expect(await svc.ingest(lead('9500', { email: 'z@x.co' }) as any, { pageId: '101', formName: null }, 'poll', idx)).toBe('new');
  });

  it('the webhook fetches its lead by id and takes it in; a Page that is not enabled is ignored', async () => {
    const { svc, events } = setup();
    await svc.fromWebhook([{ leadgenId: '9100', pageId: '101', formId: '700' }, { leadgenId: '9101', pageId: '999', formId: null }]);
    expect(events.map((e) => [e.leadgenId, e.outcome, e.receivedVia])).toEqual([['9100', 'new', 'webhook']]);
  });

  it('META_LEADS_DISABLED stops it', async () => {
    const { svc, customers } = setup();
    process.env.META_LEADS_DISABLED = 'true';
    const n = customers.length;
    expect((await svc.poll(null)).warnings).toContain('META_LEADS_DISABLED is set');
    expect(customers).toHaveLength(n);
    delete process.env.META_LEADS_DISABLED;
  });
});

describe('the webhook endpoint', () => {
  const res = () => { const r: any = { code: 0, body: null }; r.status = (c: number) => { r.code = c; return r; }; r.send = (b: any) => { r.body = b; return r; }; r.json = (b: any) => { r.body = b; return r; }; return r; };

  it('subscribes only with the configured verify token', () => {
    const ctl = new MetaWebhookController({} as any);
    delete process.env.META_WEBHOOK_VERIFY_TOKEN;
    expect(ctl.verify('subscribe', '', 'abc', res() as any).code).toBe(403);
    process.env.META_WEBHOOK_VERIFY_TOKEN = 'word';
    expect(ctl.verify('subscribe', 'word', 'abc', res() as any)).toMatchObject({ code: 200, body: 'abc' });
    expect(ctl.verify('subscribe', 'wrong', 'abc', res() as any).code).toBe(403);
  });

  it('refuses an unsigned body and touches nothing', () => {
    const fromWebhook = jest.fn(async () => undefined);
    const ctl = new MetaWebhookController({ fromWebhook } as any);
    process.env.META_APP_SECRET = 's3cret';
    const r = ctl.receive({ rawBody: Buffer.from('{}'), body: {} } as any, 'sha256=00', res() as any) as any;
    expect(r.code).toBe(403);
    expect(fromWebhook).not.toHaveBeenCalled();
    delete process.env.META_APP_SECRET;
  });

  it('the Meta folder still has one HTTP verb toward Meta, GET', () => {
    for (const f of ['meta-connection.service.ts', 'meta-leads.service.ts']) {
      const s = readFileSync(join(__dirname, '..', '..', 'src', 'integrations', 'meta', f), 'utf8');
      expect(s).not.toMatch(/method:\s*['"](POST|DELETE|PUT|PATCH)/i);
    }
  });
});
