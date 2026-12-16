import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';
import { readLeadGaps } from '../../src/customer-lead/lead-details.reader';
import { appointmentsAround, dayBefore, readAssigned } from '../../src/common/lead-brief';
import { bangkokToday } from '../../src/common/day-range';
import { blanksToFill, customerFromZoho, phonesToKeep } from '../../src/integrations/zoho/zoho-import.rules';
import type { Sight } from '../../src/common/customer-sight';

/**
 * Lead Registration, the owner's feedback of 2026-12-15:
 *   #10  phone, email and nationality missing: the Zoho import keeps every number Zoho has, and the list
 *        shows what the customer page finds elsewhere, read for a whole page at once;
 *   #35  more on each lead: the seller's report, the deal, yesterday's and today's appointments, read
 *        with the viewer's own sight;
 *   #36  the Manual mark says who gave the seller, from the History rows; nothing when there are none.
 */

const at = (s: string) => new Date(s);

/**
 * A Prisma stand-in for the list and its readers: every table answers from `rows`, filtered by the
 * id-like keys of the question (`in` or one value), `kind`, and an `OR` of those. Unknown keys pass.
 */
function fakeDb(rows: Record<string, any[]>, over: Record<string, any> = {}) {
  const asked: { table: string; op: string; args: any }[] = [];
  const KEYS = ['id', 'customerLeadId', 'leadId', 'kind', 'leadgenId', 'entityId'];
  const fits = (v: any, cond: any) => (cond && typeof cond === 'object' && Array.isArray(cond.in) ? cond.in.includes(v) : v === cond);
  const match = (r: any, w: any = {}): boolean => {
    for (const k of KEYS) if (k in w && w[k] !== undefined && !fits(r[k], w[k])) return false;
    return w.OR ? w.OR.some((o: any) => match(r, o)) : true;
  };
  const prisma: any = new Proxy({}, {
    get: (_t, table: string) => {
      if (table in over) return over[table];
      if (typeof table !== 'string' || table.startsWith('$') || table === 'then') return undefined;
      const all = () => rows[table] ?? [];
      return {
        findMany: async (args: any = {}) => { asked.push({ table, op: 'findMany', args }); return all().filter((r) => match(r, args.where)); },
        findUnique: async (args: any) => { asked.push({ table, op: 'findUnique', args }); return all().find((r) => r.id === args.where.id) ?? null; },
        findFirst: async (args: any = {}) => { asked.push({ table, op: 'findFirst', args }); return all().find((r) => match(r, args.where)) ?? null; },
        groupBy: async () => [],
        count: async () => 0,
      };
    },
  });
  return { prisma, asked };
}

// ─── #10 the Zoho import keeps every number ───────────────────────────────────────────────────

describe('#10 the numbers a Zoho record gives a customer', () => {
  it('Phone and a different WhatsApp number: both are kept, Telephone and Mobile', () => {
    expect(phonesToKeep({}, { Phone: '081 111 1111', Whatsapp_Number: '+66 82 222 2222' })).toEqual({ phone: '081 111 1111', mobile: '+66 82 222 2222' });
  });

  it('no Phone: Telephone takes the Facebook form\'s, Mobile the WhatsApp number', () => {
    expect(phonesToKeep({}, { Phone_FB_Profile: '0833333333', Whatsapp_Number: '0844444444' })).toEqual({ phone: '0833333333', mobile: '0844444444' });
  });

  it('Zoho\'s Mobile is Mobile; the others only fill Telephone', () => {
    expect(phonesToKeep({}, { Mobile: '0855555555', Phone_FB_Profile: '0833333333', Whatsapp_Number: '0844444444' }))
      .toEqual({ phone: '0833333333', mobile: '0855555555' });
  });

  it('the same number written two ways is kept once', () => {
    expect(phonesToKeep({}, { Phone: '081 111 1111', Whatsapp_Number: '+66811111111', Phone_FB_Profile: '0811111111' })).toEqual({ phone: '081 111 1111' });
  });

  it('a customer\'s own number is never replaced, and Zoho\'s Phone never goes into Mobile', () => {
    expect(phonesToKeep({ phone: '0899999999' }, { Phone: '0811111111' })).toEqual({});
    expect(phonesToKeep({ phone: '0899999999' }, { Phone: '0811111111', Whatsapp_Number: '0822222222' })).toEqual({ mobile: '0822222222' });
    // the WhatsApp number the customer already has as Telephone is not given again as Mobile
    expect(phonesToKeep({ phone: '+66 82 222 2222' }, { Whatsapp_Number: '0822222222' })).toEqual({});
  });

  it('a new lead and a linked one are filled the same way; a junk Email does not hide the form\'s', () => {
    const d = { id: 'z1', Last_Name: 'Lee', Phone: '0811111111', Whatsapp_Number: '0822222222', Email: 'n/a', Email_FB_Profile: 'ANN@X.CO' };
    const c = customerFromZoho('Leads', d, { ownerIds: [], batchId: 'b', userId: 'u', now: at('2026-12-15T00:00:00Z'), scope: 'operational' });
    expect([c.phone, c.mobile, c.email]).toEqual(['0811111111', '0822222222', 'ann@x.co']);
    expect(blanksToFill({}, d)).toEqual({ email: 'ann@x.co', phone: '0811111111', mobile: '0822222222' });
    expect(blanksToFill({ email: 'own@x.co', phone: '0811111111', mobile: '0800000000' }, d)).toEqual({});
  });

  it('Zoho\'s Country is not written as the nationality (shown as a country instead)', () => {
    expect(blanksToFill({}, { Country: 'Thailand' })).toEqual({});
    const c = customerFromZoho('Leads', { id: 'z2', Country: 'Russia' }, { ownerIds: [], batchId: 'b', userId: 'u', now: at('2026-12-15T00:00:00Z'), scope: 'operational' });
    expect(c).not.toHaveProperty('nationality');
  });
});

// ─── #10 what is found elsewhere, for a page of leads ─────────────────────────────────────────

describe('#10 the phone, email and country found elsewhere, for a whole page', () => {
  const lead = (id: string, p: Record<string, unknown> = {}) => ({ id, phone: null, mobile: null, email: null, nationality: null, ...p });
  const rows = {
    customerRecord: [
      { customerLeadId: 'a', kind: 'attribution', data: { source: 'meta', platform: 'instagram' } },
      { customerLeadId: 'b', kind: 'attribution', data: { source: 'zoho', socialLeadId: '9002' } },
      { customerLeadId: 'b', kind: 'zoho_place', data: { country: 'Russia' } },
    ],
    metaLeadEvent: [
      { customerLeadId: 'a', leadgenId: '1', answers: { phone_number: '+66 81 000 0001' }, platform: 'instagram' },
      // a form that names no customer: found by the Social Lead ID Zoho kept on `b`
      { customerLeadId: null, leadgenId: '9002', answers: { phone_number: '0810000002', email: 'B@X.CO' }, platform: 'facebook' },
    ],
    waMessage: [{ customerLeadId: 'c', waId: '66810000003' }],
    respondIoContactLink: [],
  };

  it('each lead gets its own, from one set of questions', async () => {
    const { prisma } = fakeDb(rows);
    const g = await readLeadGaps(prisma, [lead('a', { nationality: 'Thai' }), lead('b'), lead('c', { email: 'c@x.co' }), lead('d', { phone: '1', email: 'd@x.co', nationality: 'Lao' })]);
    expect(g.contactFallbacks!.get('a')).toEqual([{ kind: 'phone', value: '+66 81 000 0001', from: 'Instagram lead form' }]);
    expect(g.contactFallbacks!.get('b')).toEqual([
      { kind: 'phone', value: '0810000002', from: 'Facebook lead form' },
      { kind: 'email', value: 'b@x.co', from: 'Facebook lead form' },
    ]);
    // `c` has its own email: only a phone is looked for
    expect(g.contactFallbacks!.get('c')).toEqual([{ kind: 'phone', value: '+66810000003', from: 'WhatsApp' }]);
    expect(g.contactFallbacks!.get('d')).toEqual([]);
    expect(g.countryHints!.get('b')).toEqual({ country: 'Russia', from: 'Zoho' });
    // a recorded nationality is never covered by a country
    expect(g.countryHints!.get('a')).toBeNull();
  });

  it('the same number of questions for 2 leads as for 40 (never one per lead)', async () => {
    const few = fakeDb(rows);
    const many = fakeDb(rows);
    await readLeadGaps(few.prisma, [lead('a'), lead('b')]);
    await readLeadGaps(many.prisma, Array.from({ length: 40 }, (_, i) => lead(`x${i}`)));
    expect(many.asked.length).toBe(few.asked.length);
    expect(many.asked.length).toBeLessThanOrEqual(6);
  });

  it('nothing is asked when every lead has its phone, email and nationality; nothing is ever written', async () => {
    const { prisma, asked } = fakeDb(rows);
    await readLeadGaps(prisma, [lead('d', { mobile: '1', email: 'd@x.co', nationality: 'Lao' })]);
    // only their further numbers (#11, customer-phones.spec.ts): a lead with a Telephone may have more
    expect(asked.map((a) => a.table)).toEqual(['customerPhone']);
    const all = fakeDb(rows);
    await readLeadGaps(all.prisma, [lead('a'), lead('b')]);
    expect(all.asked.every((a) => a.op.startsWith('find'))).toBe(true);
  });

  it('a part that cannot be read is null; the other still comes', async () => {
    const { prisma } = fakeDb(rows, { metaLeadEvent: { findMany: async () => { throw new Error('pool'); } } });
    const g = await readLeadGaps(prisma, [lead('b')]);
    expect(g.contactFallbacks).toBeNull();
    expect(g.countryHints!.get('b')).toEqual({ country: 'Russia', from: 'Zoho' });
  });
});

// ─── #35 yesterday's and today's appointments ─────────────────────────────────────────────────

describe('#35 yesterday\'s and today\'s appointments', () => {
  it('only those two days, oldest first, with what, status and seller', () => {
    const appt = (id: string, day: string, time: string | null, p: Record<string, unknown> = {}) => ({
      id, apptDate: at(`${day}T00:00:00Z`), startTime: time ? at(`${day}T${time}:00Z`) : null, status: 'confirmed', ...p,
    });
    const out = appointmentsAround([
      appt('today-late', '2026-12-15', '09:00', { sale: { name: 'Kim' } }),
      appt('last-week', '2026-12-08', '03:00'),
      appt('yesterday', '2026-12-14', '03:00', { status: 'completed' }),
      appt('tomorrow', '2026-12-16', '03:00'),
      appt('today-early', '2026-12-15', '02:00'),
    ], '2026-12-15');
    expect(out.map((a) => a.id)).toEqual(['yesterday', 'today-early', 'today-late']);
    expect(out[2]).toMatchObject({ date: '2026-12-15', time: '16:00', status: 'confirmed', what: 'Appointment', who: 'Kim' });
    expect(dayBefore('2026-03-01')).toBe('2026-02-28');
  });
});

// ─── the list: every row carries them ─────────────────────────────────────────────────────────

describe('the Lead Registration list carries them on each row', () => {
  const today = bangkokToday();
  const lead = (id: string, p: Record<string, unknown>) => ({
    id, name: id, phone: null, mobile: null, email: null, nationality: null, ownerIds: [], closerIds: [], ownerName: null, teamId: null,
    status: 'active', dealStages: [], nextFollowUpAt: null, lastContactedAt: null, firstContactedAt: null, ongoingAppointments: 0,
    ongoingDealsClosed: 0, quotationStatus: 'none', salesOrderStatus: 'none', primaryType: 'lead', note: null, qualPurpose: null,
    createdAt: at('2026-12-10T00:00:00Z'), updatedAt: at('2026-12-12T00:00:00Z'), agencyId: null, originalCreatedAt: null, dataSource: 'system', ...p,
  });
  const tables = (leads: any[]) => ({
    customerLead: leads,
    employee: [{ id: 'e1', name: 'Osman', code: 'Osman', userId: 'u1' }, { id: 'e2', name: 'Nicky', code: 'NK', userId: 'u2' }],
    user: [{ id: 'u1', name: 'Osman' }, { id: 'u3', name: 'Nina' }],
    customerRecord: [
      { customerLeadId: 'mine', kind: 'zoho_place', data: { country: 'Thailand' } },
      { customerLeadId: 'mine', kind: 'contact_log', data: { method: 'call', note: 'Wants a sea view' }, createdById: 'u1', createdAt: at('2026-12-11T06:00:00Z') },
      { customerLeadId: 'other', kind: 'contact_log', data: { method: 'call', note: 'Private to Nicky' }, createdById: 'u2', createdAt: at('2026-12-11T06:00:00Z') },
    ],
    metaLeadEvent: [{ customerLeadId: 'mine', leadgenId: '1', answers: { phone_number: '0810000001' }, platform: 'facebook' }],
    appointment: [
      { id: 'ap1', leadId: 'mine', apptDate: at(`${today}T00:00:00Z`), startTime: at(`${today}T07:00:00Z`), status: 'confirmed', meetingMode: null, purposes: [], checkInAt: null, sale: { name: 'Osman' }, report: null },
      { id: 'ap2', leadId: 'mine', apptDate: at('2020-01-01T00:00:00Z'), startTime: null, status: 'completed', meetingMode: null, purposes: [], checkInAt: null, sale: null, report: null },
      { id: 'ap3', leadId: 'other', apptDate: at(`${dayBefore(today)}T00:00:00Z`), startTime: null, status: 'confirmed', meetingMode: null, purposes: [], checkInAt: null, sale: null, report: null },
    ],
    auditLog: [
      { entity: 'customer_lead', entityId: 'mine', action: 'assign', userId: 'u3', metadata: { sales: '— → Osman' }, createdAt: at('2026-12-10T03:00:00Z') },
    ],
  });
  const svc = (prisma: any) => new CustomerLeadService(prisma, {} as any, { log: jest.fn() } as any, {} as any, {} as any);
  const seller: Sight = { all: false, employeeIds: ['e1'], userIds: ['u1'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] };
  const rows = [lead('mine', { ownerIds: ['e1'], ownerName: 'Osman' }), lead('other', { ownerIds: ['e2'], ownerName: 'Nicky' })];

  it('#10 the phone and country found elsewhere, beside the customer\'s own fields', async () => {
    const r: any = await svc(fakeDb(tables(rows)).prisma).list({ primaryType: 'lead' });
    const mine = r.items.find((i: any) => i.id === 'mine');
    expect(mine.contactFallbacks).toEqual([{ kind: 'phone', value: '0810000001', from: 'Facebook lead form' }]);
    expect(mine.countryHint).toEqual({ country: 'Thailand', from: 'Zoho' });
    expect(mine.phone).toBeNull(); // the customer's own field is left as it is
  });

  it('#35 the seller\'s report and yesterday\'s / today\'s appointments, in the brief', async () => {
    const r: any = await svc(fakeDb(tables(rows)).prisma).list({ primaryType: 'lead' });
    const mine = r.items.find((i: any) => i.id === 'mine');
    expect(mine.brief.restricted).toBe(false);
    expect(mine.brief.discussed[0]).toMatchObject({ how: 'Phone call', by: 'Osman', text: 'Wants a sea view' });
    expect(mine.brief.appointments).toEqual([{ id: 'ap1', date: today, time: '14:00', status: 'confirmed', what: 'Appointment', who: 'Osman' }]);
  });

  it('#35 the brief keeps the viewer\'s sight: a customer outside it is kept back, and the list itself asks with the sight', async () => {
    const { prisma, asked } = fakeDb(tables(rows));
    const r: any = await svc(prisma).list({ primaryType: 'lead', sight: seller, viewerId: 'u1' });
    // the list's own question carries the sight (the stand-in answers both rows regardless)
    const scan = asked.find((a) => a.table === 'customerLead' && a.args.select)!;
    expect(JSON.stringify(scan.args.where.AND)).toContain('"hasSome":["e1"]');
    const other = r.items.find((i: any) => i.id === 'other');
    expect(other.brief).toMatchObject({ restricted: true, discussed: [], appointments: [], deal: null });
    expect(JSON.stringify(other.brief)).not.toContain('Private to Nicky');
    expect(r.items.find((i: any) => i.id === 'mine').brief.restricted).toBe(false);
  });

  it('#36 Manual says who gave the seller, from the History row; no row, no mark (never a guess)', async () => {
    const r: any = await svc(fakeDb(tables(rows)).prisma).list({ primaryType: 'lead' });
    expect(r.items.find((i: any) => i.id === 'mine')).toMatchObject({ assignedHow: 'by_person', assignedByName: 'Nina', assignedAt: '2026-12-10T03:00:00.000Z' });
    // `other` has a seller and no History row: it says nothing about how, and names nobody
    const other = r.items.find((i: any) => i.id === 'other');
    expect(other.assignedHow).toBe('not_recorded');
    expect(other.assignedByName ?? null).toBeNull();
    const direct = await readAssigned(fakeDb(tables(rows)).prisma, rows);
    expect(direct.get('other')).toEqual({ how: 'not_recorded', by: null, at: null });
  });

  it('#36 and the rest are read for the page at once: the same questions for 2 rows as for 30', async () => {
    const two = fakeDb(tables(rows));
    const thirty = fakeDb(tables([...rows, ...Array.from({ length: 28 }, (_, i) => lead(`l${i}`, { ownerIds: [i % 2 ? 'e1' : 'e2'] }))]));
    await svc(two.prisma).list({ primaryType: 'lead', limit: '50' });
    await svc(thirty.prisma).list({ primaryType: 'lead', limit: '50' });
    const count = (asked: { table: string }[], t: string) => asked.filter((a) => a.table === t).length;
    for (const t of ['auditLog', 'user', 'customerRecord', 'metaLeadEvent', 'appointment']) {
      expect([t, count(thirty.asked, t)]).toEqual([t, count(two.asked, t)]);
    }
    expect(thirty.asked.length).toBe(two.asked.length);
  });

  it('a part that cannot be read is left out, and the list still loads', async () => {
    const broken = { findMany: async () => { throw new Error('pool'); } };
    const r: any = await svc(fakeDb(tables(rows), { appointment: broken, metaLeadEvent: broken }).prisma).list({ primaryType: 'lead' });
    expect(r.items).toHaveLength(2);
    expect(r.items.every((i: any) => i.brief === undefined && i.contactFallbacks === undefined)).toBe(true);
    expect(r.items.find((i: any) => i.id === 'mine').countryHint).toEqual({ country: 'Thailand', from: 'Zoho' });
  });
});
