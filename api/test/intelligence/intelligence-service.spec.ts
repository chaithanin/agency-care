import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { IntelligenceService } from '../../src/intelligence/intelligence.service';
import { chartFigureOf, chartNotes } from '../../src/intelligence/intelligence.agency-charts';
import { AGENCY_CHARTS } from '../../src/intelligence/intelligence.contract';
import { FILTER_NOTE, LEGACY_BASIS, agencyTableNote, isAgencyTableNote } from '../../src/intelligence/intelligence.rules';
import { WorkLedgerService } from '../../src/work-ledger/work-ledger.service';
import { BLANK, type WorkItem } from '../../src/work-ledger/work-ledger.rules';
import { MERGED_STAGE } from '../../src/common/report-status-stage';

/**
 * The Management Dashboard end to end on a fake database: every number and the list behind it come
 * from the same records, the reader sees only their own people, and a customer is counted once.
 */

const at = (d: string) => new Date(`${d}T05:00:00.000Z`);
const person = (id: string, teamId: string, position = 'sales') => ({
  id, name: id.toUpperCase(), code: null, position, isActive: true, userId: `u-${id}`, teamId, photoUrl: null, team: { name: `Team ${teamId}` }, user: null,
});
const item = (id: string, kinds: WorkItem['kinds'], people: string[], over: Partial<WorkItem> = {}): WorkItem => {
  const [source, recordId] = id.split(':') as [WorkItem['source'], string];
  return { ...BLANK, id, recordId, source, kinds, date: '2026-12-03', people, agencyId: 'a1', written: null, ...over };
};

const ITEMS: WorkItem[] = [
  item('plan:p1', ['text_agency'], ['anna'], { date: '2026-12-03', written: 'Sent the new price list' }),
  item('phone:c1', ['call_agency'], ['anna'], { date: '2026-12-04' }),
  item('plan:p2', ['visit_agency'], ['anna'], { date: '2026-12-05', reportState: 'missing' }),
  item('office_visit:o1', ['agency_visits_us', 'have_customer'], ['ben'], { date: '2026-12-06', agencyId: 'a2' }),
  item('mango:m1', ['sold'], ['anna'], { date: '2026-12-10', project: 'Unio', room: 'B · 320', value: 3_000_000 }),
  item('plan:p9', ['holding'], ['anna'], { date: '2026-12-11' }),
];

const SOLD_ROOM = {
  id: 'm1', state: 'sold', date: '2026-12-10', project: 'Unio', room: 'B · 320', building: 'B', roomNo: '320', size: 30, type: '1BR', value: 3_000_000,
  userId: 'u-anna', seller: 'Anna', closerUserId: null, closer: null, agencyId: 'a1', agency: 'Siam Homes', customer: 'Somchai', number: 'C-1',
  source: 'mango', bookingId: 'd1', url: null, again: false, units: 1,
};

const LEADS = [
  { id: 'l1', name: 'Somchai Jaidee', firstName: 'Somchai', lastName: 'Jaidee', phone: '0811112222', mobile: null, agencyId: 'a1', ownerIds: ['anna'], closerIds: [],
    teamId: null, primaryType: 'lead', status: 'new', createdAt: at('2026-12-02'), originalCreatedAt: null, interestedProjects: ['Unio'], qualProject: null,
    nextFollowUpAt: null, firstContactedAt: at('2026-12-02'), lastContactedAt: at('2026-12-04'), reportStatus: null },
  // the same customer registered again without the agency: one customer, the agency's
  { id: 'l2', name: 'somchai jaidee', firstName: 'somchai', lastName: 'jaidee', phone: '099-999-2222', mobile: null, agencyId: null, ownerIds: ['anna'], closerIds: [],
    teamId: null, primaryType: 'lead', status: 'new', createdAt: at('2026-12-08'), originalCreatedAt: null, interestedProjects: [], qualProject: null,
    nextFollowUpAt: null, firstContactedAt: null, lastContactedAt: null, reportStatus: null },
  { id: 'l3', name: 'Walk In', firstName: 'Walk', lastName: 'In', phone: '0822223333', mobile: null, agencyId: null, ownerIds: ['ben'], closerIds: [],
    teamId: null, primaryType: 'lead', status: 'new', createdAt: at('2026-12-09'), originalCreatedAt: null, interestedProjects: ['Rich'], qualProject: null,
    nextFollowUpAt: at('2026-12-12'), firstContactedAt: null, lastContactedAt: null, reportStatus: null },
];

const deal = (over: Record<string, unknown>) => ({
  id: 'd', bookingNo: 'BK', status: 'completed', subStatus: null, agencyId: 'a1', agentName: null, customerName: 'Somchai', customerPhone: '0811112222', leadId: null,
  projectName: 'Unio', projectId: null, interestedProjects: [], building: 'B', floor: '3', unit: '320', roomType: '1BR', sellingPrice: 3_000_000, discount: 0,
  unitCount: 1, saleId: 'u-anna', closerId: 'u-cara', createdById: 'u-anna', stageChangedAt: at('2026-12-10'), createdAt: at('2026-11-01'), dealType: 'sale',
  customerSource: null, unitIds: [], unitId: null, rentMonthly: null, rentMonths: null, soldAt: null, contractDate: null, bookingDate: null, expireDate: null,
  viewingDate: null, nextFollowUpAt: null, reportStatus: null, ...over,
});
const WON = deal({ id: 'd1', bookingNo: 'BK-1', leadId: 'l1' });
const HOLD = deal({
  id: 'd2', bookingNo: 'BK-2', status: MERGED_STAGE, subStatus: 'reservation', agencyId: 'a2', saleId: 'u-ben', closerId: null, createdById: 'u-ben',
  sellingPrice: 2_000_000, projectName: 'Rich', expireDate: new Date('2026-12-01T00:00:00.000Z'), customerName: 'Mali',
});

const AGENCIES = [
  { id: 'a1', code: 'A1', name: 'Siam Homes', status: 'active', createdAt: at('2025-01-01'), originalCreatedAt: null, assignments: [{ employeeId: 'anna', role: 'main', assignedAt: at('2025-01-01') }] },
  { id: 'a2', code: 'A2', name: 'Bangkok Realty', status: 'active', createdAt: at('2025-01-01'), originalCreatedAt: null, assignments: [{ employeeId: 'ben', role: 'main', assignedAt: at('2025-01-01') }] },
  { id: 'a3', code: 'A3', name: 'Quiet Estates', status: 'active', createdAt: at('2025-01-01'), originalCreatedAt: null, assignments: [{ employeeId: 'anna', role: 'main', assignedAt: at('2025-01-01') }] },
];

const TASKS = [
  { id: 't1', title: 'Send brochure', status: 'pending', dueDate: new Date('2026-12-05T00:00:00.000Z'), dueTime: null, carryCount: 0, assignedToId: 'anna', assigneeIds: [],
    agencyId: 'a1', customerLeadId: 'l1', customerName: 'Somchai', dealId: null, projectName: 'Unio', unitNo: null, tag: 'follow_up', priority: 'medium', doneAt: null },
  { id: 't2', title: 'Call back', status: 'done', dueDate: new Date('2026-12-10T00:00:00.000Z'), dueTime: null, carryCount: 0, assignedToId: 'ben', assigneeIds: [],
    agencyId: 'a2', customerLeadId: null, customerName: null, dealId: null, projectName: null, unitNo: null, tag: null, priority: 'low', doneAt: at('2026-12-10') },
];

type Where = Record<string, unknown> & { AND?: Where[] };
/** The conditions of a where, with its AND list spread in. */
const flat = (w: Where | undefined): Record<string, unknown> => Object.assign({}, w ?? {}, ...((w?.AND ?? []).map(flat)));

function fakePrisma() {
  const list = (rows: unknown[]) => jest.fn(async () => rows);
  const models: Record<string, Record<string, jest.Mock>> = {
    dealStage: { findMany: jest.fn(async (a?: { where?: { isWon?: boolean } }) => {
      const all = [{ key: 'completed', label: 'Completed', isWon: true, isLost: false }, { key: MERGED_STAGE, label: 'Holding / Reservation', isWon: false, isLost: false }];
      return a?.where?.isWon ? all.filter((s) => s.isWon) : all;
    }) },
    customerLead: {
      findMany: jest.fn(async (a?: { where?: unknown; select?: Record<string, unknown> }) => {
        const w = JSON.stringify(a?.where ?? {});
        if (w.includes('nextFollowUpAt')) return LEADS.filter((l) => l.nextFollowUpAt);
        return LEADS;
      }),
      groupBy: jest.fn(async () => [{ agencyId: 'a1', _max: { createdAt: at('2026-12-02') } }]),
    },
    booking: { findMany: jest.fn(async (a?: { where?: Where }) => {
      const w = flat(a?.where);
      if (w.leadId) return [WON];
      // our deals on the rooms Mango sold (intelligence.service gather)
      if (w.id) return [WON, HOLD].filter((d) => ((w.id as { in?: string[] }).in ?? []).includes(d.id));
      const st = (w.status as { in?: string[] } | undefined)?.in ?? [];
      return [WON, HOLD].filter((d) => st.includes(d.status));
    }) },
    task: { findMany: jest.fn(async (a?: { where?: { id?: unknown } }) => (a?.where?.id ? [] : TASKS)), groupBy: list([{ customerLeadId: 'l1', _count: { _all: 1 } }]) },
    agency: { findMany: jest.fn(async () => AGENCIES) },
    project: { findMany: list([{ id: 'pr1', name: 'Unio', status: 'active' }, { id: 'pr2', name: 'Rich', status: 'active' }]) },
    visitPlan: {
      findMany: list([
        { id: 'p1', communicationType: 'text', communicationPlatform: 'LINE', communicationPlatformOther: null, outcome: 'interested', outcomeNote: 'Wants a visit',
          nextActionType: 'call', nextActionAt: at('2026-12-07'), actionType: null, purpose: [], report: { summary: 'Price list sent', recipientName: 'Khun Nok', purposes: [], nextVisitDate: null, actionPlan: null },
          checkin: null },
        { id: 'p2', communicationType: null, communicationPlatform: null, communicationPlatformOther: null, outcome: null, outcomeNote: null, nextActionType: null,
          nextActionAt: null, actionType: 'visit', purpose: ['relationship'], report: null, checkin: { contactName: 'Khun Nok', contactPosition: 'Owner' } },
      ]),
      groupBy: list([{ agencyId: 'a1', _max: { planDate: new Date('2026-12-05T00:00:00.000Z') } }]),
    },
    callHistory: { findMany: list([{ id: 'c1', leadId: null, summary: 'Asked about Unio', followUp: null, durationSec: 120 }]), groupBy: list([]) },
    agencyActivityMark: { groupBy: list([]) },
    officeVisit: {
      findMany: jest.fn(async (a?: { where?: { leadId?: unknown } }) => (a?.where?.leadId ? [] : [{
        id: 'o1', agencyStaffId: null, saleId: 'u-ben', saleIds: [], interestedProjects: ['Rich'], visitProjectIds: [], projectId: null, discussionTopics: [], result: 'Liked the show unit',
        feedback: null, nextAction: null, nextVisitDate: null, followUpRequired: false, purpose: 'bring_customer', customerPhone: null, unitNo: null, leadId: null,
      }])),
      groupBy: list([{ agencyId: 'a2', _max: { visitAt: at('2026-12-06') } }]),
    },
    appointment: { findMany: list([]), groupBy: list([]) },
    sellerFollowUp: { findMany: list([{ id: 'fu1', originType: 'visit_plan', originId: 'p1', taskId: null, employeeId: 'anna', action: 'call', dueAt: at('2026-12-07'), closedAt: null }]) },
    leadStatusHistory: { findMany: list([]) },
    unit: { findMany: list([]) },
    user: { findMany: list([]) },
    employee: { findMany: list([{ teamId: 't1' }]), findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null) },
    agencyStaff: { findMany: list([]) },
  };
  return new Proxy(models, {
    get: (t, k: string) => t[k] ?? { findMany: list([]), groupBy: list([]), findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null), count: jest.fn(async () => 0) },
  });
}

const PEOPLE = [person('anna', 't1'), person('ben', 't1'), person('cara', 't2', 'closer')];

function setup(level: 'company' | 'team' | 'self' = 'company') {
  const prisma = fakePrisma();
  const ledger = Object.create(WorkLedgerService.prototype) as WorkLedgerService;
  const load = jest.fn(async (q: { from?: string; to?: string }) => ({
    from: q.from, to: q.to, today: '2026-12-24', items: ITEMS.filter((i) => i.date >= (q.from ?? '') && i.date <= (q.to ?? '9999')), people: PEOPLE,
    personOfUser: new Map(PEOPLE.map((p) => [p.userId, p.id])),
    rooms: { mangoOn: true, mangoSyncedAt: null, booking: {}, sold: [SOLD_ROOM], cancelled: [], moves: [], now: [], taken: [], latest: [], mango: [] },
    status: { incomplete: false, missing: [] },
  }));
  (ledger as unknown as { load: unknown }).load = load;
  const visibility = { levelFor: async () => level, teamEmployeeIds: async () => ['anna', 'ben'], employeeIdFor: async () => 'anna' };
  const sight = level === 'company'
    ? { all: true }
    : { all: false, employeeIds: level === 'team' ? ['anna', 'ben'] : ['anna'], userIds: level === 'team' ? ['u-anna', 'u-ben'] : ['u-anna'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] };
  const sights = { sightFor: async () => sight };
  const svc = new IntelligenceService(prisma as never, ledger, visibility as never, sights as never);
  return { svc, prisma, load };
}

const manager = { id: 'u-boss', role: 'manager', activeRole: 'manager' } as never;
const seller = { id: 'u-anna', role: 'sales', activeRole: 'sales' } as never;
const PERIOD = { from: '2026-12-01', to: '2026-12-20' };

describe('Management Dashboard overview (management, whole company)', () => {
  it('counts the work, the customers, the holds and the sales once each', async () => {
    const { svc } = setup();
    const o = await svc.overview(manager, PERIOD);
    expect(o.sees).toBe('company');
    expect(o.range).toMatchObject({ from: '2026-12-01', to: '2026-12-20' });
    const h = o.headline;
    expect(h.communications.value).toBe(2);
    expect(h.calls.value).toBe(1);
    expect(h.texts.value).toBe(1);
    expect(h.visits.value).toBe(1);
    expect(h.visitedUs.value).toBe(1);
    expect(h.agenciesContacted.value).toBe(2);
    // l1 and l2 are one customer (the register form rule), introduced by Siam Homes; l3 is a walk-in
    expect(h.customers.value).toBe(1);
    expect(h.enquiries.value).toBe(2);
    expect(h.conversion).toEqual({ rate: 0.5, customers: 2, bought: 1 });
    // the won deal has no sale date: dated by the day it was marked won
    expect(h.sales).toMatchObject({ value: 1, deals: 1, amount: 3_000_000, avgPrice: 3_000_000 });
    expect(h.mango).toMatchObject({ value: 1, amount: 3_000_000, connected: true });
    expect(h.reservations).toMatchObject({ value: 1, amount: 2_000_000 });
    expect(h.holdings.value).toBe(0);
    expect(h.tasks.overdue.value).toBe(1);
    expect(h.tasks.completed.value).toBe(1);
    expect(o.communication.followUps.overdue.value).toBe(1);
    expect(o.communication.byChannel.find((b) => b.key === 'line')?.value).toBe(1);
    expect(o.communication.byChannel.find((b) => b.key === 'phone')?.value).toBe(1);
    expect(o.journey.cohort).toBe(1);
    expect(o.journey.steps.find((s) => s.step === 'sold')?.value).toBe(1);
    const att = Object.fromEntries(o.attention.map((a) => [a.key, a.count]));
    expect(att).toMatchObject({ tasks_overdue: 1, visits_no_report: 1, holds_expired: 1, customers_follow_up: 1 });
    // Quiet Estates is assigned and was never contacted
    expect(att.agencies_quiet).toBeGreaterThanOrEqual(1);
    const siam = o.agencies.rows.find((r) => r.agencyId === 'a1')!;
    expect(siam).toMatchObject({ customers: 1, sales: 1, salesValue: 3_000_000, communications: 2, meetings: 1, rank: 1, score: expect.any(Number) });
    expect(siam.classes).toContain('top');
    const anna = o.sellers.rows.find((r) => r.sellerId === 'anna')!;
    expect(anna).toMatchObject({ calls: 1, texts: 1, visits: 1, sales: 1, tasksOverdue: 1, agenciesAssigned: 2 });
    // the closer of the won deal is credited too
    expect(o.sellers.rows.find((r) => r.sellerId === 'cara')?.sales).toBe(1);
    expect(o.projects.find((p) => p.project === 'Unio')).toMatchObject({ sales: 1, salesValue: 3_000_000, customers: 1 });
    expect(o.notes.join(' ')).toMatch(/legacy/i);
  });

  it('reads this week and month in a second ledger load when the period does not cover them', async () => {
    const { svc, load } = setup();
    await svc.overview(manager, PERIOD);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('refuses backwards dates and more than 400 days', async () => {
    const { svc } = setup();
    await expect(svc.overview(manager, { from: '2026-12-10', to: '2026-12-01' })).rejects.toThrow(BadRequestException);
    await expect(svc.overview(manager, { from: '2025-01-01', to: '2026-12-01' })).rejects.toThrow(/400 days/);
  });
});

describe('Management Dashboard records', () => {
  it('lists the records a number counted, newest first, with their links', async () => {
    const { svc } = setup();
    const r = await svc.records(manager, { ...PERIOD, figure: 'communications' });
    expect(r.total).toBe(2);
    expect(r.rows.map((x) => x.id)).toEqual(['phone:c1', 'plan:p1']);
    expect(r.rows.every((x) => x.to)).toBe(true);
    expect(r.columns.map((c) => c.key)).toEqual(expect.arrayContaining(['date', 'agency', 'seller', 'channel']));
    const line = await svc.records(manager, { ...PERIOD, figure: 'communications', key: 'line' });
    expect(line.total).toBe(1);
    const sales = await svc.records(manager, { ...PERIOD, figure: 'sales' });
    expect(sales.total).toBe(1);
    expect(sales.rows[0]).toMatchObject({ dealId: 'd1', agencyId: 'a1', to: '/deals?open=d1' });
    expect(sales.totals).toMatchObject({ value: 3_000_000 });
  });

  it('every figure answers, and the filters narrow them', async () => {
    const { svc } = setup();
    for (const figure of ['agencies_contacted', 'calls', 'texts', 'follow_ups', 'visits', 'visited_us', 'customers', 'enquiries', 'reservations', 'holdings',
      'mango_sales', 'tasks', 'journey', 'agencies', 'sellers', 'projects']) {
      const r = await svc.records(manager, { ...PERIOD, figure });
      expect(r.figure).toBe(figure);
      expect(r.counts.length).toBeGreaterThan(20);
    }
    expect((await svc.records(manager, { ...PERIOD, figure: 'visits', key: 'no_report' })).total).toBe(1);
    expect((await svc.records(manager, { ...PERIOD, figure: 'holdings', key: 'expired' })).total).toBe(1);
    expect((await svc.records(manager, { ...PERIOD, figure: 'enquiries', agencyId: 'a2' })).total).toBe(0);
    expect((await svc.records(manager, { ...PERIOD, figure: 'communications', q: 'price list' })).total).toBe(1);
    await expect(svc.records(manager, { ...PERIOD, figure: 'calls', key: 'nonsense' })).rejects.toThrow(BadRequestException);
    await expect(svc.records(manager, { ...PERIOD, figure: 'everything' })).rejects.toThrow(BadRequestException);
  });

  it('a visit purpose bar opens exactly its visits, "Not stated" too', async () => {
    const { svc } = setup();
    const o = await svc.overview(manager, PERIOD);
    expect(o.visits.byPurpose.length).toBeGreaterThan(0);
    for (const b of o.visits.byPurpose) {
      const r = await svc.records(manager, { ...PERIOD, figure: 'visits', key: `purpose:${b.key}` });
      expect(r.total).toBe(b.value);
      expect(r.title).toContain(b.key === 'Not stated' ? 'Purpose not stated' : `Purpose: ${b.key}`);
    }
    expect((await svc.records(manager, { ...PERIOD, figure: 'visits', key: 'purpose:No such purpose' })).total).toBe(0);
    await expect(svc.records(manager, { ...PERIOD, figure: 'visits', key: 'purpose:' })).rejects.toThrow(BadRequestException);
  });

  it('pages by 100 and totals all matches', async () => {
    const { svc } = setup();
    const r = await svc.records(manager, { ...PERIOD, figure: 'communications', skip: '1' });
    expect(r).toMatchObject({ skip: 1, total: 2 });
    expect(r.rows).toHaveLength(1);
  });
});

describe('Management Dashboard sight', () => {
  it('a salesperson sees their own work only', async () => {
    const { svc } = setup('self');
    const o = await svc.overview(seller, PERIOD);
    expect(o.sees).toBe('self');
    // Ben's visit to our office is not Anna's
    expect(o.headline.visitedUs.value).toBe(0);
    expect(o.headline.communications.value).toBe(2);
    expect(o.headline.reservations.value).toBe(0);
    expect(o.sellers.rows.map((r) => r.sellerId)).toEqual(['anna']);
  });

  it('a salesperson asking for someone else is refused, never answered with less', async () => {
    const { svc } = setup('self');
    await expect(svc.overview(seller, { ...PERIOD, sellerId: 'ben' })).rejects.toThrow(ForbiddenException);
  });
});

describe('Management Dashboard export', () => {
  it('one figure as csv, with the dates in the name', async () => {
    const { svc } = setup();
    const f = await svc.exportFile(manager, { ...PERIOD, figure: 'communications', format: 'csv' });
    expect(f.name).toBe('management-communications_2026-12-01_to_2026-12-20.csv');
    expect(String(f.body).split('\r\n')).toHaveLength(3);
  });

  it('the management workbook', async () => {
    const { svc } = setup();
    const f = await svc.exportFile(manager, { ...PERIOD, figure: 'summary', format: 'xlsx' });
    expect(f.name).toBe('management-summary_2026-12-01_to_2026-12-20.xlsx');
    expect(Buffer.isBuffer(f.body)).toBe(true);
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(f.body as Buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Projects', 'Agencies', 'Salespeople', 'Sales by month', 'Holdings']);
    await expect(svc.exportFile(manager, { ...PERIOD, figure: 'summary', format: 'csv' })).rejects.toThrow(BadRequestException);
  });
});

describe('the notes the charts leave out', () => {
  it('the dashboard\'s agency table note, whatever its numbers, and nothing else of it', () => {
    const table = agencyTableNote(200, 307);
    expect(table).toBe('The agency table here shows the first 200 by rank; open it to see all 307.');
    expect(isAgencyTableNote(table)).toBe(true);
    const kept = ['Mango is not connected: the Mango sales figure is 0.', 'Holdings and reservations are what is on the deal board now: the dates do not hide them.'];
    expect(chartNotes([kept[0], table, LEGACY_BASIS, FILTER_NOTE.q, kept[1]])).toEqual(kept);
    // NEGATIVE - another filter's note is kept: it narrows the charts too
    expect(chartNotes([FILTER_NOTE.agencyId])).toEqual([FILTER_NOTE.agencyId]);
  });
});

describe('Agency Report & Score: the charts under Top performers (owner, 2026-12-25)', () => {
  const chart = (a: Awaited<ReturnType<IntelligenceService['agencyCharts']>>, key: string) => a.charts.find((c) => c.key === key)!;
  const bar = (a: Awaited<ReturnType<IntelligenceService['agencyCharts']>>, key: string, barKey: string) => chart(a, key).bars.find((b) => b.key === barKey)!;

  it('has every chart, in order, each a bar per agency or per project', async () => {
    const { svc } = setup();
    const a = await svc.agencyCharts(manager, PERIOD);
    expect(a.charts.map((c) => `${c.key}:${c.by}`)).toEqual([
      'communications:agency', 'visits:agency', 'visited_us:agency', 'customers:agency', 'customers_by_project:project',
      'sales:agency', 'sales_by_project:project', 'holdings:agency', 'holdings_by_project:project',
    ]);
    expect(a.range).toMatchObject({ from: '2026-12-01', to: '2026-12-20' });
  });

  it('says which agency was called or messaged, by which seller, and how many reports are missing', async () => {
    const { svc } = setup();
    const a = await svc.agencyCharts(manager, PERIOD);
    const siam = bar(a, 'communications', 'a1');
    expect(siam).toMatchObject({ label: 'Siam Homes', value: 2, extra: { calls: 1, texts: 1 }, reportsMissing: 0, amount: null, agencies: null });
    expect(siam.sellers).toEqual({ parts: [{ id: 'anna', label: 'ANNA', value: 2, amount: null }], more: null });
    const visit = bar(a, 'visits', 'a1');
    expect(visit).toMatchObject({ value: 1, reportsMissing: 1 });
    expect(chart(a, 'visits').reportsMissing).toBe(1);
    expect(bar(a, 'visited_us', 'a2')).toMatchObject({ label: 'Bangkok Realty', value: 1, reportsMissing: null });
    expect(bar(a, 'visited_us', 'a2').sellers.parts.map((p) => p.id)).toEqual(['ben']);
  });

  it('shows customers by agency and by project, the project bars naming the agencies', async () => {
    const { svc } = setup();
    const a = await svc.agencyCharts(manager, PERIOD);
    expect(bar(a, 'customers', 'a1')).toMatchObject({ value: 1 });
    const unio = bar(a, 'customers_by_project', 'Unio');
    expect(unio).toMatchObject({ label: 'Unio', value: 1 });
    expect(unio.agencies).toEqual({ parts: [{ id: 'a1', label: 'Siam Homes', value: 1, amount: null }], more: null });
  });

  it('shows units sold and the deals on hold with their price, by agency, project and seller', async () => {
    const { svc } = setup();
    const a = await svc.agencyCharts(manager, PERIOD);
    const sold = bar(a, 'sales', 'a1');
    expect(sold).toMatchObject({ value: 1, amount: 3_000_000, extra: { deals: 1 } });
    // the sale person and the closer are both credited, as on the dashboard
    expect(sold.sellers.parts.map((p) => [p.id, p.value, p.amount])).toEqual([['anna', 1, 3_000_000], ['cara', 1, 3_000_000]]);
    expect(chart(a, 'sales')).toMatchObject({ total: 1, amount: 3_000_000, barsTotal: 1 });
    expect(bar(a, 'sales_by_project', 'Unio')).toMatchObject({ value: 1, amount: 3_000_000 });
    // the reservation is on the board now, whatever the dates
    const held = bar(a, 'holdings', 'a2');
    expect(held).toMatchObject({ value: 1, amount: 2_000_000, extra: { holding: 0, reservation: 1 } });
    expect(chart(a, 'holdings')).toMatchObject({ figure: 'holdings', figureKey: 'all' });
    expect(bar(a, 'holdings_by_project', 'Rich').agencies?.parts.map((p) => p.label)).toEqual(['Bangkok Realty']);
  });

  it('every bar opens records that add up to the bar', async () => {
    const { svc } = setup();
    const a = await svc.agencyCharts(manager, PERIOD);
    for (const c of a.charts) {
      for (const b of c.bars) {
        const narrow = c.by === 'agency' ? { agencyId: b.key } : { project: b.key };
        const r = await svc.records(manager, { ...PERIOD, ...narrow, figure: c.figure, ...(c.figureKey ? { key: c.figureKey } : {}) });
        const counted = c.figure === 'sales' ? Number(r.totals.units ?? r.total) : r.total;
        expect([c.key, b.key, counted]).toEqual([c.key, b.key, b.value]);
      }
    }
  });

  it('keeps only the notes that fit Agency Report & Score (owner, 2026-12-26): not the dashboard\'s own', async () => {
    const { svc } = setup();
    const overview = await svc.overview(manager, { ...PERIOD, q: 'siam' });
    expect(overview.notes).toContain(LEGACY_BASIS);
    expect(overview.notes).toContain(FILTER_NOTE.q);
    const a = await svc.agencyCharts(manager, { ...PERIOD, q: 'siam' });
    // the legacy note names this very page, and the page says the keyword itself
    expect(a.notes).not.toContain(LEGACY_BASIS);
    expect(a.notes).not.toContain(FILTER_NOTE.q);
    // every other note of the dashboard is still said
    expect(a.notes).toEqual(chartNotes(overview.notes));
    expect(a.notes.length).toBe(overview.notes.length - 2);
    // the keyword still narrows every chart: only Siam Homes' records mention "siam"
    const agencies = a.charts.filter((c) => c.by === 'agency').flatMap((c) => c.bars.map((b) => b.label));
    expect(agencies.length).toBeGreaterThan(0);
    expect(new Set(agencies)).toEqual(new Set(['Siam Homes']));
  });

  it('finds an agency or project in the charts of its kind, and answers one chart for a box on its own dates (owner, 2026-12-26)', async () => {
    const { svc } = setup();
    const a = await svc.agencyCharts(manager, { ...PERIOD, find: 'agency:a1' });
    expect(chart(a, 'communications').found).toMatchObject({ rank: 1, bar: { key: 'a1', label: 'Siam Homes' } });
    expect(chart(a, 'customers_by_project').found).toBeNull();
    // the lists to find and filter by come with the charts
    expect(a.choices.agencies.map((x) => x.id)).toEqual(expect.arrayContaining(['a1', 'a2']));
    const p = await svc.agencyCharts(manager, { ...PERIOD, find: 'project:unio' });
    expect(chart(p, 'customers_by_project').found?.bar.key).toBe('Unio');
    // one box on its own dates: that chart alone, counted as in the whole answer
    const one = await svc.agencyCharts(manager, { ...PERIOD, find: 'agency:a1', only: 'communications' });
    expect(one.charts.map((c) => c.key)).toEqual(['communications']);
    expect(one.charts[0]).toEqual(chart(a, 'communications'));
  });

  it('NEGATIVE - a wrong find or only is refused before anything is read', async () => {
    const { svc, load } = setup();
    await expect(svc.agencyCharts(manager, { ...PERIOD, find: 'seller:anna' })).rejects.toThrow(BadRequestException);
    await expect(svc.agencyCharts(manager, { ...PERIOD, only: 'calls' })).rejects.toThrow(BadRequestException);
    expect(load).not.toHaveBeenCalled();
  });

  it('a salesperson sees only their own work in the charts', async () => {
    const { svc } = setup('self');
    const a = await svc.agencyCharts(seller, PERIOD);
    expect(a.sees).toBe('self');
    const named = a.charts.flatMap((c) => c.bars.flatMap((b) => b.sellers.parts.map((p) => p.id)));
    expect(named.length).toBeGreaterThan(0);
    expect(named.every((id) => id === 'anna')).toBe(true);
  });

  it('the records: calls and messages without a report, both sides of a hold, and the chat of each record', async () => {
    const { svc } = setup();
    const missing = await svc.records(manager, { ...PERIOD, figure: 'communications', key: 'no_report' });
    expect(missing.total).toBe(0);
    expect(missing.counts).toContain('whose report was due and is still not written');
    expect((await svc.records(manager, { ...PERIOD, figure: 'holdings' })).total).toBe(0);
    const both = await svc.records(manager, { ...PERIOD, figure: 'holdings', key: 'all' });
    expect(both.total).toBe(1);
    expect(both.title).toContain('Holding and reservation');

    const comms = await svc.records(manager, { ...PERIOD, figure: 'communications' });
    const chats = Object.fromEntries(comms.rows.map((r) => [r.id, r.chat]));
    expect(chats['plan:p1']).toEqual({ type: 'visit_plan', id: 'p1' });
    expect(chats['phone:c1']).toBeNull();
    const us = await svc.records(manager, { ...PERIOD, figure: 'visited_us' });
    expect(us.rows[0].chat).toEqual({ type: 'office_visit', id: 'o1' });
    const tasks = await svc.records(manager, { ...PERIOD, figure: 'tasks' });
    expect(tasks.rows.every((r) => r.chat?.type === 'task' && r.chat.id === r.taskId)).toBe(true);
  });
});

describe('units sold: Mango\'s rooms and the won deals Mango does not have (owner, 2026-12-27)', () => {
  const mangoRow = (docno: string, over: Record<string, unknown>) => ({
    maincode: 'P1', docno, bookNumber: null, contractNumber: null, projectName: 'Unio', unitCode: null, room: null, building: 'B', customerName: null,
    saleName: null, bookDate: '2026-12-10', contractDate: null, transferDate: null, cancelled: false, netAmount: 3_000_000, ...over,
  });
  const room = (id: string, over: Record<string, unknown>) => ({ ...SOLD_ROOM, id, ...over });
  const D3 = deal({ id: 'd3', bookingNo: 'BK-3', unit: '777', customerName: 'Mali', leadId: null, agencyId: 'a2' });
  const D4 = deal({ id: 'd4', bookingNo: 'BK-4', projectName: 'Rich', unit: '901', customerName: 'New Buyer', leadId: null, agencyId: null, agentName: null });

  function soldSetup() {
    const s = setup();
    const items = [...ITEMS.filter((i) => i.source !== 'mango'),
      item('mango:P1:D1', ['sold'], ['anna'], { date: '2026-12-10', project: 'Unio', room: 'B · 320', value: 3_000_000 }),
      item('mango:P1:D2', ['sold'], ['ben'], { date: '2026-12-12', project: 'Unio', room: 'B · 510', value: 2_500_000, agencyId: null })];
    s.load.mockImplementation(async (q: { from?: string; to?: string }) => ({
      from: q.from, to: q.to, today: '2026-12-24', items: items.filter((i) => i.date >= (q.from ?? '') && i.date <= (q.to ?? '9999')), people: PEOPLE,
      personOfUser: new Map(PEOPLE.map((p) => [p.userId, p.id])),
      rooms: {
        mangoOn: true, mangoSyncedAt: null, booking: {}, cancelled: [], moves: [], now: [], taken: [], latest: [],
        sold: [
          room('P1:D1', {}),
          // no deal of ours, and Booking names no agency: the buyer is our customer Somchai (agency a1)
          room('P1:D2', { room: 'B · 510', roomNo: '510', value: 2_500_000, userId: 'u-ben', seller: 'Ben', customer: 'Somchai Jaidee', agencyId: null, agency: null, bookingId: null, number: 'C-2', date: '2026-12-12' }),
        ],
        mango: [
          mangoRow('D1', { room: '320', customerName: 'Somchai Jaidee' }),
          mangoRow('D2', { room: '510', customerName: 'Somchai Jaidee', bookDate: '2026-12-12', netAmount: 2_500_000 }),
          // d3's room, cancelled in Mango
          mangoRow('D3', { room: '777', bookNumber: 'BK-3', customerName: 'Mali', cancelled: true }),
        ],
      },
      status: { incomplete: false, missing: [] },
    }));
    (s.prisma as unknown as { booking: { findMany: jest.Mock } }).booking.findMany.mockImplementation(async (a?: { where?: Where }) => {
      const w = flat(a?.where);
      const all = [WON, HOLD, D3, D4];
      if (w.leadId) return [WON];
      if (w.id) return all.filter((d) => ((w.id as { in?: string[] }).in ?? []).includes(d.id));
      const st = (w.status as { in?: string[] } | undefined)?.in ?? [];
      return all.filter((d) => st.includes(d.status));
    });
    return s;
  }

  it('counts every room Mango sold and the won deal Mango does not have, each once; the cancelled one is left out and said', async () => {
    const { svc } = soldSetup();
    const o = await svc.overview(manager, PERIOD);
    expect(o.headline.sales).toMatchObject({ value: 3, mangoUnits: 2, dealUnits: 1, noAgency: 1 });
    expect(o.notes.join(' ')).toMatch(/1 won deal of the period is cancelled in Mango/);
    const dec = o.sales.byMonth.find((m) => m.key === '2026-12');
    expect(dec).toMatchObject({ value: 3, extra: { mango: 2, deal: 1 } });
  });

  it('every row says where it is recorded and where its agency came from; the Mango room with no deal gets our customer\'s agency', async () => {
    const { svc } = soldSetup();
    const r = await svc.records(manager, { ...PERIOD, figure: 'sales' });
    expect(r.total).toBe(3);
    const byNo = new Map(r.rows.map((x) => [x.cells.number ?? x.cells.unit, x]));
    expect(byNo.get('C-1')?.cells).toMatchObject({ source: 'Mango contract', agency: 'Siam Homes', agencyFrom: 'Our deal' });
    expect(byNo.get('C-2')?.cells).toMatchObject({ source: 'Mango contract', agency: 'Siam Homes', agencyFrom: 'Our customer (same name)', customer: 'Somchai Jaidee' });
    expect(byNo.get('C-2')?.agencyId).toBe('a1');
    expect(byNo.get('901')?.cells).toMatchObject({ source: 'Deal board only' });
    // the agency filter credits the Mango room it found the agency of
    const a1 = await svc.records(manager, { ...PERIOD, figure: 'sales', agencyId: 'a1' });
    expect(a1.total).toBe(2);
    // the keys: only Mango, only the deal board, only no agency
    expect((await svc.records(manager, { ...PERIOD, figure: 'sales', key: 'mango' })).total).toBe(2);
    expect((await svc.records(manager, { ...PERIOD, figure: 'sales', key: 'deal' })).total).toBe(1);
    expect((await svc.records(manager, { ...PERIOD, figure: 'sales', key: 'no_agency' })).total).toBe(1);
  });

  it('the Agency scorecard credits the agency of a Mango room found through the customer', async () => {
    const { svc } = soldSetup();
    const o = await svc.overview(manager, PERIOD);
    expect(o.agencies.rows.find((x) => x.agencyId === 'a1')?.sales).toBe(2);
  });

  it('a box under the mouse (peek) answers the first rows from the page\'s read, without reading again', async () => {
    const { svc, load } = soldSetup();
    await svc.overview(manager, PERIOD);
    const reads = load.mock.calls.length;
    const p = await svc.records(manager, { ...PERIOD, figure: 'sales', peek: '1' });
    expect(p.total).toBe(3);
    expect(p.rows.length).toBeLessThanOrEqual(6);
    expect(load.mock.calls.length).toBe(reads);
    // a list a person opens always reads afresh
    await svc.records(manager, { ...PERIOD, figure: 'sales' });
    expect(load.mock.calls.length).toBeGreaterThan(reads);
  });

  it('NEGATIVE - a box never borrows another reader\'s read', async () => {
    const { svc, load } = soldSetup();
    await svc.overview(manager, PERIOD);
    const reads = load.mock.calls.length;
    await svc.records(seller, { ...PERIOD, figure: 'sales', peek: '1' });
    expect(load.mock.calls.length).toBeGreaterThan(reads);
  });
});

describe('the latest report a salesperson keyed in, on every list that names a customer (owner, 2026-12-27)', () => {
  type Models = Record<string, Record<string, jest.Mock>>;
  const note = (id: string, leadId: string, day: string, text: string) =>
    ({ id, customerLeadId: leadId, kind: 'note', data: { note: text }, createdById: 'u-anna', createdAt: at(day) });
  function reported(level: 'company' | 'team' | 'self' = 'company') {
    const s = setup(level);
    const p = s.prisma as unknown as Models;
    p.customerRecord = { findMany: jest.fn(async () => [
      note('r1', 'l1', '2026-12-03', 'Wants a 2-bed at Unio, budget 5M'),
      note('r2', 'l1', '2026-12-05', 'Saw the show unit\nSending the price list'),
    ]) };
    p.user = { findMany: jest.fn(async (a?: { where?: { id?: { in?: string[] } } }) => ((a?.where?.id?.in ?? []).includes('u-anna') ? [{ id: 'u-anna', name: 'Anna' }] : [])) };
    p.customerLead.findUnique = jest.fn(async (a: { where: { id: string } }) => LEADS.find((l) => l.id === a.where.id) ?? null);
    return s;
  }

  it('shows the newest report on the customer\'s row: when, who, how, the words, and how many there are', async () => {
    const { svc } = reported();
    const r = await svc.records(manager, { ...PERIOD, figure: 'customers' });
    const keys = r.columns.map((c) => c.key);
    expect(keys[keys.indexOf('seller') + 1]).toBe('lastReport');
    expect(r.columns.find((c) => c.key === 'lastReport')).toMatchObject({ label: 'Latest report', kind: 'report' });
    const row = r.rows.find((x) => x.leadId === 'l1')!;
    expect(row.report).toMatchObject({ how: 'Note', by: 'Anna', text: 'Saw the show unit\nSending the price list', total: 2 });
    expect(row.cells.lastReport).toBe('5 Dec 2026 · Anna · Note: Saw the show unit / Sending the price list');
    expect(r.reportsError).toBeUndefined();
  });

  it('a customer with nothing written says so; a row with no customer has no report', async () => {
    const { svc } = reported();
    const enquiries = await svc.records(manager, { ...PERIOD, figure: 'enquiries' });
    const walkIn = enquiries.rows.find((x) => x.leadId === 'l3')!;
    expect(walkIn.report).toBeNull();
    expect(walkIn.cells.lastReport).toBeNull();
    const holds = await svc.records(manager, { ...PERIOD, figure: 'reservations' });
    expect(holds.columns.map((c) => c.key)).toContain('lastReport');
    expect(holds.rows.every((x) => x.leadId === null && x.report === null)).toBe(true);
  });

  it('the units sold, the Mango rooms and the tasks carry their buyer\'s report too', async () => {
    const { svc } = reported();
    for (const figure of ['sales', 'mango_sales']) {
      const r = await svc.records(manager, { ...PERIOD, figure });
      expect(r.rows[0]).toMatchObject({ leadId: 'l1', report: { text: 'Saw the show unit\nSending the price list', total: 2 } });
    }
    const tasks = await svc.records(manager, { ...PERIOD, figure: 'tasks' });
    expect(tasks.rows.find((x) => x.leadId === 'l1')?.report?.total).toBe(2);
  });

  it('a won deal with no customer, project, unit or price says what was never entered and shows what was written on it (owner, 2026-12-30)', async () => {
    const before = await reported().svc.records(manager, { ...PERIOD, figure: 'sales' });
    const s = reported();
    const p = s.prisma as unknown as Models;
    const bare = deal({
      id: 'd3', bookingNo: 'BK-3', leadId: null, customerName: 'Mr. Lee', customerPhone: '0899990000', projectName: null, building: null, floor: null,
      unit: null, roomType: null, sellingPrice: null, stageChangedAt: at('2026-12-15'), note: 'Paid the deposit in cash', holdNote: null, holdNoteAt: null,
      holdNoteById: null, deletedAt: null,
    });
    p.booking.findMany = jest.fn(async (a?: { where?: Where }) => {
      const w = flat(a?.where);
      const all = [WON, HOLD, bare];
      if (w.leadId) return [WON];
      // the deals on the rooms Mango sold, and the deals with no customer whose notes are read
      if (w.id) return all.filter((d) => ((w.id as { in?: string[] }).in ?? []).includes(d.id) && (w.leadId !== null || !d.leadId));
      const st = (w.status as { in?: string[] } | undefined)?.in ?? [];
      return all.filter((d) => st.includes(d.status));
    });
    p.dealFollowUp = { findMany: jest.fn(async () => [{ bookingId: 'd3', channel: 'Phone', note: 'Keys handed over', byId: 'u-anna', createdAt: at('2026-12-18') }]) };
    const r = await s.svc.records(manager, { ...PERIOD, figure: 'sales' });
    const row = r.rows.find((x) => x.dealId === 'd3')!;
    expect(row.cells).toMatchObject({
      customer: 'Mr. Lee', phone: '0899990000', project: 'Not entered on the deal', unit: 'Not entered on the deal', building: 'Not entered on the deal',
      type: 'Not entered on the deal', value: null, source: 'Deal board only', agency: 'Siam Homes', seller: 'ANNA',
    });
    expect(row.report).toMatchObject({ how: 'Follow-up, Phone', by: 'Anna', text: 'Keys handed over', total: 2 });
    expect(row.cells.lastReport).toBe('18 Dec 2026 · Anna · Follow-up, Phone: Keys handed over');
    // the deal still counts as the unit it is, and adds nothing to the value
    expect(r.total).toBe(before.total + 1);
    expect(r.totals.value).toBe(before.totals.value);
    expect(r.totals.units).toBe(before.totals.units + 1);
    // the buyer's row keeps the buyer's report
    expect(r.rows.find((x) => x.leadId === 'l1')?.report?.text).toBe('Saw the show unit\nSending the price list');
  });

  it('lists about agencies have no such column, and read no reports', async () => {
    const { svc, prisma } = reported();
    const r = await svc.records(manager, { ...PERIOD, figure: 'communications' });
    expect(r.columns.map((c) => c.key)).not.toContain('lastReport');
    expect(r.rows.every((x) => x.report === undefined)).toBe(true);
    expect((prisma as unknown as Models).customerRecord.findMany).not.toHaveBeenCalled();
  });

  it('reports that cannot be read leave the rows as they are, and say so', async () => {
    const { svc, prisma } = reported();
    (prisma as unknown as Models).conversationLog = { findMany: jest.fn(async () => { throw new Error('connection lost'); }) };
    const r = await svc.records(manager, { ...PERIOD, figure: 'customers' });
    expect(r.rows.length).toBeGreaterThan(0);
    expect(r.rows.every((x) => x.report === undefined)).toBe(true);
    expect(r.reportsError).toMatch(/could not be read/);
  });

  it('the file has the reports in full', async () => {
    const { svc } = reported();
    const f = await svc.exportFile(manager, { ...PERIOD, figure: 'customers', format: 'csv' });
    expect(String(f.body)).toContain('Latest report');
    expect(String(f.body)).toContain('Anna · Note: Saw the show unit / Sending the price list');
  });

  it('pressed, it lists every report on the customer, newest first', async () => {
    const { svc } = reported();
    const a = await svc.customerReports(manager, { customerId: 'l1' });
    expect(a.customer).toEqual({ id: 'l1', name: 'Somchai Jaidee' });
    expect(a.reports.map((x) => x.text)).toEqual(['Saw the show unit\nSending the price list', 'Wants a 2-bed at Unio, budget 5M']);
    await expect(svc.customerReports(manager, {})).rejects.toThrow(BadRequestException);
    await expect(svc.customerReports(manager, { customerId: 'nobody' })).rejects.toThrow(NotFoundException);
  });

  it('only for a customer in the reader\'s sight', async () => {
    const { svc } = reported('self');
    await expect(svc.customerReports(seller, { customerId: 'l1' })).resolves.toMatchObject({ customer: { id: 'l1' } });
    // the walk-in is Ben's
    await expect(svc.customerReports(seller, { customerId: 'l3' })).rejects.toThrow(ForbiddenException);
  });
});

describe('See more on the charts of Agency Report & Score (owner, 2026-12-26: "see the full list ... so we can see real report")', () => {
  // a call and a visit with no agency: on no bar of the charts, so in none of their lists
  const LOOSE = [
    item('phone:c9', ['call_agency'], ['anna'], { date: '2026-12-04', agencyId: null }),
    item('plan:p8', ['visit_agency'], ['anna'], { date: '2026-12-05', agencyId: null, reportState: 'missing' }),
  ];
  beforeAll(() => { ITEMS.push(...LOOSE); });
  afterAll(() => { ITEMS.splice(ITEMS.length - LOOSE.length, LOOSE.length); });

  it('the dashboard\'s own list still has them: the box\'s list leaves them out', async () => {
    const { svc } = setup();
    const visits = (await svc.agencyCharts(manager, PERIOD)).charts.find((c) => c.key === 'visits')!;
    expect((await svc.records(manager, { ...PERIOD, figure: 'visits' })).total).toBe(visits.total + 1);
    expect((await svc.records(manager, { ...PERIOD, figure: 'visits', chart: 'visits' })).total).toBe(visits.total);
  });

  it('a box\'s records are the ones it counts: as many as its number, chart by chart', async () => {
    const { svc } = setup();
    const answer = await svc.agencyCharts(manager, PERIOD);
    for (const c of answer.charts) {
      const r = await svc.records(manager, { ...PERIOD, figure: chartFigureOf(c.key), key: c.figureKey ?? undefined, chart: c.key });
      // a sale counts its units; every other chart a record each
      const counted = c.figure === 'sales' ? Number(r.totals.units ?? 0) : r.total;
      expect([c.key, counted]).toEqual([c.key, c.total]);
    }
  });

  it('the report-not-written chip opens exactly the box\'s missing reports', async () => {
    const { svc } = setup();
    const answer = await svc.agencyCharts(manager, PERIOD);
    for (const c of answer.charts.filter((x) => x.reportsMissing != null)) {
      const r = await svc.records(manager, { ...PERIOD, figure: c.figure, key: 'no_report', chart: c.key });
      expect([c.key, r.total]).toEqual([c.key, c.reportsMissing]);
    }
  });

  it('the file has the same rows as the list', async () => {
    const { svc } = setup();
    const list = await svc.records(manager, { ...PERIOD, figure: 'sales', chart: 'sales_by_project' });
    const f = await svc.exportFile(manager, { ...PERIOD, figure: 'sales', format: 'csv', chart: 'sales_by_project' });
    const lines = String(f.body).trim().split(/\r?\n/);
    expect(lines.length - 1).toBe(list.total);
  });

  it('one box with every bar: all=1 with only', async () => {
    const { svc } = setup();
    const ten = await svc.agencyCharts(manager, { ...PERIOD, only: 'communications' });
    const all = await svc.agencyCharts(manager, { ...PERIOD, only: 'communications', all: '1' });
    expect(all.charts.map((c) => c.key)).toEqual(['communications']);
    expect(all.charts[0].bars).toHaveLength(all.charts[0].barsTotal);
    expect(all.charts[0].total).toBe(ten.charts[0].total);
  });

  it('NEGATIVE - all without only, a chart of another figure, or no such chart is a 400', async () => {
    const { svc } = setup();
    await expect(svc.agencyCharts(manager, { ...PERIOD, all: '1' })).rejects.toThrow(BadRequestException);
    await expect(svc.records(manager, { ...PERIOD, figure: 'sales', chart: 'visits' })).rejects.toThrow(BadRequestException);
    await expect(svc.records(manager, { ...PERIOD, figure: 'visits', chart: 'everything' })).rejects.toThrow(BadRequestException);
    await expect(svc.exportFile(manager, { ...PERIOD, figure: 'holdings', format: 'csv', chart: 'sales' })).rejects.toThrow(BadRequestException);
    expect(AGENCY_CHARTS).toContain('holdings_by_project');
  });
});
