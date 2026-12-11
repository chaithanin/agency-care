import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException } from '@nestjs/common';
import { KANBAN_STAGES } from '../../src/common/kanban-stages';
import { NO_REASON } from '../../src/online-sale/online-summary.rules';
import {
  AGENCY_SUGGEST, AGENCY_TEAM, FIGURE_KINDS, MISSED_STAGE, agencyRows, agencyTeamSuggestions, appointmentBuckets, appointmentFigures, arrivalsOf,
  earlierVisitCounts, isRepeat, notClosedMoves, notClosedReason, notClosedStage, onAgencyTeam, repeatRows, tallyArrivals, teamBuckets,
  visitsPerCustomer, workFigures, type Arrival, type ArrivalAppointment, type ArrivalVisit,
} from '../../src/manager-report/agency-team.rules';
import { AgencyTeamService } from '../../src/manager-report/agency-team.service';
import { ManagerReportService } from '../../src/manager-report/manager-report.service';
import { BLANK, type WorkItem, type WorkKind } from '../../src/work-ledger/work-ledger.rules';
import { RoomSalesService } from '../../src/work-ledger/room-sales.service';
import { WorkLedgerService } from '../../src/work-ledger/work-ledger.service';
import { buildCandidateIndex, resolveSeller } from '../../src/deals/seller-link.rules';

/**
 * B15 (owner, 2026-12-09, screenshot 77 of CRM 360): "Add a report to the Management report for the
 * agency sales team: all sellers' activity statistics with graphs, plus the same summary-report content
 * as item 17" - customers per agency, repeat viewings, why deals are not closed, sold / agencies /
 * visits / calls per seller and in total, customers brought by agencies with and without an appointment.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

const item = (id: string, kinds: WorkKind[], over: Partial<WorkItem> = {}): WorkItem =>
  ({ ...BLANK, id, recordId: id, source: 'plan', kinds, date: '2026-11-10', people: ['e1'], agencyId: 'a1', ...over });
const bangkok = (day: string, time = '10:00') => new Date(`${day}T${time}:00+07:00`);
const dayOf = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
const users: Record<string, string> = { 'u-thomas': 'e-thomas', 'u-harry': 'e-harry' };
const ofUsers = (ids: readonly (string | null | undefined)[]) => [...new Set(ids.map((id) => (id ? users[id] : undefined)).filter(Boolean) as string[])];
const visit = (id: string, over: Partial<ArrivalVisit> = {}): ArrivalVisit =>
  ({ id, visitAt: bangkok('2026-11-10'), customerName: `Customer ${id}`, saleId: 'u-thomas', visitType: 'customer_visit', customerKind: 'new', ...over });
const appt = (id: string, over: Partial<ArrivalAppointment> = {}): ArrivalAppointment =>
  ({ id, status: 'completed', bringsCustomer: 'yes', apptDate: new Date('2026-11-20T00:00:00Z'), customerName: `Customer ${id}`, saleId: 'u-harry', agencyId: 'a2', ...over });

describe('who is on the agency sales team', () => {
  it("the month's target list less Online Sale; somebody a manager put on the list is on it", () => {
    expect(onAgencyTeam('sales')).toBe(true);
    expect(onAgencyTeam('closer')).toBe(true);
    expect(onAgencyTeam('online_sale')).toBe(false);
    expect(onAgencyTeam('agency_support_manager')).toBe(true);
    expect(onAgencyTeam(null)).toBe(true);
  });
});

describe('the work, as the ledger counts it', () => {
  it('each kind is its own column; a record is counted once; the agencies are the ones any record names', () => {
    const w = workFigures([
      item('v', ['visit_agency'], { reportState: 'written' }),
      item('c', ['call_agency'], { reportState: 'missing', agencyId: 'a2' }),
      item('t', ['text_agency'], { reportState: 'written' }),
      item('u', ['call_or_text'], { reportState: 'written' }),
      item('us', ['agency_visits_us', 'have_customer'], { source: 'office_visit', agencyId: 'a3' }),
      item('s', ['sold'], { source: 'mango', value: 3_400_000, agencyId: null }),
    ]);
    expect(w).toEqual({
      visitAgency: 1, agencyVisitsUs: 1, calls: 1, texts: 1, callOrText: 1, sold: 1, soldValue: 3_400_000, reportable: 4, reportsMissing: 1, agencies: 3,
    });
  });

  it('every column opens the ledger kinds it counted', () => {
    expect(FIGURE_KINDS).toEqual({
      visitAgency: ['visit_agency'], agencyVisitsUs: ['agency_visits_us'], calls: ['call_agency'], texts: ['text_agency'], callOrText: ['call_or_text'], sold: ['sold'],
    });
  });
});

describe('customers who came', () => {
  const arrivals = arrivalsOf({
    visits: [
      visit('with', { agencyId: 'a1', visitType: 'agency_visit', broughtCustomer: 'yes', appointmentId: 'ap1', leadId: 'L1', meetingMode: 'project_visit' }),
      visit('without', { agencyId: 'a1', visitType: 'agency_visit', broughtCustomer: 'yes', leadId: 'L1', visitAt: bangkok('2026-11-12') }),
      visit('alone', { agencyId: 'a2', visitType: 'agency_visit', broughtCustomer: 'no', saleId: 'u-harry' }),
      visit('walk-in', { saleIds: ['u-thomas', 'u-harry'], customerPhone: '081-234-5678' }),
    ],
    attended: [
      appt('ap1', { agencyId: 'a1' }), // its arrival made the visit "with": counted once, as that visit
      appt('old-form'),
      appt('came-alone', { bringsCustomer: 'no' }),
    ],
    appointmentIdsWithVisit: ['ap1'],
    ofUsers,
    dayOf,
  });
  const by = (id: string) => arrivals.find((a) => a.id === id)!;

  it('a customer visit is one; an agent who came alone is not a customer', () => {
    expect(arrivals.map((a) => a.id)).toEqual(['visit:with', 'visit:without', 'visit:walk-in', 'appointment:old-form']);
  });

  it('brought by an agency = the answer yes; with an appointment = the visit an appointment made, or the old form', () => {
    expect(by('visit:with')).toMatchObject({ brought: true, withAppointment: true, viewing: true, agencyId: 'a1', people: ['e-thomas'], date: '2026-11-10' });
    expect(by('visit:without')).toMatchObject({ brought: true, withAppointment: false, viewing: false, date: '2026-11-12' });
    expect(by('visit:walk-in')).toMatchObject({ brought: false, withAppointment: false, people: ['e-thomas', 'e-harry'] });
    expect(by('appointment:old-form')).toMatchObject({ source: 'appointment', brought: true, withAppointment: true, agencyId: 'a2', people: ['e-harry'], date: '2026-11-20' });
  });

  it('one person is one customer, however often they came, by the lead or the name and number', () => {
    expect(by('visit:with').customer).toBe('lead:L1');
    expect(by('visit:without').customer).toBe('lead:L1');
    expect(by('visit:walk-in').customer).toBe('person:customer walk-in|0812345678');
    expect(by('appointment:old-form').customer).toBe('person:customer old-form|'); // an appointment's number is often the agent's
  });

  it('a customer who came both ways is in both columns and once in the total', () => {
    const t = tallyArrivals(arrivals, () => false);
    expect(t).toEqual({ visits: 4, customers: 3, viewings: 1, repeat: 0, brought: { customers: 2, withAppointment: 2, withoutAppointment: 1 } });
  });

  it('came more than once: twice in the period, or once in it and before it; a visit that names nobody is nobody', () => {
    const earlier = earlierVisitCounts([
      { customerName: 'Customer walk-in', customerPhone: '0812345678', visitType: 'customer_visit', customerKind: 'new' },
      { customerName: '', customerPhone: '', visitType: 'customer_visit' },
      { agencyId: 'a9', visitType: 'agency_visit', broughtCustomer: 'no', leadId: 'L-agent' }, // not a customer's visit
    ]);
    expect([...earlier]).toEqual([['person:customer walk-in|0812345678', 1]]);
    const counts = visitsPerCustomer(arrivals, earlier);
    expect(counts.get('lead:L1')).toEqual({ inPeriod: 2, before: 0 });
    expect(counts.get('person:customer walk-in|0812345678')).toEqual({ inPeriod: 1, before: 1 });
    expect([isRepeat(1, 0), isRepeat(2, 0), isRepeat(1, 1)]).toEqual([false, true, true]);
    const rows = repeatRows(arrivals, earlier);
    expect(rows.map((r) => [r.customer, r.inPeriod, r.before, r.viewings, r.first, r.last])).toEqual([
      ['lead:L1', 2, 0, 1, '2026-11-10', '2026-11-12'],
      ['person:customer walk-in|0812345678', 1, 1, 0, '2026-11-10', '2026-11-10'],
    ]);
    expect(rows[0]).toMatchObject({ leadId: 'L1', agencyIds: ['a1'], people: ['e-thomas'], arrivals: ['visit:without', 'visit:with'] });
    const repeat = (c: string) => { const x = counts.get(c); return !!x && isRepeat(x.inPeriod, x.before); };
    expect(tallyArrivals(arrivals, repeat).repeat).toBe(2);
  });

  it('when the link between an appointment and its visit is not known, the appointment is not counted on its own', () => {
    const twice = arrivalsOf({ visits: [], attended: [appt('x')], appointmentIdsWithVisit: ['x'], ofUsers, dayOf });
    expect(twice).toEqual([]);
  });
});

describe('deals that did not close', () => {
  const lost = new Set(['cancelled']);
  const move = (bookingId: string, newStage: string, at: string, reason: string | null = null) => ({ bookingId, newStage, changedAt: new Date(at), reason });

  it('Missed is the board column that is neither won nor lost', () => {
    const missed = KANBAN_STAGES.find((s) => s.key === MISSED_STAGE)!;
    expect([missed.isWon, missed.isLost]).toEqual([false, false]);
    expect(notClosedStage('missed', lost)).toBe('missed');
    expect(notClosedStage('cancelled', lost)).toBe('cancelled');
    expect(notClosedStage('completed', lost)).toBeNull();
    expect(notClosedStage('holding_reservation', lost)).toBeNull();
  });

  it('a deal moved to Missed or a lost stage and still there; one reopened since is not; one row per deal, at its latest move', () => {
    const rows = notClosedMoves(
      [
        move('d1', 'missed', '2026-11-05T03:00:00Z'), move('d1', 'cancelled', '2026-11-09T03:00:00Z'),
        move('reopened', 'cancelled', '2026-11-06T03:00:00Z'),
        move('won', 'completed', '2026-11-07T03:00:00Z'),
        move('d2', 'missed', '2026-11-08T03:00:00Z'),
      ],
      new Map([['d1', 'cancelled'], ['reopened', 'open'], ['won', 'completed'], ['d2', 'missed']]),
      lost,
    );
    expect(rows.map((r) => [r.bookingId, r.stage, r.changedAt.toISOString().slice(0, 10)])).toEqual([['d1', 'cancelled', '2026-11-09'], ['d2', 'missed', '2026-11-08']]);
  });

  it("why: the deal's lost reason, else the reason given when it moved, else its objection, as the Summary report reads it", () => {
    expect(notClosedReason({ lostReason: ' No  budget ', objection: 'Floor' }, 'Moved')).toEqual({ reason: 'No budget', given: true });
    expect(notClosedReason({ lostReason: '', objection: 'Floor' }, 'Price too high')).toEqual({ reason: 'Price too high', given: true });
    expect(notClosedReason({ lostReason: null, objection: 'Wants a lower floor' }, null)).toEqual({ reason: 'Wants a lower floor', given: true });
    expect(notClosedReason({}, '  ')).toEqual({ reason: NO_REASON, given: false });
  });
});

describe("appointments, by the Summary report's rules", () => {
  const rows = [
    { status: 'completed', meetingMode: 'project_visit', day: '2026-11-10' },
    { status: 'no_show', meetingMode: 'marina_office', day: '2026-11-11' },
    { status: 'cancelled', meetingMode: 'online_meeting', day: '2026-11-12' },
    { status: 'confirmed', meetingMode: null, day: '2026-11-09' }, // the old form; its day has gone by
    { status: 'confirmed', meetingMode: 'marina_office', day: '2026-11-30' }, // still to come
  ];

  it('viewing, sales or other; held, booked, no-show, cancelled; due = held, no-show or a day gone by', () => {
    const f = appointmentFigures(rows, '2026-11-20');
    expect(f.viewing).toEqual({ booked: 1, held: 1, open: 0, noShow: 0, cancelled: 0 });
    expect(f.sales).toEqual({ booked: 2, held: 0, open: 1, noShow: 1, cancelled: 1 });
    expect(f.other).toEqual({ booked: 1, held: 0, open: 1, noShow: 0, cancelled: 0 });
    expect([f.due, f.noShow]).toEqual([3, 1]);
  });

  it('by week: a bar for each, a cancelled one in none', () => {
    expect(appointmentBuckets(['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'], 'week', rows)).toEqual([
      { bucket: '2026-11-09', viewing: 1, sales: 1, other: 1, held: 1 },
      { bucket: '2026-11-16', viewing: 0, sales: 0, other: 0, held: 0 },
      { bucket: '2026-11-23', viewing: 0, sales: 0, other: 0, held: 0 },
      { bucket: '2026-11-30', viewing: 0, sales: 1, other: 0, held: 0 },
    ]);
  });
});

describe('by day, week or month', () => {
  it('every bar is there; work by its kinds; customers once in a bar, brought with and without an appointment', () => {
    const arrivals: Arrival[] = [
      { id: '1', source: 'office_visit', recordId: '1', date: '2026-11-02', customer: 'lead:L1', name: null, leadId: 'L1', agencyId: 'a1', people: ['e1'], brought: true, withAppointment: true, viewing: false, projects: [] },
      { id: '2', source: 'office_visit', recordId: '2', date: '2026-11-03', customer: 'lead:L1', name: null, leadId: 'L1', agencyId: 'a1', people: ['e1'], brought: true, withAppointment: false, viewing: false, projects: [] },
      { id: '3', source: 'office_visit', recordId: '3', date: '2026-11-20', customer: 'lead:L2', name: null, leadId: 'L2', agencyId: null, people: ['e1'], brought: false, withAppointment: false, viewing: false, projects: [] },
    ];
    const out = teamBuckets(['2026-10', '2026-11'], 'month', [
      item('v', ['visit_agency'], { date: '2026-11-01' }), item('c', ['call_agency'], { date: '2026-11-02' }), item('t', ['call_or_text'], { date: '2026-11-03' }),
      item('s', ['sold'], { date: '2026-11-04', value: 1_000_000.5 }), item('s2', ['sold'], { date: '2026-11-05', value: 2_000_000.25 }),
      item('elsewhere', ['visit_agency'], { date: '2026-12-01' }),
    ], arrivals);
    expect(out).toEqual([
      { bucket: '2026-10', visitAgency: 0, agencyVisitsUs: 0, calls: 0, texts: 0, customers: 0, broughtWithAppointment: 0, broughtWithoutAppointment: 0, sold: 0, soldValue: 0 },
      { bucket: '2026-11', visitAgency: 1, agencyVisitsUs: 0, calls: 1, texts: 1, customers: 2, broughtWithAppointment: 1, broughtWithoutAppointment: 1, sold: 2, soldValue: 3_000_000.75 },
    ]);
  });
});

describe('customers per agency', () => {
  it("one row per agency any of it names: customers the agency brought, its work, its sales and the deals lost there", () => {
    const arrivals: Arrival[] = [
      { id: '1', source: 'office_visit', recordId: '1', date: '2026-11-02', customer: 'lead:L1', name: null, leadId: 'L1', agencyId: 'a1', people: ['e1'], brought: true, withAppointment: true, viewing: false, projects: [] },
      { id: '2', source: 'office_visit', recordId: '2', date: '2026-11-03', customer: 'lead:L1', name: null, leadId: 'L1', agencyId: 'a1', people: ['e2'], brought: true, withAppointment: false, viewing: false, projects: [] },
      // an agency visit nobody answered for: a customer of the period, and not one the agency is said to have brought
      { id: '3', source: 'office_visit', recordId: '3', date: '2026-11-03', customer: 'lead:L5', name: null, leadId: 'L5', agencyId: 'a3', people: ['e1'], brought: false, withAppointment: false, viewing: false, projects: [] },
    ];
    const rows = agencyRows({
      items: [item('v', ['visit_agency']), item('c', ['call_agency'], { agencyId: 'a2' }), item('s', ['sold'], { value: 5, people: ['e2'] })],
      arrivals,
      registered: [{ agencyId: 'a2', people: ['e3'] }, { agencyId: null, people: ['e1'] }],
      notClosed: [{ agencyId: 'a2', people: ['e1'] }],
      repeat: (c) => c === 'lead:L1',
    });
    expect(rows.map((r) => r.agencyId)).toEqual(['a1', 'a2']);
    expect(rows[0]).toMatchObject({ brought: 1, withAppointment: 1, withoutAppointment: 1, repeat: 1, visitAgency: 1, sold: 1, soldValue: 5, registered: 0 });
    expect(rows[0].people.sort()).toEqual(['e1', 'e2']);
    expect(rows[1]).toMatchObject({ brought: 0, calls: 1, registered: 1, notClosed: 1 });
  });
});

describe('what to look at', () => {
  const quiet = { work: { reportable: 0, reportsMissing: 0 }, notClosed: { deals: 0, noReason: 0 }, appointments: { due: 0, noShow: 0 }, sellers: [] };

  it('says nothing when nothing is wrong, or when there are too few records to say', () => {
    expect(agencyTeamSuggestions(quiet)).toEqual([]);
    expect(agencyTeamSuggestions({ ...quiet, work: { reportable: AGENCY_SUGGEST.minRecords - 1, reportsMissing: AGENCY_SUGGEST.minRecords - 1 } })).toEqual([]);
  });

  it('each suggestion names the figure it came from', () => {
    const out = agencyTeamSuggestions({
      work: { reportable: 20, reportsMissing: 5 },
      notClosed: { deals: 6, noReason: 3 },
      appointments: { due: 10, noShow: 3 },
      sellers: [
        { name: 'Thomas', visitAgency: 12, brought: 0, agenciesAssigned: 40, agenciesWorked: 8 },
        { name: 'Harry', visitAgency: 4, brought: 2, agenciesAssigned: 12, agenciesWorked: 6 },
      ],
    });
    expect(out.map((s) => s.key)).toEqual(['missing_reports', 'no_reason', 'no_show', 'visits_no_customer:Thomas', 'idle_agencies:Thomas']);
    expect(out[0].text).toContain('5 of 20');
    expect(out[1].figure).toContain(NO_REASON);
    for (const s of out) expect(s.figure).toBeTruthy();
  });
});

describe('the report, from the service', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  /** A database that answers each read with what a test gives, or a function of the question asked. */
  const db = (answers: Record<string, unknown>) => new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, op: string) => async (args?: unknown) => {
        const a = answers[`${model}.${op}`];
        if (typeof a === 'function') return a(args);
        return a ?? (op === 'findFirst' || op === 'findUnique' ? null : op === 'count' ? 0 : []);
      },
    }),
  });
  const person = (id: string, name: string, position: string) => ({
    id, name, code: name.slice(0, 2), position, userId: id.replace('e-', 'u-'), teamId: 't1', photoUrl: null, isActive: true, team: { name: 'Team A' }, user: null,
  });
  const staff = [person('e-thomas', 'Thomas', 'sales'), person('e-harry', 'Harry', 'closer'), person('e-olivia', 'Olivia', 'online_sale')];
  const ov = (id: string, over: Record<string, unknown>) => ({
    id, visitAt: bangkok('2026-11-10'), customerName: `Customer ${id}`, customerPhone: null, leadId: null, agencyId: null, newAgencyName: null,
    saleId: 'u-thomas', saleIds: [], visitType: 'customer_visit', purpose: 'walk_in', customerKind: 'new', broughtCustomer: null, appointmentId: null,
    meetingMode: null, interestedProjects: [], unitNo: null, ...over,
  });
  const periodVisits = [
    ov('v1', { agencyId: 'a1', visitType: 'agency_visit', broughtCustomer: 'yes', appointmentId: 'ap1', leadId: 'L1', meetingMode: 'project_visit', interestedProjects: ['Love It'] }),
    ov('v2', { agencyId: 'a1', visitType: 'agency_visit', broughtCustomer: 'yes', leadId: 'L1', visitAt: bangkok('2026-11-12') }),
    ov('v3', { agencyId: 'a2', visitType: 'agency_visit', broughtCustomer: 'no', saleId: 'u-harry' }),
    ov('v4', { saleId: 'u-thomas', saleIds: ['u-thomas', 'u-harry'], customerName: 'Khun B', customerPhone: '081-234-5678', visitAt: bangkok('2026-11-15') }),
    ov('v5', { saleId: 'u-olivia', leadId: 'L3' }),
  ];
  const plan = (id: string, employeeId: string, over: Record<string, unknown>) => ({
    id, employeeId, planDate: new Date('2026-11-10T00:00:00Z'), planTime: null, status: 'done', workflowTemplate: 'routine_visit', actionType: null,
    communicationType: null, plannedCommunicationType: null, agencyId: 'a1', attendees: [], report: { id: 'r', summary: 'Met them' }, checkin: null, ...over,
  });
  const deal = (id: string, status: string, over: Record<string, unknown> = {}) => ({
    id, bookingNo: `B-${id}`, status, subStatus: null, customerName: `Buyer ${id}`, leadId: null, projectName: 'Love It', interestedProjects: [], unit: '818',
    saleId: 'u-thomas', closerId: null, agencyId: 'a1', agentName: null, lostReason: null, objection: null, dealType: 'sale', sellingPrice: 3_000_000, discount: 0,
    rentMonthly: null, rentMonths: null, importedSellerName: null, ...over,
  });
  const moved = (bookingId: string, newStage: string, at: string, reason: string | null = null) =>
    ({ bookingId, oldStage: 'open', oldSubStatus: null, newStage, newSubStatus: null, changedAt: new Date(at), reason });

  const build = () => {
    const prisma = db({
      'employee.findMany': staff,
      'user.findMany': staff.map((p) => ({ id: p.userId, name: p.name })),
      'dealStage.findMany': [{ key: 'completed', isWon: true, isLost: false }, { key: 'cancelled', isWon: false, isLost: true }, { key: 'missed', isWon: false, isLost: false }],
      'officeVisit.findMany': (args: { where: Record<string, any> }) => {
        if (args.where.appointmentId) return periodVisits.filter((v) => v.appointmentId && args.where.appointmentId.in.includes(v.appointmentId));
        if (args.where.visitAt?.lt && !args.where.visitAt.gte) {
          return [ov('before', { customerName: 'Khun B', customerPhone: '081-234-5678', visitAt: bangkok('2026-10-01') })];
        }
        return periodVisits;
      },
      'appointment.findMany': (args: { where: Record<string, any> }) => {
        if (args.where.OR) {
          return [
            { id: 't1', apptNo: 'AP-1', apptDate: new Date('2026-11-10T00:00:00Z'), status: 'completed', meetingMode: 'project_visit', saleId: 'u-thomas', coSaleIds: [], leadId: 'L1', customerName: 'Khun A', cancelReason: null, agencyId: 'a1' },
            { id: 't2', apptNo: 'AP-2', apptDate: new Date('2026-11-11T00:00:00Z'), status: 'no_show', meetingMode: 'marina_office', saleId: 'u-thomas', coSaleIds: [], leadId: null, customerName: null, cancelReason: null, agencyId: null },
            { id: 't3', apptNo: 'AP-3', apptDate: new Date('2026-11-12T00:00:00Z'), status: 'cancelled', meetingMode: 'online_meeting', saleId: 'u-olivia', coSaleIds: ['u-harry'], leadId: null, customerName: null, cancelReason: 'Ill', agencyId: null },
          ];
        }
        if ('meetingMode' in args.where) return []; // the work ledger's old-form appointments
        return [
          { id: 'ap1', status: 'completed', bringsCustomer: 'yes', apptDate: new Date('2026-11-10T00:00:00Z'), customerName: 'Khun A', leadId: 'L1', agencyId: 'a1', meetingMode: 'project_visit', saleId: 'u-thomas', closerId: null, coSaleIds: [], createdById: 'u-thomas' },
          { id: 'ap2', status: 'completed', bringsCustomer: 'yes', apptDate: new Date('2026-11-20T00:00:00Z'), customerName: 'Khun D', leadId: null, agencyId: 'a2', meetingMode: null, saleId: 'u-harry', closerId: null, coSaleIds: [], createdById: 'u-harry' },
          { id: 'ap3', status: 'completed', bringsCustomer: 'no', apptDate: new Date('2026-11-21T00:00:00Z'), customerName: null, leadId: null, agencyId: 'a2', meetingMode: null, saleId: 'u-harry', closerId: null, coSaleIds: [], createdById: 'u-harry' },
        ];
      },
      'visitPlan.findMany': [
        plan('visit', 'e-thomas', {}),
        plan('call', 'e-thomas', { workflowTemplate: 'call_appointment', communicationType: 'call', report: null }),
        plan('text', 'e-harry', { workflowTemplate: 'call_appointment', communicationType: 'text', agencyId: 'a2' }),
        plan('online', 'e-olivia', { workflowTemplate: 'call_appointment', communicationType: 'call', agencyId: 'a3' }),
      ],
      'leadStatusHistory.findMany': [
        moved('d1', 'missed', '2026-11-05T03:00:00Z', 'Price too high'),
        moved('d2', 'cancelled', '2026-11-06T03:00:00Z', 'Moved'),
        moved('d3', 'cancelled', '2026-11-07T03:00:00Z', 'Mistake'),
        moved('d4', 'completed', '2026-11-08T03:00:00Z'),
        moved('d5', 'missed', '2026-11-09T03:00:00Z'),
      ],
      'booking.findMany': [
        deal('d1', 'missed', { objection: 'Wants a lower floor' }),
        deal('d2', 'cancelled', { saleId: null, closerId: 'u-harry', agencyId: 'a2', lostReason: 'No budget' }),
        deal('d3', 'open'),
        deal('d4', 'completed'),
        deal('d5', 'missed', { saleId: 'u-olivia' }),
      ],
      'agencyAssignment.findMany': [{ agencyId: 'a1', employeeId: 'e-thomas' }, { agencyId: 'a2', employeeId: 'e-thomas' }, { agencyId: 'a2', employeeId: 'e-harry' }],
      'customerLead.findMany': [{ id: 'L9', name: 'Khun E', agencyId: 'a1', ownerIds: ['e-thomas'], createdAt: bangkok('2026-11-03') }],
      'agency.findMany': [{ id: 'a1', code: 'A1', name: 'Siam Homes' }, { id: 'a2', code: 'A2', name: 'Phuket Realty' }],
    }) as never;
    const index = buildCandidateIndex(staff.map((p) => ({ id: p.userId, name: p.name })));
    const links = { resolver: async () => ({ index, links: new Map() }), resolve: (n: string, r: { index: typeof index }) => resolveSeller(n, r.index) };
    const offline = async () => ({ connected: false, error: null, readAt: null, rows: [] });
    const rooms = new RoomSalesService(prisma, links as never, { rooms: offline, moves: offline } as never, { matchAgencies: async () => new Map() } as never);
    const ledger = new WorkLedgerService(prisma, rooms, {} as never);
    const mr = new ManagerReportService(prisma, { daily: async () => null } as never, { team: async () => [] } as never, ledger);
    return new AgencyTeamService(prisma, ledger, mr);
  };
  const november = { from: '2026-11-01', to: '2026-11-30', group: 'week' };
  const boss = { id: 'boss', role: 'manager' } as never;

  it('is management only: a closer is refused in words', async () => {
    await expect(build().report({ id: 'u-harry', role: 'closer' } as never, november)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('per seller and in total, each record once in the total; Online Sale is not on the team', async () => {
    delete process.env.MANGO_USER; delete process.env.MANGO_PASS;
    const r = await build().report(boss, november);
    expect(r.incomplete).toBe(false);
    expect([r.from, r.to, r.group]).toEqual(['2026-11-01', '2026-11-30', 'week']);
    expect(r.sellers.map((s) => s.name)).toEqual(['Thomas', 'Harry']);
    const [thomas, harry] = r.sellers;
    expect(thomas.work).toMatchObject({ visitAgency: 1, calls: 1, agencyVisitsUs: 2, sold: 1, soldValue: 3_000_000, reportable: 2, reportsMissing: 1 }); // the call has no report
    expect(thomas.agenciesAssigned).toBe(2);
    expect(thomas.customers).toEqual({ visits: 3, customers: 2, viewings: 1, repeat: 2, brought: { customers: 1, withAppointment: 1, withoutAppointment: 1 } });
    expect(thomas.appointments).toEqual({ booked: 2, held: 1, noShow: 1, cancelled: 0, viewings: 1 });
    expect([thomas.notClosed, thomas.registered]).toEqual([1, 1]);
    expect(harry.work).toMatchObject({ texts: 1, agencyVisitsUs: 1 });
    expect(harry.customers).toMatchObject({ customers: 2, brought: { customers: 1, withAppointment: 1, withoutAppointment: 0 } });
    expect(harry.appointments).toMatchObject({ booked: 0, cancelled: 1 });
    expect(harry.notClosed).toBe(1);

    // the walk-in both of them looked after is one customer of the team
    expect(r.totals.customers).toEqual({ visits: 4, customers: 3, viewings: 1, repeat: 2, brought: { customers: 2, withAppointment: 2, withoutAppointment: 1 } });
    expect(r.totals.work).toMatchObject({ visitAgency: 1, calls: 1, texts: 1, sold: 1, agencyVisitsUs: 3 });
    expect(r.totals.agenciesAssigned).toBe(2);
    // the online seller's call and customer are not the team's, and are not dropped either
    expect(r.rest).toMatchObject({ work: { calls: 1 }, customers: { customers: 1 } });
  });

  it('why deals are not closed, the objections, the agencies and the lists behind the numbers', async () => {
    delete process.env.MANGO_USER; delete process.env.MANGO_PASS;
    const r = await build().report(boss, november);
    expect(r.notClosed).toMatchObject({ deals: 2, missed: 1, cancelled: 1, noReason: 0 });
    expect(r.notClosed.reasons).toEqual([{ name: 'No budget', count: 1 }, { name: 'Price too high', count: 1 }]);
    expect(r.notClosed.objections).toEqual([{ name: 'Wants a lower floor', count: 1 }]);
    expect(r.lists.notClosed.map((d) => [d.bookingNo, d.stage, d.reason, d.agency])).toEqual([['B-d2', 'cancelled', 'No budget', 'Phuket Realty'], ['B-d1', 'missed', 'Price too high', 'Siam Homes']]);

    expect(r.agencies.map((a) => [a.name, a.brought, a.withAppointment, a.withoutAppointment, a.registered, a.notClosed])).toEqual([
      ['Siam Homes', 1, 1, 1, 1, 1], ['Phuket Realty', 1, 1, 0, 0, 1],
    ]);
    // as many visits each: the latest first; a customer goes by the name of their latest visit
    expect(r.repeat.rows.map((x) => [x.name, x.inPeriod, x.before])).toEqual([['Khun B', 1, 1], ['Customer v2', 2, 0]]);
    expect(r.lists.arrivals.map((a) => a.id)).toEqual(['appointment:ap2', 'visit:v4', 'visit:v2', 'visit:v1']);
    expect(r.lists.arrivals[0]).toMatchObject({ agency: 'Phuket Realty', withAppointment: true, faces: [{ employeeId: 'e-harry', name: 'Harry' }] });
    expect(r.appointments).toMatchObject({ viewing: { booked: 1, held: 1 }, sales: { booked: 1, noShow: 1, cancelled: 1 }, due: 2, noShow: 1 });
    expect(r.projects.sold).toEqual([{ name: 'Love It', count: 1 }]);
    expect(r.projects.interest).toEqual([{ name: 'Love It', count: 1 }]);
    expect(r.byBucket.map((b) => b.bucket)).toEqual(['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
    expect(r.byBucket.find((b) => b.bucket === '2026-11-09')).toMatchObject({ visitAgency: 1, calls: 1, texts: 1, customers: 2, broughtWithAppointment: 1, broughtWithoutAppointment: 1 });
  });

  it("one person's report is that person's, with nothing set apart as the rest", async () => {
    delete process.env.MANGO_USER; delete process.env.MANGO_PASS;
    const r = await build().report(boss, { ...november, employeeId: 'e-harry' });
    expect(r.person).toEqual({ employeeId: 'e-harry', name: 'Harry' });
    expect(r.sellers.map((s) => s.name)).toEqual(['Harry']);
    expect(r.rest).toBeNull();
    expect(r.totals.customers.customers).toBe(2);
  });
});

describe('the route and the page', () => {
  let ctrl = '';
  let svc = '';
  let page = '';
  let report = '';
  beforeAll(() => {
    ctrl = API('manager-report', 'manager-report.controller.ts');
    svc = API('manager-report', 'manager-report.service.ts');
    page = WEB('pages', 'ManagerReportPage.tsx');
    report = WEB('components', 'manager', 'AgencyTeamReport.tsx');
  });

  it('is a route of the Manager Report, for management only', () => {
    expect(ctrl).toMatch(/@Get\('agency-team'\)\s*\n\s*@Roles\('admin', 'super_admin', 'manager'\)/);
    expect(svc).toContain("throw new ForbiddenException('The agency sales team report is for management.')");
    expect(API('manager-report', 'manager-report.module.ts')).toContain('providers: [ManagerReportService, AgencyTeamService]');
  });

  it("a total opens the team's records from the Manager Report's own list of work", () => {
    expect(AGENCY_TEAM).toBe('agency');
    expect(svc).toContain('team === AGENCY_TEAM');
    expect(report).toContain("team: 'agency'");
    expect(report).toContain('<WorkListDialog open={workList} path="/manager-report/work"');
  });

  it('is a tab of the Manager Report that only management sees, kept in the URL', () => {
    expect(page).toContain("sp.get('mrView')");
    expect(page).toMatch(/AGENCY_TEAM_ROLES = \['super_admin', 'admin', 'manager'\]/);
    expect(page).toContain('<AgencyTeamReport');
    expect(report).toContain("api.get<AgencyTeam>('/manager-report/agency-team'");
  });

  it('draws graphs and puts a face on every seller', () => {
    expect(report).toContain("from 'recharts'");
    expect(report).toContain('<StaffName');
  });
});
