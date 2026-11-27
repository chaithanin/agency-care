import { MetaCapiService } from '../../src/marketing-center/meta-capi.service';
import { MetaAudienceService } from '../../src/marketing-center/meta-audience.service';
import {
  capiEvent, cameFromMeta, firstPerStage, normEmail, normPhone, sha256, userData, whyNotSend,
} from '../../src/marketing-center/meta-capi.rules';
import { audienceRow, audienceWhere, batches, cleanFilter, cleanLookalike } from '../../src/marketing-center/meta-audience.rules';

/**
 * Phase 5 (2026-11-27). Owner: only customers with marketing consent are ever sent to Meta, and
 * only hashed. These tests are mostly about what is NOT sent.
 */
const cust = (over: Record<string, unknown> = {}) => ({
  id: 'c1', email: ' Ann@Example.COM ', phone: '081-234-5678', mobile: null, marketingConsent: true, onlineChannel: 'facebook', leadgenId: null, ...over,
}) as any;

describe('normalising and hashing', () => {
  it('email lower-cased and trimmed; Thai local numbers get 66', () => {
    expect(normEmail(' Ann@Example.COM ')).toBe('ann@example.com');
    expect(normEmail('not an email')).toBeNull();
    expect(normPhone('081-234-5678')).toBe('66812345678');
    expect(normPhone('+44 7700 900123')).toBe('447700900123');
    expect(normPhone('0044 7700 900123')).toBe('447700900123');
    expect(normPhone('12')).toBeNull();
  });

  it('user_data holds hashes only - no raw email or phone anywhere in it', () => {
    const ud = userData(cust({ leadgenId: '123456' }));
    expect(ud).toEqual({ external_id: [sha256('c1')], em: [sha256('ann@example.com')], ph: [sha256('66812345678')], lead_id: 123456 });
    expect(JSON.stringify(ud)).not.toMatch(/ann@|0812|66812345678"/);
  });
});

describe('who is sent', () => {
  it('nobody without consent; nobody Meta did not bring; nobody with nothing to match on', () => {
    expect(whyNotSend(cust())).toBeNull();
    expect(whyNotSend(cust({ marketingConsent: false }))).toMatch(/consent/);
    expect(whyNotSend(cust({ onlineChannel: 'walk_in' }))).toMatch(/Meta brought/);
    expect(whyNotSend(cust({ onlineChannel: null, leadgenId: '9' }))).toBeNull();
    expect(whyNotSend(cust({ onlineChannel: null, fromWhatsApp: true }))).toBeNull();
    expect(whyNotSend(cust({ email: null, phone: null }))).toMatch(/match on/);
    expect(cameFromMeta(cust({ onlineChannel: 'Instagram' }))).toBe(true);
  });

  it('one event per customer per stage, the earliest, inside 7 days', () => {
    const now = Date.parse('2026-11-27T00:00:00Z');
    const d = (iso: string) => new Date(iso);
    const out = firstPerStage([
      { customerId: 'c1', stage: 'Viewing', at: d('2026-11-25T00:00:00Z') },
      { customerId: 'c1', stage: 'Viewing', at: d('2026-11-24T00:00:00Z') },
      { customerId: 'c1', stage: 'Lead', at: d('2026-11-10T00:00:00Z') }, // too old for Meta
    ], now);
    expect(out).toEqual([{ customerId: 'c1', stage: 'Viewing', at: d('2026-11-24T00:00:00Z') }]);
  });

  it('a purchase carries its value in baht; the event id is stable', () => {
    const e = capiEvent({ customerId: 'c1', stage: 'Purchase', at: new Date('2026-11-26T00:00:00Z'), value: 5_900_000 }, cust());
    expect(e).toMatchObject({ event_name: 'Purchase', event_id: 'ac:c1:Purchase', action_source: 'system_generated', custom_data: { value: 5_900_000, currency: 'THB', event_source: 'crm' } });
  });
});

describe('the Conversions API run', () => {
  function setup(consent: boolean) {
    const now = Date.now();
    const sent: any[] = [];
    const capi: any[] = [];
    const prisma: any = {
      metaAsset: { findMany: async () => [{ metaId: '777', name: 'GTG dataset' }] },
      metaLeadEvent: {
        findMany: async ({ where }: any) => (where.customerLeadId?.in
          ? [{ customerLeadId: 'c1', leadgenId: '123' }]
          : [{ customerLeadId: 'c1', leadCreatedAt: new Date(now - 3_600_000) }, { customerLeadId: 'c2', leadCreatedAt: new Date(now - 3_600_000) }]),
      },
      appointment: { findMany: async () => [{ leadId: 'c1', apptDate: new Date(now - 1_800_000) }] },
      officeVisit: { findMany: async () => [] },
      booking: { findMany: async () => [] },
      customerLead: { findMany: async () => [cust({ marketingConsent: consent }), cust({ id: 'c2', marketingConsent: false })] },
      waMessage: { findMany: async () => [] },
      capiEvent: {
        findMany: async () => capi,
        upsert: async ({ where, create }: any) => { capi.push({ eventId: where.eventId, ...create }); },
      },
    };
    (global as any).fetch = jest.fn(async (url: string, init: any) => { sent.push({ url, data: JSON.parse(new URLSearchParams(init.body).get('data')!) }); return { ok: true, status: 200, json: async () => ({ events_received: 1 }) }; });
    const svc = new MetaCapiService(prisma, { log: jest.fn() } as any, { systemToken: async () => 'SYS', version: 'v21.0' } as any);
    return { svc, sent, capi };
  }
  afterEach(() => { delete process.env.META_CAPI_DISABLED; delete process.env.META_WRITES_DISABLED; });

  it('sends the consenting customer\'s stages, and never the other one', async () => {
    const { svc, sent, capi } = setup(true);
    const r = await svc.run(null);
    expect(r).toMatchObject({ sent: 2, failed: 0, notSent: { 'no marketing consent': 1 } });
    expect(sent[0].url).toMatch(/\/777\/events$/);
    expect(sent[0].data.map((e: any) => e.event_id).sort()).toEqual(['ac:c1:Lead', 'ac:c1:Viewing']);
    expect(JSON.stringify(sent)).not.toContain('ann@example.com');
    expect(capi.map((c) => c.customerLeadId)).toEqual(['c1', 'c1']);
  });

  it('nothing is sent while consent is off, or while either switch is off', async () => {
    const a = setup(false);
    await a.svc.run(null);
    expect(a.sent).toHaveLength(0);
    const b = setup(true);
    process.env.META_CAPI_DISABLED = 'true';
    expect(await b.svc.run(null)).toEqual({ skipped: 'META_CAPI_DISABLED' });
    delete process.env.META_CAPI_DISABLED;
    process.env.META_WRITES_DISABLED = 'true';
    expect(await b.svc.run(null)).toEqual({ skipped: 'META_WRITES_DISABLED' });
    expect(b.sent).toHaveLength(0);
  });
});

describe('audiences', () => {
  it('consent is always in the filter, whatever else is chosen', () => {
    expect(audienceWhere(cleanFilter({}))).toEqual({ marketingConsent: true });
    const w = audienceWhere(cleanFilter({ pipeline: 'customer', projects: ['Harmonia'], channels: ['Facebook'], createdWithinDays: 30, marketingConsent: false }), 0);
    expect(w).toMatchObject({ marketingConsent: true, primaryType: 'customer', interestedProjects: { hasSome: ['Harmonia'] }, onlineChannel: { in: ['facebook'] } });
  });

  it('a row is two hashes; nothing to match on is no row', () => {
    expect(audienceRow({ email: 'A@b.co', phone: null, mobile: '0812345678' })).toEqual([sha256('a@b.co'), sha256('66812345678')]);
    expect(audienceRow({ email: null, phone: null, mobile: null })).toBeNull();
    expect(batches([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
    expect(cleanLookalike({ country: 'th', ratio: 0.01 })).toEqual({ country: 'TH', ratio: 0.01 });
    expect(cleanLookalike({ country: 'TH', ratio: 0.5 })).toBeNull();
  });

  it('a manager sends it: created once, then its members are REPLACED with consenting customers only', async () => {
    const rows: any[] = [];
    const prisma: any = {
      metaAudience: {
        findUnique: async () => rows[0],
        update: async ({ data }: any) => Object.assign(rows[0], data),
      },
      customerLead: { findMany: jest.fn(async () => [{ email: 'a@b.co', phone: null, mobile: null }, { email: 'A@B.CO ', phone: null, mobile: null }]) },
    };
    rows.push({ id: 'a1', name: 'Harmonia buyers', accountId: '555', kind: 'customer_list', filter: {}, metaAudienceId: null, syncs: 0 });
    const writes: any[] = [];
    const pub: any = { write: jest.fn(async (_t: string, key: string, step: string, path: string, params: any) => { writes.push({ key, step, path, params }); return step === 'audience' ? 'AUD1' : '1'; }) };
    const svc = new MetaAudienceService(prisma, { log: jest.fn() } as any, { systemToken: async () => 'SYS' } as any, pub);
    const mkt = { id: 'k', role: 'marketing', activeRole: 'marketing' } as any;
    await expect(svc.sync(mkt, 'a1')).rejects.toThrow(/manager/);
    const r = await svc.sync({ id: 'm', role: 'manager', activeRole: 'manager' } as any, 'a1');
    expect(prisma.customerLead.findMany.mock.calls[0][0].where).toMatchObject({ marketingConsent: true });
    expect(writes.map((w) => [w.step, w.path])).toEqual([['audience', '/act_555/customaudiences'], ['audience_users', '/AUD1/usersreplace']]);
    expect(JSON.parse(writes[1].params.payload)).toEqual({ schema: ['EMAIL', 'PHONE'], data: [[sha256('a@b.co'), '']] }); // the two spellings are one person
    expect(r).toMatchObject({ sent: 1, metaAudienceId: 'AUD1' });
  });
});

describe('consent is set only through its own route', () => {
  it('the general customer update cannot change it (protected fields)', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'src', 'customer-lead', 'customer-lead.service.ts'), 'utf8').replace(/\r\n/g, '\n');
    const block = src.slice(src.indexOf('PROTECTED_FIELDS = ['), src.indexOf('];', src.indexOf('PROTECTED_FIELDS = [')));
    for (const f of ['marketingConsent', 'marketingConsentAt', 'marketingConsentById']) expect(block).toContain(`'${f}'`);
    expect(src).toContain('async setMarketingConsent(id: string, consent: unknown, user?: EditUser) {');
    expect(src).toMatch(/setMarketingConsent[\s\S]{0,200}await this\.assertLeadAccess\(id, user\);/);
  });
});
