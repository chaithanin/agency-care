import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { AgencyService } from '../../src/agency/agency.service';
import { AgencyController } from '../../src/agency/agency.controller';
import { CustomersBroughtService } from '../../src/agency/customers-brought.service';
import {
  ANOTHER_SELLERS_CUSTOMER, agencyPhoneKeys, broughtAppointments, buildCustomersBrought, furthestStageOf, mergeRecords,
  type MergeRecord,
} from '../../src/agency/customers-brought.rules';
import { phoneKeys } from '../../src/calling/agency-phone-match.rules';
import { CustomerSightService, NOT_YOUR_AGENCY, type Sight } from '../../src/common/customer-sight';
import { WorkVisibilityService } from '../../src/common/work-visibility';
import { ROLES_KEY } from '../../src/auth/guards';

/**
 * "Customers Brought" on the agency page (owner, 2026-12-10): one row per customer the agency has
 * brought us, from its leads, office visits, appointments and deals.
 *
 *  - the merge: an arrival's appointment and visit, then the lead id, then the phone - never the name
 *  - the privacy: another seller's customer is a name and dates, no phone and no link
 *  - the access: whoever may open the agency, by the same check every `:id` route makes
 *  - the totals, counted by the agency page's own rules
 */

// ── the merge, on its own ───────────────────────────────────────────────────

const rec = (kind: MergeRecord['kind'], id: string, leadId: string | null, phones: string[] = [], appointmentId?: string): MergeRecord => ({
  kind, id, leadId, keys: phones.flatMap((p) => phoneKeys(p)), visit: appointmentId ? { appointmentId } : undefined,
});
/** The groups as sorted id lists, so a test reads which records ended up together. */
const grouped = (recs: MergeRecord[]) =>
  mergeRecords(recs).map((g) => g.map((i) => recs[i].id).sort().join('+')).sort();

describe('mergeRecords - lead id, then phone, never the name', () => {
  it('joins every record that carries the same lead id', () => {
    expect(grouped([rec('lead', 'L1', 'L1'), rec('office_visit', 'v1', 'L1'), rec('deal', 'd1', 'L1'), rec('deal', 'd2', 'L2')]))
      .toEqual(['L1+d1+v1', 'd2']);
  });

  it('joins records without a lead to the lead whose number they carry, however the number is written', () => {
    expect(grouped([rec('lead', 'L1', 'L1', ['081-234-5678']), rec('office_visit', 'v1', null, ['+66 81 234 5678'])]))
      .toEqual(['L1+v1']);
  });

  it('joins records without a lead among themselves by a shared number, transitively', () => {
    expect(grouped([
      rec('office_visit', 'v1', null, ['0812345678']),
      rec('deal', 'd1', null, ['0812345678, 0899999999']),
      rec('office_visit', 'v2', null, ['089 999 9999']),
      rec('office_visit', 'v3', null, ['0811111111']),
    ])).toEqual(['d1+v1+v2', 'v3']);
  });

  it('never joins two different leads, even when they share a number', () => {
    expect(grouped([rec('lead', 'L1', 'L1', ['0812345678']), rec('lead', 'L2', 'L2', ['0812345678'])])).toEqual(['L1', 'L2']);
  });

  it('leaves a record on its own when its number belongs to two leads - no guessing which', () => {
    expect(grouped([
      rec('lead', 'L1', 'L1', ['0812345678']), rec('lead', 'L2', 'L2', ['0812345678']), rec('office_visit', 'v1', null, ['0812345678']),
    ])).toEqual(['L1', 'L2', 'v1']);
  });

  it('keeps records with neither a lead nor a number apart - the name is never compared', () => {
    // rec() has no name at all: there is nothing the merge could compare it by
    expect(grouped([rec('office_visit', 'v1', null), rec('office_visit', 'v2', null)])).toEqual(['v1', 'v2']);
  });

  it('joins an appointment and the office visit its arrival made, then follows the lead', () => {
    expect(grouped([rec('appointment', 'a1', 'L1'), rec('office_visit', 'v1', null, [], 'a1'), rec('lead', 'L1', 'L1')]))
      .toEqual(['L1+a1+v1']);
  });

  it('refuses an appointment-visit pair that names two different leads', () => {
    expect(grouped([rec('appointment', 'a1', 'L1'), rec('office_visit', 'v1', 'L2', [], 'a1')])).toEqual(['a1', 'v1']);
  });
});

describe('the pieces of a row', () => {
  const stages = [
    { key: 'open', label: 'Open', sortOrder: 10, isWon: false, isLost: false },
    { key: 'holding_reservation', label: 'Holding / Reservation', sortOrder: 60, isWon: false, isLost: false },
    { key: 'completed', label: 'Closed Deals', sortOrder: 80, isWon: true, isLost: false },
    { key: 'cancelled', label: 'Cancelled', sortOrder: 90, isWon: false, isLost: true },
  ];

  it('the furthest stage is a won one, then the furthest open one, then a lost one', () => {
    expect(furthestStageOf([{ status: 'cancelled' }, { status: 'open' }, { status: 'holding_reservation' }], stages)?.key).toBe('holding_reservation');
    expect(furthestStageOf([{ status: 'holding_reservation' }, { status: 'completed' }], stages)).toMatchObject({ key: 'completed', won: true });
    expect(furthestStageOf([{ status: 'cancelled' }], stages)).toMatchObject({ key: 'cancelled', lost: true });
    expect(furthestStageOf([], stages)).toBeNull();
  });

  it('an attended appointment counts by its own visit\'s answer when it has one, else by its booking', () => {
    const appts = [
      { id: 'a1', status: 'completed', bringsCustomer: 'yes' },
      { id: 'a2', status: 'checked_in', bringsCustomer: 'no' }, // turned up with one
      { id: 'a3', status: 'completed', bringsCustomer: 'yes' }, // turned up without
      { id: 'a4', status: 'cancelled', bringsCustomer: 'yes' }, // never came
    ];
    const visits = new Map([
      ['a2', { agencyId: 'A1', broughtCustomer: 'yes' }],
      ['a3', { agencyId: 'A1', broughtCustomer: 'no' }],
    ]);
    expect(broughtAppointments(appts, visits).map((a) => a.id)).toEqual(['a1', 'a2']);
  });

  it('an agency, staff or agent number is not a customer\'s', () => {
    const keys = agencyPhoneKeys(['02-111-2222', null, '081 000 0001']);
    const out = buildCustomersBrought({
      agencyId: 'A1', leads: [], appointments: [], deals: [], stages, agencyKeys: keys, appointmentIdsWithOfficeVisit: [],
      sight: { all: true }, employeeNames: new Map(), userNames: new Map(),
      visits: [
        { id: 'v1', agencyId: 'A1', broughtCustomer: 'yes', visitAt: '2026-01-01', customerName: 'One', customerPhone: '0810000001' },
        { id: 'v2', agencyId: 'A1', broughtCustomer: 'yes', visitAt: '2026-01-02', customerName: 'Two', customerPhone: '081-000-0001' },
      ],
    });
    // the agent's number joins nothing and is shown as nobody's phone
    expect(out.rows.map((r) => [r.name, r.phone])).toEqual([['Two', null], ['One', null]]);
  });
});

// ── the service, against a small database that applies each query's `where` ──

type Row = Record<string, any>;
const OPS = ['in', 'notIn', 'not', 'equals', 'contains', 'mode', 'hasSome'];

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (cond === undefined) return true;
    if (k === 'AND') return (Array.isArray(cond) ? cond : [cond]).every((w: Row) => matches(row, w));
    if (k === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (typeof cond === 'object' && !(cond instanceof Date)) {
      if ('some' in cond) return ((v ?? []) as Row[]).some((x) => matches(x, cond.some));
      if (Object.keys(cond).some((op) => !OPS.includes(op))) return matches(v ?? {}, cond);
      if ('in' in cond && !(cond.in as unknown[]).includes(v)) return false;
      if ('not' in cond && v === cond.not) return false;
      if ('hasSome' in cond && !((v ?? []) as unknown[]).some((x) => (cond.hasSome as unknown[]).includes(x))) return false;
      return true;
    }
    return v === cond;
  });
}

function fakeDb(tables: Record<string, Row[]>) {
  const project = (r: Row, select?: Row) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k]])) : r);
  const model = (name: string) => {
    const rows = () => tables[name] ?? [];
    return {
      findMany: jest.fn(async (q: Row = {}) => {
        const out = rows().filter((r) => matches(r, q.where));
        return (typeof q.take === 'number' ? out.slice(0, q.take) : out).map((r) => project(r, q.select));
      }),
      findFirst: jest.fn(async (q: Row = {}) => {
        const r = rows().find((x) => matches(x, q.where));
        return r ? project(r, q.select) : null;
      }),
      findUnique: jest.fn(async (q: Row = {}) => {
        const r = rows().find((x) => matches(x, q.where));
        return r ? project(r, q.select) : null;
      }),
    };
  };
  const cache = new Map<string, ReturnType<typeof model>>();
  return new Proxy({} as Row, {
    get: (_t, name: string) => {
      if (name === 'then') return undefined;
      if (!cache.has(name)) cache.set(name, model(name));
      return cache.get(name);
    },
  }) as any;
}

// Ann sells and holds agency A1. Kim sells too, and is on one of A1's deals. Bob holds nothing.
const ANN = { id: 'u-ann', role: 'sales', activeRole: 'sales', employeeId: 'e-ann', name: 'Ann' } as any;
const BOB = { id: 'u-bob', role: 'closer', activeRole: 'closer', employeeId: 'e-bob', name: 'Bob' } as any;
const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager', name: 'Max' } as any;

const visit = (id: string, extra: Row) => ({
  id, agencyId: 'A1', broughtCustomer: 'yes', deletedAt: null, customerName: 'Visitor', customerPhone: null, leadId: null,
  appointmentId: null, saleId: 'u-ann', saleIds: ['u-ann'], closerId: null, createdById: 'u-ann', ...extra,
});
const deal = (id: string, extra: Row) => ({
  id, agencyId: 'A1', deletedAt: null, status: 'open', leadId: null, customerName: null, customerPhone: null, agentPhone: null,
  unitCount: 1, sellingPrice: null, discount: null, dealType: 'sale', rentMonthly: null, rentMonths: null,
  originalCreatedAt: null, stageChangedAt: null, soldAt: null, saleId: 'u-ann', closerId: null, createdById: 'u-ann', ...extra,
});

function world() {
  return fakeDb({
    employee: [
      { id: 'e-ann', userId: 'u-ann', teamId: 't1', name: 'Ann', isActive: true },
      { id: 'e-bob', userId: 'u-bob', teamId: 't1', name: 'Bob', isActive: true },
      { id: 'e-kim', userId: 'u-kim', teamId: 't1', name: 'Kim', isActive: true },
    ],
    user: [{ id: 'u-ann', name: 'Ann' }, { id: 'u-kim', name: 'Kim' }],
    team: [{ id: 't1', leaderId: null, isActive: true }],
    agency: [
      { id: 'A1', name: 'Agency Ann', phone: '02-111-2222', whatsapp: null, assignments: [{ isActive: true, employeeId: 'e-ann' }] },
      { id: 'A2', name: 'Agency Nobody', phone: null, whatsapp: null, assignments: [] },
    ],
    agencyStaff: [{ id: 's1', agencyId: 'A1', phone: '081-000-0001' }],
    dealStage: [
      { key: 'open', label: 'Open', sortOrder: 10, isWon: false, isLost: false },
      { key: 'completed', label: 'Closed Deals', sortOrder: 80, isWon: true, isLost: false },
      { key: 'cancelled', label: 'Cancelled', sortOrder: 90, isWon: false, isLost: true },
    ],
    customerLead: [
      { id: 'L1', name: 'Lena Ann-customer', phone: '0812345678', mobile: null, agencyId: 'A1', ownerIds: ['e-ann'], closerIds: [],
        teamId: null, ownerName: null, primaryType: 'customer', status: 'active', createdAt: new Date('2026-01-10'), originalCreatedAt: null },
      { id: 'L2', name: 'Kai Kim-customer', phone: '0899999999', mobile: null, agencyId: 'A1', ownerIds: ['e-kim'], closerIds: [],
        teamId: null, ownerName: null, primaryType: 'lead', status: 'active', createdAt: new Date('2026-02-01'), originalCreatedAt: null },
    ],
    officeVisit: [
      // Lena again, by her number written another way - no lead on the visit
      visit('V1', { customerName: 'Lena', customerPhone: '+66 81 234 5678', visitAt: new Date('2026-03-01') }),
      // two visitors called Somchai, no lead, no number: two customers, never one by name
      visit('V2', { customerName: 'Somchai', visitAt: new Date('2026-03-02') }),
      visit('V3', { customerName: 'Somchai', visitAt: new Date('2026-03-03'), saleId: 'u-kim', saleIds: ['u-kim'], createdById: 'u-kim' }),
      visit('V4', { broughtCustomer: 'no', visitAt: new Date('2026-03-04') }),
      visit('V5', { deletedAt: new Date('2026-03-06'), visitAt: new Date('2026-03-05') }),
      // a visitor who left the agency staff member's number: shown as nobody's phone
      visit('V6', { customerName: 'Staff-number', customerPhone: '0810000001', visitAt: new Date('2026-03-06') }),
      // the arrival of appointment AP3, which carries the appointment's contact number
      visit('V7', { customerName: 'Walk', customerPhone: '0811111111', appointmentId: 'AP3', visitAt: new Date('2026-03-07') }),
    ],
    appointment: [
      { id: 'AP1', agencyId: 'A1', deletedAt: null, status: 'completed', bringsCustomer: 'yes', leadId: 'L2', customerName: 'Kai',
        startTime: new Date('2026-02-15'), apptDate: new Date('2026-02-15'), saleId: 'u-kim', closerId: null, coSaleIds: [], createdById: 'u-kim' },
      { id: 'AP2', agencyId: 'A1', deletedAt: null, status: 'cancelled', bringsCustomer: 'yes', leadId: null, customerName: 'Never came',
        startTime: new Date('2026-02-16'), apptDate: new Date('2026-02-16'), saleId: 'u-ann', closerId: null, coSaleIds: [], createdById: 'u-ann' },
      { id: 'AP3', agencyId: 'A1', deletedAt: null, status: 'checked_in', bringsCustomer: 'no', leadId: null, customerName: null,
        startTime: new Date('2026-03-07'), apptDate: new Date('2026-03-07'), saleId: 'u-ann', closerId: null, coSaleIds: [], createdById: 'u-ann' },
    ],
    booking: [
      deal('D1', { leadId: 'L1', status: 'completed', unitCount: 2, sellingPrice: 5_000_000, discount: 0, createdAt: new Date('2026-04-01'), soldAt: new Date('2026-04-20') }),
      // Kim's rental deal for Kai, found by his number; the agent's own number is on it too
      deal('D2', { customerPhone: '089-999-9999', agentPhone: '0810000001', status: 'completed', dealType: 'rental', rentMonthly: 30_000, rentMonths: 12,
        createdAt: new Date('2026-02-20'), saleId: 'u-kim', createdById: 'u-kim' }),
      deal('D3', { leadId: 'L1', deletedAt: new Date('2026-04-02'), status: 'completed', unitCount: 9, createdAt: new Date('2026-04-02') }),
      // another agency's deal for Lena, by Kim: not this agency's
      deal('D9', { agencyId: 'A2', leadId: 'L1', status: 'completed', createdAt: new Date('2026-04-03'), saleId: 'u-kim', createdById: 'u-kim' }),
    ],
  });
}

function service(db: any) {
  const agencies = new AgencyService(db, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  return new CustomersBroughtService(db, agencies, new CustomerSightService(db, new WorkVisibilityService(db)));
}

describe('GET /agencies/:id/customers-brought', () => {
  it('is open to whoever may open the agency, and refuses anybody else with the agency 403', async () => {
    const db = world();
    await expect(service(db).forAgency(BOB, 'A1')).rejects.toThrow(new ForbiddenException(NOT_YOUR_AGENCY));
    await expect(service(db).forAgency(ANN, 'A2')).rejects.toThrow(ForbiddenException);
    await expect(service(db).forAgency(ANN, 'A1')).resolves.toBeTruthy();
    await expect(service(db).forAgency(MGR, 'A2')).resolves.toBeTruthy();
  });

  it('is a plain GET with no role list - the agency check is the gate', () => {
    const handler = AgencyController.prototype.customersBroughtList;
    expect(Reflect.getMetadata('path', handler)).toBe(':id/customers-brought');
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toBeUndefined();
  });

  it('one row per customer: by lead, then by number, never by name; latest activity first', async () => {
    const out = await service(world()).forAgency(MGR, 'A1');
    expect(out.rows.map((r) => [r.name, r.sources.join(',')])).toEqual([
      ['Lena Ann-customer', 'lead,office_visit,deal'], // last: D1 sold 2026-04-20
      ['Walk', 'office_visit,appointment'], // V7 + AP3, one arrival
      ['Staff-number', 'office_visit'],
      ['Somchai', 'office_visit'],
      ['Somchai', 'office_visit'],
      ['Kai Kim-customer', 'lead,appointment,deal'], // D2 by his number
    ]);
    const lena = out.rows[0];
    expect(lena).toMatchObject({
      phone: '0812345678', leadId: 'L1', officeVisits: 1, appointments: 0, masked: false,
      firstBroughtAt: new Date('2026-01-10').toISOString(), lastActivityAt: new Date('2026-04-20').toISOString(),
      lead: { primaryType: 'customer', status: 'active', registeredHere: true },
      sellers: [{ employeeId: 'e-ann', name: 'Ann' }], sellerBasis: 'lead_owner',
    });
    expect(lena.deals).toMatchObject({ count: 1, won: 1, wonUnits: 2, salesValue: 5_000_000, rentalValue: 0, furthestStage: { key: 'completed', won: true } });
    // the arrival's number is the appointment's contact, not the customer's
    expect(out.rows[1]).toMatchObject({ phone: null, officeVisits: 1, appointments: 1, leadId: null, sellers: [{ userId: 'u-ann', name: 'Ann' }], sellerBasis: 'visit_sale' });
    expect(out.rows[2].phone).toBeNull();
    const kai = out.rows[5];
    expect(kai.deals).toMatchObject({ count: 1, wonUnits: 1, salesValue: 0, rentalValue: 360_000, rentalDeals: 1 });
    expect(kai.phone).toBe('0899999999');
  });

  it('totals by the agency page\'s own rules, with the basis that says how', async () => {
    const out = await service(world()).forAgency(MGR, 'A1');
    expect(out.totals).toEqual({
      customers: 6,
      leadsRegistered: 2, // = relationship().customersBrought
      officeVisits: 5, // V1 V2 V3 V6 V7 - not the "no" answer, not the deleted one
      appointments: 2, // AP1, AP3 (its visit said yes); not the cancelled AP2
      visits: 6, // AP3 arrived as V7, so it is counted once; AP1 has no visit of its own
      deals: 2, // not the deleted D3, not A2's D9
      wonDeals: 2,
      wonUnits: 3,
      salesValue: 5_000_000,
      rentalValue: 360_000,
      rentalDeals: 1,
      masked: 0,
    });
    expect(out.basis.visits).toMatch(/answered yes/);
    expect(out.basis.customers).toMatch(/Never joined by name alone/);
    expect(out.truncated).toBe(false);
  });

  it('another seller\'s customer: name and dates, no phone, no link, marked', async () => {
    const out = await service(world()).forAgency(ANN, 'A1');
    const kai = out.rows.find((r) => r.name === 'Kai Kim-customer')!;
    expect(kai).toMatchObject({ phone: null, leadId: null, masked: true, maskedLabel: ANOTHER_SELLERS_CUSTOMER });
    expect(kai.firstBroughtAt).toBe(new Date('2026-02-01').toISOString());
    expect(kai.lastActivityAt).toBe(new Date('2026-02-20').toISOString());
    expect(JSON.stringify(kai)).not.toContain('L2');
    expect(JSON.stringify(kai)).not.toContain('9999');

    // her own customer keeps everything
    expect(out.rows.find((r) => r.name === 'Lena Ann-customer')).toMatchObject({ phone: '0812345678', leadId: 'L1', masked: false });
    // without a lead, being on one of its records decides: V2 is Ann's, V3 is Kim's
    const somchai = out.rows.filter((r) => r.name === 'Somchai').map((r) => r.masked).sort();
    expect(somchai).toEqual([false, true]);
    expect(out.totals.masked).toBe(2);
    // the row keys never carry a lead id
    expect(out.rows.every((r) => /^c\d+$/.test(r.key))).toBe(true);
  });

  it('a manager sees every customer in full', async () => {
    const out = await service(world()).forAgency(MGR, 'A1');
    expect(out.rows.every((r) => !r.masked)).toBe(true);
  });
});

describe('rowInSight edge: a seller on the deal sees its customer', () => {
  it('a lead on a deal they are on is theirs to see (dealLeadIds)', () => {
    const sight: Sight = { all: false, employeeIds: ['e-x'], userIds: ['u-x'], teamIds: [], dealLeadIds: ['L9'], dealAgencyIds: [] };
    const out = buildCustomersBrought({
      agencyId: 'A1', visits: [], appointments: [], deals: [], stages: [], agencyKeys: new Set(), appointmentIdsWithOfficeVisit: [],
      sight, employeeNames: new Map(), userNames: new Map(),
      leads: [{ id: 'L9', name: 'Nine', phone: '0812345678', agencyId: 'A1', ownerIds: ['e-other'], createdAt: '2026-01-01' }],
    });
    expect(out.rows[0]).toMatchObject({ masked: false, leadId: 'L9', phone: '0812345678' });
  });
});
