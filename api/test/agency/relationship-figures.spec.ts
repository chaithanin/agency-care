import { readFileSync } from 'fs';
import { join } from 'path';
import { AgencyService } from '../../src/agency/agency.service';
import { PHONE_CALLS_BASIS, theyVisitedUsCount } from '../../src/agency/relationship.rules';

/**
 * "History with us" on the agency page (owner, 2026-11-18: "there is missing data"; "add here how
 * many times they visit us, or we visit them, or we call them").
 *
 * Production, agency AG07807587: the card said "They visited us 0" while the same agency's
 * timeline listed 8 office visits; units sold 0 with 2 deals open (true, but it read as missing
 * data); "We visited them" mixed visits and Call / Text activities into one number.
 *
 * These run the real service against a small in-memory database that APPLIES each query's
 * `where` to its rows - so the card and the timeline are compared on the same rows, through the
 * filters the code actually sends, not through numbers a mock was told to return.
 */

type Row = Record<string, any>;

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (cond as Row[]).every((w) => matches(row, w));
    // SQL NOT: never true on a NULL column (common/activity-label keyedAsWhere, 2026-12-27)
    if (k === 'NOT' && cond && !Array.isArray(cond) && Object.keys(cond as Row).length === 1 && !['OR', 'AND', 'NOT'].includes(Object.keys(cond as Row)[0])) {
      const [f] = Object.keys(cond as Row);
      return row[f] !== null && row[f] !== undefined && !matches(row, cond as Row);
    }
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
    if (typeof cond === 'object') {
      // `equals`, case-insensitive when asked (keyedAsWhere, 2026-12-27)
      if ('equals' in (cond as Row)) { const c = cond as Row; return v !== null && v !== undefined && (c.mode === 'insensitive' ? String(v).toLowerCase() === String(c.equals).toLowerCase() : v === c.equals); }
      if ('in' in cond) return (cond.in as unknown[]).includes(v);
      if ('isNot' in cond) return (v ?? null) !== cond.isNot;
      // SQL `NOT IN`: like `<>`, it never matches a NULL.
      if ('notIn' in cond) return v !== null && v !== undefined && !(cond.notIn as unknown[]).includes(v);
      // SQL `<>`: a NULL is never "not X" - physicalVisitWhere adds its own `IS NULL` branch.
      if ('not' in cond) return v !== null && v !== undefined && v !== cond.not;
      return matches(v ?? {}, cond);
    }
    return v === cond;
  });
}

function fakeDb(tables: Record<string, Row[]>) {
  const model = (name: string) => {
    const rows = () => tables[name] ?? [];
    return {
      findMany: jest.fn(async (q: Row = {}) => {
        const out = rows().filter((r) => matches(r, q.where));
        return typeof q.take === 'number' ? out.slice(0, q.take) : out;
      }),
      findFirst: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      findUnique: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      count: jest.fn(async (q: Row = {}) => rows().filter((r) => matches(r, q.where)).length),
      aggregate: jest.fn(async (q: Row = {}) => ({
        _sum: { amount: rows().filter((r) => matches(r, q.where)).reduce((n, r) => n + Number(r.amount ?? 0), 0) || null },
      })),
    };
  };
  const cache = new Map<string, ReturnType<typeof model>>();
  return new Proxy({}, {
    get: (_t, name: string) => {
      if (!cache.has(name)) cache.set(name, model(name));
      return cache.get(name);
    },
  }) as any;
}

const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;

function service(db: unknown) {
  const svc = new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  (svc as unknown as { assertAgencyAccess: () => Promise<void> }).assertAgencyAccess = async () => undefined;
  return svc;
}

const AGENCY = { id: 'ag1', code: 'AG07807587', name: 'Royal Property Pro', createdAt: new Date('2026-01-01'), agreementStartDate: null, agreementExpiry: null };
const STAGES = [
  { key: 'completed', isWon: true, isLost: false },
  { key: 'cancelled', isWon: false, isLost: true },
  { key: 'booking', isWon: false, isLost: false },
  { key: 'reserved', isWon: false, isLost: false },
];

const officeVisit = (id: string, over: Row = {}): Row => ({
  id, agencyId: 'ag1', deletedAt: null, visitAt: new Date('2026-11-01T03:00:00Z'), purpose: 'walk_in',
  customerName: 'Customer', saleId: null, photos: [], status: 'completed', projectId: null, appointmentId: null, ...over,
});
const plan = (id: string, status: string, workflowTemplate: string | null): Row => ({
  id, agencyId: 'ag1', employeeId: 'emp-1', planDate: new Date('2026-11-02'), status, workflowTemplate,
  employee: { name: 'Seller', code: 'S1' }, report: null, checkin: null, workPhotos: [], attendees: [], purpose: [],
});
const deal = (id: string, status: string, over: Row = {}): Row => ({
  id, agencyId: 'ag1', deletedAt: null, status, unitCount: 1, sellingPrice: 0, discount: 0, projectName: 'Sky',
  dealType: 'sale', rentMonthly: null, rentMonths: null, createdAt: new Date('2026-11-03'), ...over,
});

/** The production agency's shape: 8 office visits, 5 plans, 2 open deals, nothing won. */
function productionShaped(extra: Record<string, Row[]> = {}) {
  return fakeDb({
    agency: [AGENCY],
    dealStage: STAGES,
    officeVisit: [
      ...Array.from({ length: 8 }, (_, i) => officeVisit(`ov${i}`)),
      officeVisit('ov-deleted', { deletedAt: new Date('2026-11-05') }), // control: soft-deleted
      officeVisit('ov-other', { agencyId: 'ag2' }),                     // control: another agency
    ],
    visitPlan: [
      plan('p1', 'done', 'routine_visit'),
      plan('p2', 'done', null),               // legacy, no template: still a visit (R2)
      plan('p3', 'done', 'call_appointment'),
      plan('p4', 'done', 'call_appointment'),
      plan('p5', 'pending', 'call_appointment'), // control: not made, not counted
      plan('p7', 'cancelled', 'routine_visit'),  // control
      plan('p6', 'done', 'old_customer'),        // a report without a visit or a call (2026-12-08): neither
    ],
    booking: [
      deal('b1', 'booking', { sellingPrice: 5_000_000, discount: 200_000 }),
      deal('b2', 'reserved', { sellingPrice: 3_000_000 }),
      deal('b-deleted', 'booking', { deletedAt: new Date('2026-11-04'), sellingPrice: 9_000_000 }), // control
      deal('b-lost', 'cancelled', { sellingPrice: 7_000_000 }),                                      // control
    ],
    customerLead: [
      { id: 'l1', agencyId: 'ag1', name: 'Lead 1', createdAt: new Date('2026-10-01'), dealStages: [] },
      { id: 'l2', agencyId: 'ag1', name: 'Lead 2', createdAt: new Date('2026-10-02'), dealStages: [] },
    ],
    auditLog: [
      { entity: 'agency', entityId: 'ag1', action: 'communication', createdAt: new Date('2026-11-06'), metadata: {} },
      { entity: 'agency', entityId: 'ag1', action: 'communication', createdAt: new Date('2026-11-07'), metadata: {} },
      { entity: 'agency', entityId: 'ag2', action: 'communication', createdAt: new Date('2026-11-07'), metadata: {} },
    ],
    ...extra,
  });
}

describe('"They visited us" counts the office visits the timeline lists', () => {
  it('the production case: 8 office visits on the timeline are 8 on the card, not 0', async () => {
    const svc = service(productionShaped());
    const r: any = await svc.relationship(MGR, 'ag1');
    const t: any = await svc.getTimeline('ag1', undefined, MGR);
    const officeEvents = t.events.filter((e: any) => e.type === 'office_visit').length;
    expect(officeEvents).toBe(8);              // deleted and other-agency visits are on neither
    expect(r.theyVisitedUs).toBe(officeEvents); // the two screens agree
    expect(r.theyVisitedUsBreakdown).toEqual({ officeVisits: 8, appointmentsAttended: 0 });
  });

  it('an attended old-form appointment with no office visit counts; one with an office visit counts once', async () => {
    const db = productionShaped({
      // "Customer arrived" on the gallery appointment created the first office visit.
      officeVisit: [
        officeVisit('ov0', { appointmentId: 'a-gallery' }),
        ...Array.from({ length: 7 }, (_, i) => officeVisit(`ov${i + 1}`)),
      ],
      appointment: [
        { id: 'a-legacy', agencyId: 'ag1', deletedAt: null, status: 'completed', apptDate: new Date('2026-10-10'), sale: null },
        { id: 'a-gallery', agencyId: 'ag1', deletedAt: null, status: 'checked_in', apptDate: new Date('2026-10-11'), sale: null },
        { id: 'a-pending', agencyId: 'ag1', deletedAt: null, status: 'pending', apptDate: new Date('2026-12-01'), sale: null },
        { id: 'a-cancel', agencyId: 'ag1', deletedAt: null, status: 'cancelled', apptDate: new Date('2026-10-12'), sale: null },
        { id: 'a-noshow', agencyId: 'ag1', deletedAt: null, status: 'no_show', apptDate: new Date('2026-10-13'), sale: null },
        { id: 'a-deleted', agencyId: 'ag1', deletedAt: new Date('2026-10-14'), status: 'completed', apptDate: new Date('2026-10-14'), sale: null },
      ],
    });

    const r: any = await service(db).relationship(MGR, 'ag1');
    expect(r.theyVisitedUsBreakdown).toEqual({ officeVisits: 8, appointmentsAttended: 1 }); // a-legacy only
    expect(r.theyVisitedUs).toBe(9);
  });

  it('the pure rule ignores office visits with no appointment', () => {
    expect(theyVisitedUsCount({
      officeVisits: 3,
      attendedAppointmentIds: ['a1', 'a2'],
      appointmentIdsWithOfficeVisit: [null, 'a2', null],
    })).toEqual({ total: 4, officeVisits: 3, appointmentsAttended: 1 });
  });
});

describe('"We visited them" is split from the calls we made', () => {
  it('visits and Call / Text are two figures, and together they are every completed plan', async () => {
    const r: any = await service(productionShaped()).relationship(MGR, 'ag1');
    expect(r.visitsWeMade).toBe(2); // routine_visit + legacy null
    expect(r.callsWeMade).toBe(2);  // done call_appointment; the pending one is not a call made
    // Control: every done visit and every done Call / Text is accounted for - nothing dropped.
    expect(r.visitsWeMade + r.callsWeMade).toBe(4);
    // Since phone calls are added (2026-11-18) the plan half is its own line: still every done plan.
    expect(r.visitsWeMade + r.callsWeMadeBreakdown.callTextActivities).toBe(4);
  });

  it('a visit checked in or reported is made, before its last step is saved (2026-12-08)', async () => {
    const r: any = await service(productionShaped({
      visitPlan: [
        { ...plan('v1', 'pending', 'routine_visit'), checkin: { id: 'c' } },
        { ...plan('v2', 'pending', 'routine_visit'), report: { id: 'r' } },
        plan('v3', 'pending', 'routine_visit'),
        { ...plan('v4', 'cancelled', 'routine_visit'), checkin: { id: 'c' } },
        { ...plan('t1', 'pending', 'call_appointment'), communicationType: 'call' },
      ],
    })).relationship(MGR, 'ag1');
    expect(r.visitsWeMade).toBe(2);
    expect(r.callsWeMadeBreakdown.callTextActivities).toBe(1);
  });

  // Moved 2026-11-18 (owner: "Match real phone calls to agencies by phone number"): this pinned
  // `PHONE_CALLS_BASIS` to /not linked/ while call_history.agency_id was set by nothing. Calls are
  // linked by number now (calling/agency-phone-match.rules.ts), so the basis says what IS counted,
  // and the figure is pinned to the linked calls below.
  it('the basis travels with the figure and says which phone calls count and which do not', async () => {
    const r: any = await service(productionShaped()).relationship(MGR, 'ag1');
    expect(r.phoneCallsBasis).toBe(PHONE_CALLS_BASIS);
    expect(PHONE_CALLS_BASIS).toMatch(/outgoing phone calls/);
    expect(PHONE_CALLS_BASIS).toMatch(/on no agency, or on more than one, is not counted/);
  });

  it('real phone calls linked to the agency are added to Call / Text activities, and the two travel apart', async () => {
    const call = (id: string, over: Row = {}): Row => ({
      id, agencyId: 'ag1', direction: 'outbound', status: 'completed', durationSec: 60, ...over,
    });
    const r: any = await service(productionShaped({
      callHistory: [
        call('k1'),
        call('k2', { durationSec: null }),            // a manual entry with no duration: the seller's record
        call('k-ring', { durationSec: 0 }),           // control: rang out, never connected
        call('k-missed', { status: 'missed' }),       // control
        call('k-in', { direction: 'inbound' }),       // control: they called us - not "we made"
        call('k-other', { agencyId: 'ag2' }),         // control: another agency
        call('k-unlinked', { agencyId: null }),       // control: number on no / several agencies
      ],
    })).relationship(MGR, 'ag1');
    expect(r.callsWeMadeBreakdown).toEqual({ callTextActivities: 2, phoneCalls: 2 });
    expect(r.callsWeMade).toBe(4);
    // Control: the visits figure is untouched by phone calls.
    expect(r.visitsWeMade).toBe(2);
  });

  it('chats opened stay their own figure, for this agency only', async () => {
    const r: any = await service(productionShaped()).relationship(MGR, 'ag1');
    expect(r.chatsOpened).toBe(2);
    expect(r.calls).toBe(2); // the old key, kept for existing readers - same number
  });
});

describe('a 0 under units sold travels with the deals still open', () => {
  it('nothing won: units and value are 0, and the 2 open deals and their value are given', async () => {
    const r: any = await service(productionShaped()).relationship(MGR, 'ag1');
    expect(r.unitsSold).toBe(0);
    expect(r.salesValue).toBe(0);
    expect(r.openDeals).toBe(2);              // deleted and lost deals excluded
    expect(r.openValue).toBe(7_800_000);      // (5m - 200k) + 3m
    expect(r.openUnits).toBe(2);
  });

  it('a won deal is a sale, not an open deal', async () => {
    const db = productionShaped({
      booking: [deal('w1', 'completed', { sellingPrice: 4_000_000 }), deal('o1', 'booking', { sellingPrice: 1_000_000 })],
    });
    const r: any = await service(db).relationship(MGR, 'ag1');
    expect(r.unitsSold).toBe(1);
    expect(r.salesValue).toBe(4_000_000);
    expect(r.openDeals).toBe(1);
    expect(r.openValue).toBe(1_000_000);
  });

  it('an open rental is counted as a deal but never added to the open sales value', async () => {
    const db = productionShaped({
      booking: [
        deal('o1', 'booking', { sellingPrice: 2_000_000 }),
        deal('r1', 'booking', { dealType: 'rental', rentMonthly: 30_000, rentMonths: 12 }),
      ],
    });
    const r: any = await service(db).relationship(MGR, 'ag1');
    expect(r.openDeals).toBe(2);
    expect(r.openRentalDeals).toBe(1);
    expect(r.openValue).toBe(2_000_000);
  });
});

describe('one rule for both screens', () => {
  const svc = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.service.ts'), 'utf8');

  it('the timeline and the card read office visits through the same filter', () => {
    expect(svc).toContain('where: officeVisitsOfAgencyWhere(agencyId), orderBy: { visitAt: \'desc\' }, take: 50,');
    expect(svc).toContain('this.prisma.officeVisit.count({ where: officeVisitsOfAgencyWhere(id) })');
  });

  it('visits and calls use the shared reporting definitions (the KPI page’s)', () => {
    expect(svc).toContain('this.prisma.visitPlan.count({ where: { agencyId: id, ...physicalVisitWhere() } })');
    // 2026-12-27: calls / texts are what was keyed as one (a Matrix C tick's plan, a LINE follow-up too)
    expect(svc).toContain('this.prisma.visitPlan.count({ where: { agencyId: id, ...keyedCallTextWhere() } })');
  });
});
