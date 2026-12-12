import { CustomerLeadService, sortValue } from '../../src/customer-lead/customer-lead.service';
import { READS_EVERYTHING, contactBy, readAssigned, readLeadBriefs } from '../../src/common/lead-brief';
import {
  contactFallbacksOf, countryHintOf, formPlatformOf, leadAdIdsOf, waIdsOf,
} from '../../src/customer-lead/lead-details.rules';

/**
 * Lead Registration details (Nina, 2026-12-12; the owner approved the approach):
 *   - the list says when a lead arrived (with the time) and how its seller was given (Auto / Manual / Registered);
 *   - the customer page shows the phone and email found elsewhere when the customer's own are blank, the
 *     country somebody knows when no nationality is, the newest contact of any kind, and whether anybody
 *     contacted the customer, with the reports.
 */

const at = (s: string) => new Date(s);

/** A Prisma stand-in: each table answers from `rows`, filtered by `kind` when the question names one. */
function fakePrisma(rows: Record<string, any[]>, over: Record<string, any> = {}) {
  const asked: { table: string; op: string; args: any }[] = [];
  const kindOk = (r: any, kind: any) => kind === undefined || (typeof kind === 'string' ? r.kind === kind : (kind.in ?? []).includes(r.kind));
  const prisma = new Proxy({}, {
    get: (_t, table: string) => {
      if (table in over) return over[table];
      const all = () => rows[table] ?? [];
      return {
        findMany: async (args: any = {}) => { asked.push({ table, op: 'findMany', args }); return all().filter((r) => kindOk(r, args.where?.kind)); },
        findUnique: async (args: any) => { asked.push({ table, op: 'findUnique', args }); return all().find((r) => r.id === args.where.id) ?? null; },
        findFirst: async (args: any) => { asked.push({ table, op: 'findFirst', args }); return all()[0] ?? null; },
        groupBy: async () => [],
      };
    },
  });
  return { prisma: prisma as any, asked };
}

// ─── how the seller was given, for a page of the list ─────────────────────────────────────────

describe('how each seller on the page was given', () => {
  const employees = [{ id: 'e1', name: 'Osman', code: 'Osman' }, { id: 'e2', name: 'Nicky', code: 'NK' }];
  const users = [{ id: 'u1', name: 'Nina' }, { id: 'u2', name: 'Kim' }];
  const audit = [
    { entityId: 'l2', action: 'assign', userId: 'u1', metadata: { sales: 'Osman → Nicky' }, createdAt: at('2026-12-10T03:00:00Z') },
    { entityId: 'l3', action: 'create', userId: 'u2', metadata: {}, createdAt: at('2026-12-09T03:00:00Z') },
    { entityId: 'l5', action: 'assign', userId: null, metadata: { sales: '— → Nicky', rule: 'Russian-speaking' }, createdAt: at('2026-12-11T03:00:00Z') },
  ];
  const leads = [
    { id: 'l1', ownerIds: ['e1'], ownerName: null, dataSource: 'zoho_import' },
    { id: 'l2', ownerIds: ['e2'], ownerName: null, dataSource: 'system' },
    { id: 'l3', ownerIds: ['e2'], ownerName: null, dataSource: 'system' },
    { id: 'l4', ownerIds: [], ownerName: null, dataSource: 'system' },
    { id: 'l5', ownerIds: ['e2'], ownerName: null, dataSource: 'meta_lead_ads' },
  ];

  it('Auto from Zoho or the online rules, Manual by a person, Registered by whoever registered, nothing without a seller', async () => {
    const { prisma } = fakePrisma({
      auditLog: audit, employee: employees, user: users,
      customerRecord: [{ customerLeadId: 'l1', kind: 'zoho_owner', data: { name: 'Moonoy Admin' } }],
    });
    const m = await readAssigned(prisma, leads);
    expect(m.get('l1')).toMatchObject({ how: 'automatic', by: 'Zoho' });
    expect(m.get('l2')).toMatchObject({ how: 'by_person', by: 'Nina', at: '2026-12-10T03:00:00.000Z' });
    expect(m.get('l3')).toMatchObject({ how: 'registration', by: 'Kim' });
    expect(m.get('l4')).toMatchObject({ how: 'nobody' });
    expect(m.get('l5')).toMatchObject({ how: 'automatic', by: null, rule: 'Russian-speaking' });
  });

  it('asks four questions for the whole page, however many rows it has (never one per row)', async () => {
    const one = fakePrisma({ auditLog: audit, employee: employees, user: users });
    const many = fakePrisma({ auditLog: audit, employee: employees, user: users });
    await readAssigned(one.prisma, leads.slice(0, 1).map((l) => ({ ...l, dataSource: 'system' })).concat([{ ...leads[1] }]));
    await readAssigned(many.prisma, Array.from({ length: 50 }, (_, i) => ({ ...leads[i % 5], id: `x${i}` })));
    expect(many.asked.length).toBeLessThanOrEqual(4);
    expect(many.asked.length).toBe(one.asked.length);
  });

  it('reads nothing for an empty page', async () => {
    const { prisma, asked } = fakePrisma({});
    expect((await readAssigned(prisma, [])).size).toBe(0);
    expect(asked).toHaveLength(0);
  });
});

// ─── the list ─────────────────────────────────────────────────────────────────────────────────

describe('the Lead Registration list', () => {
  const lead = (id: string, p: Record<string, unknown>) => ({
    id, name: id, ownerIds: [], ownerName: null, status: 'active', dealStages: [], nextFollowUpAt: null, lastContactedAt: null,
    ongoingAppointments: 0, ongoingDealsClosed: 0, quotationStatus: 'none', salesOrderStatus: 'none',
    updatedAt: at('2026-12-12T00:00:00Z'), agencyId: null, originalCreatedAt: null, dataSource: 'system', ...p,
  });
  const rows = [
    lead('zoho-old', { createdAt: at('2026-12-10T00:00:00Z'), originalCreatedAt: at('2026-01-01T00:00:00Z'), dataSource: 'zoho_import', ownerIds: ['e1'] }),
    lead('typed', { createdAt: at('2026-12-05T00:00:00Z') }),
    lead('ads-new', { createdAt: at('2026-12-01T00:00:00Z'), originalCreatedAt: at('2026-12-11T00:00:00Z'), dataSource: 'meta_lead_ads' }),
  ];
  const listPrisma = (over: Record<string, any> = {}) => ({
    customerLead: { findMany: jest.fn(async (args: any) => (args.where?.id?.in ? rows.filter((r) => args.where.id.in.includes(r.id)) : rows)) },
    employee: { findMany: async () => [{ id: 'e1', name: 'Osman', code: 'Osman' }] },
    agency: { findMany: async () => [] },
    customerRecord: { findMany: async () => [{ customerLeadId: 'zoho-old', kind: 'zoho_owner', data: { name: 'Osman' } }], groupBy: async () => [] },
    auditLog: { findMany: async () => [] },
    user: { findMany: async () => [] },
    ...over,
  });
  const svc = (prisma: any) => new CustomerLeadService(prisma, {} as any, { log: jest.fn() } as any, {} as any, {} as any);

  it('sorts the created date on when the lead arrived: the source\'s own time first, else when it was added', async () => {
    const r: any = await svc(listPrisma()).list({ primaryType: 'lead', sort: 'createdAt', dir: 'desc' });
    expect(r.items.map((i: any) => i.id)).toEqual(['ads-new', 'typed', 'zoho-old']);
    const asc: any = await svc(listPrisma()).list({ primaryType: 'lead', sort: 'createdAt', dir: 'asc' });
    expect(asc.items.map((i: any) => i.id)).toEqual(['zoho-old', 'typed', 'ads-new']);
    // the scan carries the arrival time, and every row of the page carries it for the list to show
    const prisma = listPrisma();
    await svc(prisma).list({ primaryType: 'lead' });
    expect(prisma.customerLead.findMany.mock.calls[0][0].select.originalCreatedAt).toBe(true);
    expect(sortValue({ createdAt: 1, originalCreatedAt: null }, 'createdAt')).toBe(1);
    expect(sortValue({ updatedAt: 5, originalCreatedAt: 9 }, 'updatedAt')).toBe(5);
  });

  it('each row says how its seller was given', async () => {
    const r: any = await svc(listPrisma()).list({ primaryType: 'lead' });
    const zoho = r.items.find((i: any) => i.id === 'zoho-old');
    expect(zoho).toMatchObject({ assignedHow: 'automatic', assignedByName: 'Zoho', originalCreatedAt: at('2026-01-01T00:00:00Z') });
    expect(r.items.find((i: any) => i.id === 'typed')).toMatchObject({ assignedHow: 'nobody' });
  });

  it('a failed read leaves the mark out and the list still loads', async () => {
    const r: any = await svc(listPrisma({ auditLog: { findMany: async () => { throw new Error('pool'); } } })).list({ primaryType: 'lead' });
    expect(r.items).toHaveLength(3);
    expect(r.items.every((i: any) => i.assignedHow === undefined)).toBe(true);
  });
});

// ─── the customer page ────────────────────────────────────────────────────────────────────────

describe('the customer page beyond the customer\'s own fields', () => {
  const base = {
    id: 'l1', name: 'Ann Lee', phone: null, mobile: null, email: null, nationality: null, ownerIds: ['e1'], closerIds: [],
    ownerName: null, agencyId: null, agencyName: null, dataSource: 'zoho_import', status: 'active', qualPurpose: null, teamId: null,
    note: null, createdAt: at('2026-12-01T03:00:00Z'), firstContactedAt: null, lastContactedAt: at('2026-12-05T03:00:00Z'), nextFollowUpAt: null,
  };
  const rawContact = [{
    lead_id: 'l1', src: 'whatsapp', at: at('2026-12-09T05:00:00Z'), how: 'whatsapp', by_id: 'u1', by_name: 'Kaew', text: null, parts: null,
    is_contact: true, is_words: false, is_found: false,
  }];
  const pageDb = (p: Record<string, unknown> = {}, rows: Record<string, any[]> = {}, over: Record<string, any> = {}) => fakePrisma({
    customerLead: [{ ...base, ...p }],
    employee: [{ id: 'e1', name: 'Osman', code: 'Osman', userId: 'u9' }],
    customerRecord: [
      { customerLeadId: 'l1', kind: 'attribution', data: { source: 'zoho', socialLeadId: '9002' } },
      { customerLeadId: 'l1', kind: 'zoho_place', data: { country: 'Thailand' } },
      { customerLeadId: 'l1', kind: 'zoho_owner', data: { name: 'Moonoy Admin' } },
    ],
    metaLeadEvent: [{ answers: { full_name: 'Ann Lee', phone_number: '+66 81 234 5678', email: 'ANN@X.CO' }, platform: 'facebook' }],
    respondIoContactLink: [{ contact: { phone: '0812345678', email: null, countryCode: 'TH' } }],
    waMessage: [{ waId: '66899999999' }],
    waMessages: [],
    ...rows,
  }, { $queryRawUnsafe: async () => rawContact, ...over });
  const svc = (prisma: any) => new CustomerLeadService(prisma, {} as any, { log: jest.fn() } as any, {} as any, {} as any);
  const prevHidden = process.env.RESPONDIO_HIDDEN;
  afterEach(() => { if (prevHidden === undefined) delete process.env.RESPONDIO_HIDDEN; else process.env.RESPONDIO_HIDDEN = prevHidden; });

  it('a Zoho lead with no phone or email shows the Facebook form\'s, then WhatsApp\'s, each once and with where from', async () => {
    const { prisma, asked } = pageDb();
    const c: any = await svc(prisma).get('l1');
    expect(c.contactFallbacks).toEqual([
      { kind: 'phone', value: '+66 81 234 5678', from: 'Facebook lead form' },
      { kind: 'email', value: 'ann@x.co', from: 'Facebook lead form' },
      // respond.io's 081 234 5678 is the same number, shown once
      { kind: 'phone', value: '+66899999999', from: 'WhatsApp' },
    ]);
    // the form is found by the customer, and by the Social Lead ID Zoho kept
    const ev = asked.find((a) => a.table === 'metaLeadEvent')!.args.where;
    expect(ev.OR).toEqual([{ customerLeadId: 'l1' }, { leadgenId: { in: ['9002'] } }]);
    // read-only: nothing was written
    expect(asked.some((a) => !['findMany', 'findUnique', 'findFirst'].includes(a.op))).toBe(false);
  });

  it('the country Zoho knows, labelled as a country, when no nationality is recorded; none when one is', async () => {
    expect((await svc(pageDb().prisma).get('l1') as any).countryHint).toEqual({ country: 'Thailand', from: 'Zoho' });
    expect((await svc(pageDb({ nationality: 'Russia' }).prisma).get('l1') as any).countryHint).toBeNull();
  });

  it('Last Contacted is the newest contact of any kind, with its kind and person', async () => {
    const c: any = await svc(pageDb().prisma).get('l1');
    expect(c.lastContact).toEqual({ at: at('2026-12-09T05:00:00Z'), how: 'WhatsApp', by: 'Kaew' });
  });

  it('whether anybody contacted the customer, and the reports, for any lead (not only online ones)', async () => {
    const { prisma } = pageDb({ dataSource: 'system', leadType: 'walk_in' }, {
      customerRecord: [{ customerLeadId: 'l1', kind: 'contact_log', data: { method: 'call', note: 'Wants a sea view' }, createdById: 'u1', createdAt: at('2026-12-07T06:00:00Z') }],
      user: [{ id: 'u1', name: 'Kaew' }],
    });
    const c: any = await svc(prisma).get('l1');
    expect(c.brief).toMatchObject({
      restricted: false,
      contact: { contacted: true, firstAt: '2026-12-05T03:00:00.000Z', lastAt: '2026-12-07T06:00:00.000Z', firstBy: null, lastBy: 'Kaew' },
      discussed: [{ how: 'Phone call', by: 'Kaew', text: 'Wants a sea view' }],
    });
  });

  it('a customer with their own phone and email gets no search for others', async () => {
    const { prisma, asked } = pageDb({ phone: '0811111111', email: 'ann@x.co' });
    const c: any = await svc(prisma).get('l1');
    expect(c.contactFallbacks).toEqual([]);
    expect(asked.some((a) => a.table === 'metaLeadEvent')).toBe(false);
    // with a nationality too, respond.io has nothing to add and is not asked
    const full = pageDb({ phone: '0811111111', email: 'ann@x.co', nationality: 'Thailand' });
    await svc(full.prisma).get('l1');
    expect(full.asked.some((a) => a.table === 'respondIoContactLink')).toBe(false);
  });

  it('a part that cannot be read is null, and the page still loads', async () => {
    const broken = { findMany: async () => { throw new Error('pool'); } };
    const { prisma } = pageDb({}, {}, { metaLeadEvent: broken, $queryRawUnsafe: async () => { throw new Error('pool'); } });
    const c: any = await svc(prisma).get('l1');
    expect(c.name).toBe('Ann Lee');
    expect(c.contactFallbacks).toBeNull();
    expect(c.lastContact).toBeNull();
    expect(c.brief).not.toBeNull();
  });

  it('respond.io hidden: it is not read, and nothing is said to come from it', async () => {
    process.env.RESPONDIO_HIDDEN = 'true';
    const { prisma, asked } = pageDb({}, { metaLeadEvent: [], waMessage: [], customerRecord: [] });
    const c: any = await svc(prisma).get('l1');
    expect(asked.some((a) => a.table === 'respondIoContactLink')).toBe(false);
    expect(c.contactFallbacks).toEqual([]);
    expect(c.countryHint).toBeNull();
  });
});

// ─── the rules ────────────────────────────────────────────────────────────────────────────────

describe('the rules of the customer page', () => {
  it('a phone only when Telephone and Mobile are both blank, an email only when Email is', () => {
    const forms = [{ answers: { phone_number: '0812345678', email: 'a@b.co' }, platform: 'instagram' }];
    expect(contactFallbacksOf({ need: { phone: false, email: true }, forms })).toEqual([{ kind: 'email', value: 'a@b.co', from: 'Instagram lead form' }]);
    expect(contactFallbacksOf({ need: { phone: true, email: false }, forms })).toEqual([{ kind: 'phone', value: '0812345678', from: 'Instagram lead form' }]);
    expect(contactFallbacksOf({ need: { phone: false, email: false }, forms })).toEqual([]);
  });

  it('respond.io and WhatsApp, after the form; answers that are not an object read as none', () => {
    expect(contactFallbacksOf({
      need: { phone: true, email: true }, forms: [{ answers: null }, { answers: ['x'] }],
      respondIo: [{ phone: '+44 7700 900123', email: 'r@x.co' }], waIds: ['66811111111'],
    })).toEqual([
      { kind: 'phone', value: '+44 7700 900123', from: 'respond.io' },
      { kind: 'email', value: 'r@x.co', from: 'respond.io' },
      { kind: 'phone', value: '+66811111111', from: 'WhatsApp' },
    ]);
  });

  it('the Lead Ads ids, the form\'s platform and the WhatsApp ids the records name', () => {
    const records = [
      { kind: 'attribution', data: { source: 'zoho', socialLeadId: '9002' } },
      { kind: 'attribution', data: { source: 'meta', leadgenId: '9100', platform: 'instagram' } },
      { kind: 'attribution', data: { source: 'meta', platform: 'whatsapp', waId: '66812345678' } },
      { kind: 'meta_lead', data: { leadgenId: '9100', answers: {} } },
      { kind: 'attribution', data: { socialLeadId: 'not digits' } },
    ];
    expect(leadAdIdsOf(records)).toEqual(['9002', '9100']);
    expect(formPlatformOf(records)).toBe('instagram');
    expect(waIdsOf(records)).toEqual(['66812345678']);
  });

  it('the country: Zoho\'s, then respond.io\'s by its code; never when a nationality is recorded', () => {
    expect(countryHintOf({ zohoCountry: 'Thailand', respondIoCountryCodes: ['RU'] })).toEqual({ country: 'Thailand', from: 'Zoho' });
    expect(countryHintOf({ respondIoCountryCodes: [null, 'xx1', 'RU'] })).toEqual({ country: 'Russia', from: 'respond.io' });
    expect(countryHintOf({ nationality: 'India', zohoCountry: 'Thailand' })).toBeNull();
    expect(countryHintOf({})).toBeNull();
  });
});

// ─── who contacted the customer ───────────────────────────────────────────────────────────────

describe('who contacted the customer', () => {
  it('is the person on the record of that moment, within two minutes; a bare stamp names nobody', () => {
    const entries = [{ at: at('2026-12-07T06:00:00Z'), by: 'Kaew' }, { at: at('2026-12-07T06:01:30Z'), by: 'Osman' }, { at: null, by: 'Nobody' }];
    expect(contactBy(entries, '2026-12-07T06:01:00.000Z')).toBe('Osman');
    expect(contactBy(entries, '2026-12-07T05:59:00.000Z')).toBe('Kaew');
    expect(contactBy(entries, '2026-12-07T09:00:00.000Z')).toBeNull();
    expect(contactBy(entries, null)).toBeNull();
  });

  it('the brief names who answered on WhatsApp, with no extra question', async () => {
    const { prisma, asked } = fakePrisma({
      customerLead: [{
        id: 'l1', nationality: null, qualPurpose: null, status: 'active', ownerIds: [], closerIds: [], ownerName: null, teamId: null, dataSource: 'system',
        note: null, createdAt: at('2026-12-01T00:00:00Z'), firstContactedAt: null, lastContactedAt: null, nextFollowUpAt: null,
      }],
      waMessage: [{ customerLeadId: 'l1', sentAt: at('2026-12-08T02:00:00Z'), sentById: 'u3' }],
      user: [{ id: 'u3', name: 'Mint' }],
    });
    const b = (await readLeadBriefs(prisma, ['l1'], { seenTasks: {}, reader: READS_EVERYTHING, today: '2026-12-12' })).get('l1')!;
    expect(b.contact).toMatchObject({ contacted: true, lastAt: '2026-12-08T02:00:00.000Z', lastBy: 'Mint', firstBy: 'Mint' });
    expect(asked.find((a) => a.table === 'waMessage')!.args.select.sentById).toBe(true);
  });
});
