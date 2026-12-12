import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { ROLES_KEY } from '../../src/auth/guards';
import { DealsService } from '../../src/deals/deals.service';
import { DealsController } from '../../src/deals/deals.controller';
import { DealCalendarService } from '../../src/deals/deal-calendar.service';
import { LIST_CAP } from '../../src/common/capped-list';
import type { ActivityEntry } from '../../src/deals/deal-activity.rules';
import {
  CALENDAR_CAP, activityItems, appointmentItem, bangkokDay, byDayAndKind, calendarMonth, capItems, countByKind, customerTaskItem,
  customerTaskOpen, dealFollowUpItem, dealTaskItem, groupByDeal, isLatestVisit, mainDeals, mirrorsFollowUp, ownerDeal, visitPlanItem,
  type CalendarDeal, type CalendarItem,
} from '../../src/deals/deal-calendar.rules';
import {
  BOARD_VIEWS, boardViewOf, calendarMonthOf, daysWithItems, itemColor, itemSummary, shownItems, type PipelineCalendarItem,
} from '../../../web/src/components/deal/boardCalendar';
import { Row, table } from '../management/where';

/**
 * A Calendar view on the pipeline board (owner, 2026-12-09, 57.jpg: "Calendar view in the Online
 * Pipeline: customer plans, follow-ups and activities").
 *
 * The month shows the deals the board shows - read through the board's own query - and on each Bangkok
 * day their plans, their follow-ups and what was done, the last told exactly as the deal dialog tells it.
 */

const NOW = new Date('2026-12-11T05:00:00.000Z'); // 12:00 in Bangkok
const TODAY = '2026-12-11';
const DEAL: CalendarDeal = { id: 'd1', leadId: 'l1', customerName: 'Anna', saleId: 'u-ann', nextFollowUpAt: null, closed: false };
const ANN = { userId: 'u-ann', name: 'Ann' };

// ── The rules ───────────────────────────────────────────────────────────────

describe('the month', () => {
  it('is a Bangkok month: its moments run from 17:00 UTC the evening before the 1st', () => {
    const m = calendarMonth('2026-12')!;
    expect(m.days).toEqual({ gte: new Date('2026-12-01T00:00:00Z'), lt: new Date('2027-01-01T00:00:00Z') });
    expect(m.instants).toEqual({ gte: new Date('2026-11-30T17:00:00Z'), lt: new Date('2026-12-31T17:00:00Z') });
  });

  it('refuses what is not a month this business can have', () => {
    for (const bad of ['2026-13', '2026-00', '1999-01', '2026-1', 'december', '', undefined, 202612]) expect(calendarMonth(bad)).toBeNull();
  });

  it('a moment is the Bangkok day it fell on', () => {
    expect(bangkokDay(new Date('2026-12-09T18:30:00Z'))).toBe('2026-12-10'); // 01:30 the next morning in Bangkok
    expect(bangkokDay(new Date('2026-12-09T16:59:00Z'))).toBe('2026-12-09');
  });
});

describe('whose deal a row is shown under', () => {
  const deals = [
    { id: 'lost', leadId: 'l1', closed: true }, // the board shows it first
    { id: 'open', leadId: 'l1', closed: false },
    { id: 'only-closed', leadId: 'l2', closed: true },
    { id: 'no-customer', leadId: null, closed: false },
  ];
  const main = mainDeals(deals);
  const onBoard = new Set(deals.map((d) => d.id));

  it('a customer\'s own records go under their open deal, else the first the board shows', () => {
    expect(main.get('l1')).toBe('open');
    expect(main.get('l2')).toBe('only-closed');
    expect(main.size).toBe(2);
  });

  it('a row written on a deal stays on that deal; otherwise its customer\'s main deal; otherwise nowhere', () => {
    expect(ownerDeal({ bookingId: 'lost', leadId: 'l1' }, onBoard, main)).toBe('lost');
    expect(ownerDeal({ bookingId: 'not-on-board', leadId: 'l1' }, onBoard, main)).toBe('open');
    expect(ownerDeal({ leadId: 'l1' }, onBoard, main)).toBe('open');
    expect(ownerDeal({ leadId: 'stranger' }, onBoard, main)).toBeNull();
    expect(ownerDeal({}, onBoard, main)).toBeNull();
  });

  it('groups rows by that deal and leaves out the rows of nobody on the board', () => {
    const g = groupByDeal([{ id: 1, to: 'a' }, { id: 2, to: null }, { id: 3, to: 'a' }, { id: 4, to: 'b' }], (r) => r.to);
    expect([...g].map(([k, rows]) => [k, rows.map((r) => r.id)])).toEqual([['a', [1, 3]], ['b', [4]]]);
  });
});

describe('plans', () => {
  const appt = { id: 'a1', apptDate: new Date('2026-12-15T00:00:00Z'), startTime: new Date('2026-12-15T03:00:00Z'), status: 'confirmed', postponeCount: 0, meetingMode: 'marina_office', projectName: null };

  it('an appointment: its day, its Bangkok time, the meeting, and late once its time passed with nobody marking the arrival', () => {
    expect(appointmentItem(appt, DEAL, ANN, NOW)).toMatchObject({
      id: 'appt-a1', kind: 'plan', label: 'Appointment', title: 'Visit Marina Office', day: '2026-12-15', time: '10:00',
      dealId: 'd1', customerName: 'Anna', who: ANN, overdue: false, status: 'Upcoming',
    });
    const past = { ...appt, apptDate: new Date('2026-12-03T00:00:00Z'), startTime: new Date('2026-12-03T03:00:00Z') };
    expect(appointmentItem(past, DEAL, ANN, NOW)).toMatchObject({ overdue: true, status: 'Late' });
    expect(appointmentItem({ ...past, status: 'completed' }, DEAL, ANN, NOW)).toMatchObject({ overdue: false, status: 'Arrived' });
    expect(appointmentItem({ ...appt, meetingMode: 'project_visit', projectName: 'Samui Hills' }, DEAL, ANN, NOW).title).toBe('Project Visit: Samui Hills');
  });

  const plan = { id: 'v1', nextVisitDate: new Date('2026-12-09T00:00:00Z'), nextVisitTime: null, nextPlanStatus: 'planned', nextAction: 'Show the second unit' };
  it('a visit\'s Next Plan is late as on the card: open, past, on the latest visit, and never on a closed deal', () => {
    expect(visitPlanItem(plan, DEAL, ANN, true, NOW)).toMatchObject({ id: 'plan-v1', kind: 'plan', label: 'Next plan', title: 'Show the second unit', day: '2026-12-09', time: null, overdue: true, status: 'Planned' });
    expect(visitPlanItem(plan, DEAL, ANN, false, NOW).overdue).toBe(false); // a later visit followed it through
    expect(visitPlanItem({ ...plan, nextPlanStatus: 'done' }, DEAL, ANN, true, NOW)).toMatchObject({ overdue: false, status: 'Done' });
    expect(visitPlanItem(plan, { ...DEAL, closed: true }, ANN, true, NOW).overdue).toBe(false);
  });

  it('a Next Plan with a day and no time is owed by the end of that day', () => {
    const today = { ...plan, nextVisitDate: new Date(`${TODAY}T00:00:00Z`) };
    expect(visitPlanItem(today, DEAL, ANN, true, NOW).overdue).toBe(false);
    expect(visitPlanItem({ ...today, nextVisitTime: '09:00' }, DEAL, ANN, true, NOW)).toMatchObject({ overdue: true, time: '09:00' });
  });

  it('the latest visit is the deal\'s own when it has any, else its customer\'s', () => {
    const onDeal = new Map([['d1', new Date('2026-12-04T00:00:00Z')]]);
    const onLead = new Map([['l1', new Date('2026-12-08T00:00:00Z')]]);
    expect(isLatestVisit({ visitAt: new Date('2026-12-04T00:00:00Z') }, DEAL, onDeal, onLead)).toBe(true);
    expect(isLatestVisit({ visitAt: new Date('2026-12-08T00:00:00Z') }, { ...DEAL, id: 'd2' }, onDeal, onLead)).toBe(true);
    expect(isLatestVisit({ visitAt: new Date('2026-12-01T00:00:00Z') }, { ...DEAL, id: 'd2' }, onDeal, onLead)).toBe(false);
  });
});

describe('follow-ups', () => {
  it('the deal\'s Next follow-up sits on its Bangkok day, late from its moment, and never late on a closed deal', () => {
    const at = new Date('2026-12-09T18:30:00Z'); // 01:30 on the 10th in Bangkok
    expect(dealFollowUpItem({ ...DEAL, nextFollowUpAt: at }, ANN, NOW)).toMatchObject({
      id: 'follow-d1', kind: 'follow_up', label: 'Follow-up', day: '2026-12-10', time: '01:30', overdue: true, status: 'Overdue',
    });
    expect(dealFollowUpItem({ ...DEAL, nextFollowUpAt: at, closed: true }, ANN, NOW)!.overdue).toBe(false);
    expect(dealFollowUpItem({ ...DEAL, nextFollowUpAt: new Date('2026-12-20T03:00:00Z') }, ANN, NOW)).toMatchObject({ day: '2026-12-20', overdue: false, status: null });
    expect(dealFollowUpItem(DEAL, ANN, NOW)).toBeNull();
  });

  it('the deal\'s own follow-up task is that follow-up, shown once', () => {
    const due = { ...DEAL, nextFollowUpAt: new Date('2026-12-09T03:00:00Z') };
    expect(mirrorsFollowUp({ type: 'auto' }, due)).toBe(true);
    expect(mirrorsFollowUp({ type: 'manual' }, due)).toBe(false);
    expect(mirrorsFollowUp({ type: 'auto' }, DEAL)).toBe(false); // no follow-up to be: the task is shown itself
  });

  it('a task on the deal is late by the task rule everyone uses, a rolled-over one included', () => {
    const t = { id: 't1', title: 'Call the bank', dueDate: new Date('2026-12-12T00:00:00Z'), dueTime: '09:30', status: 'pending', carryCount: 0 };
    expect(dealTaskItem(t, DEAL, ANN, TODAY)).toMatchObject({ id: 'task-t1', label: 'Task', day: '2026-12-12', time: '09:30', overdue: false, status: 'Pending' });
    expect(dealTaskItem({ ...t, dueDate: new Date('2026-12-10T00:00:00Z') }, DEAL, ANN, TODAY)).toMatchObject({ overdue: true, status: 'Overdue' });
    expect(dealTaskItem({ ...t, dueDate: new Date(`${TODAY}T00:00:00Z`), carryCount: 2 }, DEAL, ANN, TODAY).overdue).toBe(true);
  });

  it('a task on the customer\'s record is open until done or cancelled, and late after its day', () => {
    expect([customerTaskOpen('pending'), customerTaskOpen(null), customerTaskOpen('done'), customerTaskOpen('Cancelled')]).toEqual([true, true, false, false]);
    const r = { id: 'r1', dueDate: new Date('2026-12-05T00:00:00Z'), data: { title: 'Send the price list' }, status: 'pending' };
    expect(customerTaskItem(r, DEAL, ANN, TODAY)).toMatchObject({ id: 'ctask-r1', label: 'Customer task', title: 'Send the price list', day: '2026-12-05', overdue: true });
    expect(customerTaskItem({ ...r, dueDate: new Date(`${TODAY}T00:00:00Z`) }, DEAL, ANN, TODAY).overdue).toBe(false);
  });
});

describe('activities', () => {
  const e = (id: string, at: string, type: ActivityEntry['type'] = 'edits', byName: string | null = 'Ann'): ActivityEntry =>
    ({ id, type, title: id, lines: [], text: null, at: new Date(at), byId: byName ? 'u-ann' : null, byName, byPhoto: null });
  const month = calendarMonth('2026-12')!.instants;

  it('the entries of the month, a Bangkok day at a time, the bare edits folded within each day', () => {
    const out = activityItems(DEAL, [
      e('call', '2026-12-07T03:00:00Z', 'report'),
      e('edit-a', '2026-11-30T17:30:00Z'), e('edit-b', '2026-11-30T17:45:00Z'), // 00:30 and 00:45 on 1 December
      e('edit-c', '2026-12-02T03:00:00Z'),
      e('before', '2026-11-30T16:30:00Z', 'report'), // 23:30 on 30 November
      e('after', '2026-12-31T17:00:00Z', 'report'), // 00:00 on 1 January
    ], month);
    expect(out.map((i) => [i.id, i.day, i.title])).toEqual([
      ['d1:call', '2026-12-07', 'call'],
      ['d1:edit-b', '2026-12-01', '2 edits (the log does not say what)'],
      ['d1:edit-c', '2026-12-02', 'Edited the deal (the log does not say what)'],
    ]);
    expect(out[0]).toMatchObject({ kind: 'activity', label: 'Report', time: '10:00', who: ANN, overdue: false });
  });
});

describe('the month in order, and its cap', () => {
  const item = (id: string, kind: CalendarItem['kind'], day: string, at: string | null = null): CalendarItem => ({
    id, kind, label: kind, title: id, day, time: null, at: at ? new Date(at) : null, dealId: 'd1', customerName: 'Anna', who: null, overdue: false, status: null,
  });

  it('by day; plans, then follow-ups, then what was done; by time, a day without one first', () => {
    const list = [
      item('done', 'activity', '2026-12-02', '2026-12-02T01:00:00Z'), item('late', 'plan', '2026-12-02', '2026-12-02T05:00:00Z'),
      item('early', 'plan', '2026-12-02', '2026-12-02T02:00:00Z'), item('allday', 'plan', '2026-12-02'), item('first', 'follow_up', '2026-12-01'),
    ].sort(byDayAndKind);
    expect(list.map((i) => i.id)).toEqual(['first', 'allday', 'early', 'late', 'done']);
  });

  it('keeps every plan and follow-up, and what was done from the 1st on, and says it cut', () => {
    const items = [
      item('a3', 'activity', '2026-12-03'), item('p', 'plan', '2026-12-28'), item('a1', 'activity', '2026-12-01'),
      item('f', 'follow_up', '2026-12-20'), item('a2', 'activity', '2026-12-02'),
    ];
    expect(capItems(items, 10)).toMatchObject({ cut: false });
    const capped = capItems(items, 4);
    expect(capped.cut).toBe(true);
    expect(capped.items.map((i) => i.id)).toEqual(['a1', 'a2', 'f', 'p']);
    expect(countByKind(capped.items)).toEqual({ plan: 1, follow_up: 1, activity: 2 });
    expect(CALENDAR_CAP.items).toBeGreaterThan(LIST_CAP.board);
  });
});

// ── The service, against rows in memory ─────────────────────────────────────

const at = (s: string) => new Date(s);
const STAGES = [
  { key: 'open', label: 'Open', isWon: false, isLost: false, isActive: true, sortOrder: 1 },
  { key: 'negotiation', label: 'Negotiation', isWon: false, isLost: false, isActive: true, sortOrder: 2 },
  { key: 'lost', label: 'Lost', isWon: false, isLost: true, isActive: true, sortOrder: 9 },
];
const deal = (id: string, over: Row) => ({
  id, bookingNo: id.toUpperCase(), dealName: null, status: 'open', subStatus: null, customerName: 'Anna', customerPhone: null, customerSource: null, agencyId: null,
  leadId: 'l1', saleId: 'u-ann', closerId: null, createdById: 'u-ann', nextFollowUpAt: null, soldAt: null, deletedAt: null, dataScope: null,
  holdNote: null, holdNoteAt: null, holdNoteById: null, unitIds: [], labels: [], interestedProjects: [], projectName: null, unit: null, expireDate: null,
  createdAt: at('2026-11-01T00:00:00Z'), updatedAt: at('2026-12-01T00:00:00Z'), ...over,
});
const DEALS = [
  // Anna's lost deal comes first on the board (updated last); her open deal is the one her records go under
  deal('d-old', { status: 'lost', updatedAt: at('2026-12-09T00:00:00Z') }),
  deal('d-new', { nextFollowUpAt: at('2026-12-09T18:30:00Z') }),
  deal('d-ben', { leadId: 'l2', customerName: 'Bao', saleId: 'u-ben', createdById: 'u-ben', nextFollowUpAt: at('2026-12-20T03:00:00Z') }),
  // not on the Online Pipeline: a walk-in, an imported deal, a removed one
  deal('d-walkin', { leadId: 'l3', customerName: 'Walk-in', customerSource: 'walk_in', nextFollowUpAt: at('2026-12-15T03:00:00Z') }),
  deal('d-legacy', { leadId: 'l2', saleId: 'u-ben', dataScope: 'legacy', nextFollowUpAt: at('2026-12-15T03:00:00Z') }),
  deal('d-gone', { deletedAt: at('2026-12-01T00:00:00Z'), nextFollowUpAt: at('2026-12-15T03:00:00Z') }),
];
const VISITS = [
  { id: 'v1', bookingId: 'd-old', leadId: 'l1', deletedAt: null, visitNo: 'V-1', visitAt: at('2026-12-02T04:00:00Z'), note: 'Liked the sea view', saleId: 'u-ann', createdById: 'u-ann', nextVisitDate: at('2026-12-08T00:00:00Z'), nextVisitTime: '14:00', nextPlanStatus: 'planned', nextAction: 'Bring the price list', photos: [], discussionTopics: [] },
  { id: 'v2', bookingId: null, leadId: 'l2', deletedAt: null, visitNo: 'V-2', visitAt: at('2026-12-04T04:00:00Z'), note: 'Asked about financing', saleId: 'u-ben', createdById: 'u-ben', nextVisitDate: at('2026-12-09T00:00:00Z'), nextVisitTime: null, nextPlanStatus: 'planned', nextAction: 'Call back with the bank', photos: [], discussionTopics: [] },
  { id: 'v3', bookingId: null, leadId: 'l2', deletedAt: null, visitNo: 'V-3', visitAt: at('2026-11-20T04:00:00Z'), note: 'First visit', saleId: 'u-ben', createdById: 'u-ben', nextVisitDate: at('2026-12-05T00:00:00Z'), nextVisitTime: null, nextPlanStatus: 'planned', nextAction: null, photos: [], discussionTopics: [] },
  { id: 'v4', bookingId: null, leadId: 'l2', deletedAt: null, visitNo: 'V-4', visitAt: at('2026-11-21T04:00:00Z'), note: null, saleId: 'u-ben', createdById: 'u-ben', nextVisitDate: at('2026-12-06T00:00:00Z'), nextVisitTime: null, nextPlanStatus: 'cancelled', nextAction: 'Dropped', photos: [], discussionTopics: [] },
];

function world(over: Row = {}) {
  const visits = table(VISITS);
  const employees = [
    { id: 'e-ann', userId: 'u-ann', name: 'Ann', isActive: true, teamId: null, position: 'sales', directReports: [] },
    { id: 'e-ben', userId: 'u-ben', name: 'Ben', isActive: true, teamId: null, position: 'sales', directReports: [] },
    { id: 'e-mg', userId: 'u-mg', name: 'Mia', isActive: true, teamId: null, position: 'manager', directReports: [] },
  ];
  const db: Row = {
    dealStage: table(STAGES),
    dealsSetting: { findUnique: async () => null },
    booking: table(DEALS),
    customerLead: table([
      { id: 'l1', name: 'Anna', leadType: 'online', ownerIds: ['e-ann'], closerIds: [], teamId: null, nationality: null, qualBudget: null },
      { id: 'l2', name: 'Bao', leadType: 'online', ownerIds: ['e-ben'], closerIds: [], teamId: null, nationality: null, qualBudget: null },
      { id: 'l3', name: 'Walk-in', leadType: 'walk_in', ownerIds: ['e-ann'], closerIds: [], teamId: null, nationality: null, qualBudget: null },
    ]),
    appointment: table([
      { id: 'a1', leadId: 'l1', deletedAt: null, apptDate: at('2026-12-15T00:00:00Z'), startTime: at('2026-12-15T03:00:00Z'), status: 'confirmed', postponeCount: 0, meetingMode: 'marina_office', projectName: null, saleId: 'u-ann' },
      { id: 'a2', leadId: 'l1', deletedAt: null, apptDate: at('2026-12-16T00:00:00Z'), startTime: at('2026-12-16T03:00:00Z'), status: 'cancelled', postponeCount: 0, meetingMode: 'marina_office', projectName: null, saleId: 'u-ann' },
      { id: 'a3', leadId: 'l1', deletedAt: null, apptDate: at('2026-11-28T00:00:00Z'), startTime: at('2026-11-28T03:00:00Z'), status: 'confirmed', postponeCount: 0, meetingMode: 'marina_office', projectName: null, saleId: 'u-ann' },
      { id: 'a4', leadId: 'l1', deletedAt: null, apptDate: at('2026-12-03T00:00:00Z'), startTime: at('2026-12-03T03:00:00Z'), status: 'pending', postponeCount: 0, meetingMode: 'online_meeting', projectName: null, saleId: null },
      { id: 'a5', leadId: 'l3', deletedAt: null, apptDate: at('2026-12-15T00:00:00Z'), startTime: at('2026-12-15T03:00:00Z'), status: 'confirmed', postponeCount: 0, meetingMode: 'marina_office', projectName: null, saleId: 'u-ann' },
    ]),
    officeVisit: {
      ...visits,
      groupBy: async ({ by, where }: Row) => {
        const key = by[0] as string;
        const out = new Map<string, Date>();
        for (const v of await visits.findMany({ where })) {
          if (!v[key]) continue;
          const prev = out.get(v[key]);
          if (!prev || v.visitAt > prev) out.set(v[key], v.visitAt);
        }
        return [...out].map(([k, visitAt]) => ({ [key]: k, _max: { visitAt } }));
      },
    },
    customerRecord: table([
      { id: 'r1', customerLeadId: 'l1', kind: 'event', status: null, dueDate: at('2026-12-18T00:00:00Z'), data: { title: 'Show the pool villa' }, createdById: 'u-ann', createdAt: at('2026-11-20T00:00:00Z') },
      { id: 'r2', customerLeadId: 'l1', kind: 'task', status: 'pending', dueDate: at('2026-12-05T00:00:00Z'), data: { title: 'Send the price list' }, createdById: 'u-ann', createdAt: at('2026-11-20T00:00:00Z') },
      { id: 'r3', customerLeadId: 'l1', kind: 'task', status: 'done', dueDate: at('2026-12-06T00:00:00Z'), data: { title: 'Done already' }, createdById: 'u-ann', createdAt: at('2026-11-20T00:00:00Z') },
      { id: 'r4', customerLeadId: 'l1', kind: 'note', status: null, dueDate: null, data: { note: 'Prefers LINE' }, createdById: 'u-ann', createdAt: at('2026-12-07T02:00:00Z') },
    ]),
    task: table([
      { id: 't1', dealId: 'd-new', type: 'auto', title: 'Follow up deal: Anna', dueDate: at('2026-12-09T00:00:00Z'), dueTime: null, status: 'pending', carryCount: 0, assignedToId: 'e-ann', assigneeIds: ['e-ann'], privateOwnerId: null, createdById: 'u-ann' },
      { id: 't2', dealId: 'd-new', type: 'manual', title: 'Call the bank', dueDate: at('2026-12-12T00:00:00Z'), dueTime: '09:30', status: 'pending', carryCount: 0, assignedToId: 'e-ann', assigneeIds: ['e-ann'], privateOwnerId: null, createdById: 'u-ann' },
      { id: 't3', dealId: 'd-ben', type: 'manual', title: 'A private matter', dueDate: at('2026-12-14T00:00:00Z'), dueTime: null, status: 'pending', carryCount: 0, assignedToId: 'e-boss', assigneeIds: ['e-boss'], privateOwnerId: 'e-boss', createdById: 'u-boss' },
      { id: 't4', dealId: 'd-new', type: 'manual', title: 'Finished', dueDate: at('2026-12-02T00:00:00Z'), dueTime: null, status: 'done', carryCount: 0, assignedToId: 'e-ann', assigneeIds: ['e-ann'], privateOwnerId: null, createdById: 'u-ann' },
    ]),
    auditLog: table([
      { id: 'log1', entity: 'deal', entityId: 'd-new', action: 'update', userId: 'u-ann', createdAt: at('2026-12-10T08:00:00Z'), metadata: { before: { stage: 'open' }, after: { stage: 'negotiation' } } },
      { id: 'log2', entity: 'deal', entityId: 'd-new', action: 'update', userId: 'u-ann', createdAt: at('2026-11-30T16:30:00Z'), metadata: {} },
      { id: 'log3', entity: 'deal', entityId: 'd-new', action: 'update', userId: 'u-ann', createdAt: at('2026-11-30T17:30:00Z'), metadata: {} },
      { id: 'log4', entity: 'deal', entityId: 'd-new', action: 'update', userId: 'u-ben', createdAt: at('2026-11-30T17:45:00Z'), metadata: {} },
      { id: 'log5', entity: 'deal', entityId: 'd-walkin', action: 'update', userId: 'u-ann', createdAt: at('2026-12-10T08:00:00Z'), metadata: { remark: 'not on this board' } },
    ]),
    dealFollowUp: table([]),
    conversationLog: table([]),
    callHistory: table([
      { id: 'c1', leadId: 'l1', direction: 'outbound', startedAt: at('2026-12-07T03:00:00Z'), createdAt: at('2026-12-07T03:00:00Z'), durationSec: 120, summary: 'Asked about payment', followUp: null, employeeId: 'e-ann', createdById: null },
    ]),
    user: table([{ id: 'u-ann', name: 'Ann', photoUrl: null }, { id: 'u-ben', name: 'Ben', photoUrl: null }, { id: 'u-mg', name: 'Mia', photoUrl: null }]),
    employee: { ...table(employees), findUnique: async ({ where }: Row) => employees.find((x) => x.id === where.id) ?? null },
    team: table([]),
    agency: table([]), unit: table([]),
    ...over,
  };
  const deals = new DealsService(db as never, { log: async () => {} } as never, { emitChange: () => {} } as never, {} as never, {} as never);
  return { db, svc: new DealCalendarService(db as never, deals), deals };
}
const MANAGER = { id: 'u-mg', role: 'manager', activeRole: 'manager', employeeId: 'e-mg' } as never;
const BEN = { id: 'u-ben', role: 'sales', activeRole: 'sales', employeeId: 'e-ben' } as never;
const ids = (out: { items: CalendarItem[] }) => out.items.map((i) => i.id);
const find = (out: { items: CalendarItem[] }, id: string) => out.items.find((i) => i.id === id)!;

describe('the calendar of the Online Pipeline', () => {
  it('covers the board\'s deals only: not the Sales team\'s, not the imported, not the removed', async () => {
    const out = await world().svc.month(MANAGER, { month: '2026-12', pipeline: 'online' }, NOW);
    expect(out.deals).toBe(3);
    expect(new Set(out.items.map((i) => i.dealId))).toEqual(new Set(['d-old', 'd-new', 'd-ben']));
    expect(out).toMatchObject({ month: '2026-12', today: TODAY, truncated: false, cap: LIST_CAP.board, cut: false, missing: [] });
  });

  it('plans: the customer\'s appointments and the Next Plans of their visits, under the right deal', async () => {
    const out = await world().svc.month(MANAGER, { month: '2026-12', pipeline: 'online' }, NOW);
    const plans = out.items.filter((i) => i.kind === 'plan').map((i) => [i.id, i.dealId, i.day, i.time, i.overdue]);
    expect(plans).toEqual([
      ['appt-a4', 'd-new', '2026-12-03', '10:00', true], // its time passed and nobody marked the arrival
      ['plan-v3', 'd-ben', '2026-12-05', null, false], // a later visit followed it through
      ['plan-v1', 'd-old', '2026-12-08', '14:00', false], // written on the lost deal: it stays there, and a lost deal owes nothing
      ['plan-v2', 'd-ben', '2026-12-09', null, true],
      ['appt-a1', 'd-new', '2026-12-15', '10:00', false],
      ['event-r1', 'd-new', '2026-12-18', null, false],
    ]);
    // the appointment's own seller, else the deal's
    expect(find(out, 'appt-a1').who).toEqual({ userId: 'u-ann', name: 'Ann' });
    expect(find(out, 'appt-a4').who).toEqual({ userId: 'u-ann', name: 'Ann' });
  });

  it('follow-ups: the Next follow-up on its Bangkok day, open tasks on the deal and the customer, the follow-up task once', async () => {
    const out = await world().svc.month(MANAGER, { month: '2026-12', pipeline: 'online' }, NOW);
    const follow = out.items.filter((i) => i.kind === 'follow_up').map((i) => [i.id, i.dealId, i.day, i.time, i.overdue]);
    expect(follow).toEqual([
      ['ctask-r2', 'd-new', '2026-12-05', null, true],
      ['follow-d-new', 'd-new', '2026-12-10', '01:30', true],
      ['task-t2', 'd-new', '2026-12-12', '09:30', false],
      ['follow-d-ben', 'd-ben', '2026-12-20', '10:00', false],
    ]);
    expect(find(out, 'task-t2').who).toEqual({ userId: 'u-ann', name: 'Ann' });
    // t1 is the deal's follow-up itself, t3 is private to somebody else, t4 is done, r3 is done
    for (const gone of ['task-t1', 'task-t3', 'task-t4', 'ctask-r3']) expect(ids(out)).not.toContain(gone);
  });

  it('activities: the deal dialog\'s history within the month, each of the customer\'s once', async () => {
    const out = await world().svc.month(MANAGER, { month: '2026-12', pipeline: 'online' }, NOW);
    const done = out.items.filter((i) => i.kind === 'activity').map((i) => [i.id, i.day, i.title, i.who?.name ?? null]);
    expect(done).toEqual([
      ['d-new:log4', '2026-12-01', '2 edits (the log does not say what)', null],
      ['d-old:visit-v1', '2026-12-02', 'Office visit V-1', 'Ann'],
      ['d-ben:visit-v2', '2026-12-04', 'Office visit V-2', 'Ben'],
      ['d-new:record-r4', '2026-12-07', 'Note on the customer', 'Ann'], // 09:00
      ['d-new:call-c1', '2026-12-07', 'Call out, 2 min', 'Ann'], // 10:00
      ['d-new:log1', '2026-12-10', 'Moved from Open to Negotiation', 'Ann'],
    ]);
    expect(out.counts).toEqual({ plan: 6, follow_up: 4, activity: 6 });
  });

  it('a salesperson sees only what the board lets them see', async () => {
    const { svc, db } = world();
    const out = await svc.month(BEN, { month: '2026-12', pipeline: 'online' }, NOW);
    expect(out.deals).toBe(1);
    expect(new Set(out.items.map((i) => i.dealId))).toEqual(new Set(['d-ben']));
    expect(ids(out)).toEqual(expect.arrayContaining(['plan-v2', 'follow-d-ben', 'd-ben:visit-v2']));
    // the board's own read carried the sight rule
    const read = (db.booking.asked as Row[]).find((w) => JSON.stringify(w).includes('"customerSource":"online"'))!;
    expect(JSON.stringify(read)).toContain('"saleId":{"in":["u-ben"]}');
  });

  it('the board\'s other filters narrow it the same way', async () => {
    const out = await world().svc.month(MANAGER, { month: '2026-12', pipeline: 'online', owner: 'u-ben' }, NOW);
    expect(new Set(out.items.map((i) => i.dealId))).toEqual(new Set(['d-ben']));
    const stage = await world().svc.month(MANAGER, { month: '2026-12', pipeline: 'online', stages: 'lost' }, NOW);
    expect(new Set(stage.items.map((i) => i.dealId))).toEqual(new Set(['d-old']));
    // with only the lost deal on the board, Anna's own records go under it
    expect(ids(stage)).toEqual(expect.arrayContaining(['appt-a1', 'd-old:call-c1']));
  });

  it('a source that cannot be read is named, and the rest of the month stands', async () => {
    const out = await world({ callHistory: { findMany: async () => { throw new Error('down'); } } }).svc.month(MANAGER, { month: '2026-12', pipeline: 'online' }, NOW);
    expect(out.missing).toEqual(['calls']);
    expect(ids(out)).not.toContain('d-new:call-c1');
    expect(ids(out)).toContain('follow-d-new');
  });

  it('asks for a month, and nothing is read without one', async () => {
    const { svc, db } = world();
    await expect(svc.month(MANAGER, { month: '2026-13' }, NOW)).rejects.toThrow(BadRequestException);
    await expect(svc.month(MANAGER, {}, NOW)).rejects.toThrow(BadRequestException);
    expect(db.booking.asked).toHaveLength(0);
  });
});

describe('the route', () => {
  it('is open to every internal role that opens the board, not to an outside agency account', () => {
    const roles: string[] = Reflect.getMetadata(ROLES_KEY, DealsController.prototype.calendar);
    expect(roles).toEqual(expect.arrayContaining(['admin', 'manager', 'super_admin', 'closer', 'sales', 'staff', 'read_only']));
    expect(roles).not.toContain('agency_user');
  });

  it('is declared before `:id`, so "calendar" is never read as a deal id', () => {
    const src = readFileSync(join(__dirname, '../../src/deals/deals.controller.ts'), 'utf8');
    expect(src.indexOf("@Get('calendar')")).toBeGreaterThan(-1);
    expect(src.indexOf("@Get('calendar')")).toBeLessThan(src.indexOf("@Get(':id')"));
  });

  it('reads the deals through the board\'s own query', () => {
    const src = readFileSync(join(__dirname, '../../src/deals/deal-calendar.service.ts'), 'utf8');
    expect(src).toContain('this.deals.boardRows(user, filters, { elsewhere: false })');
    const board = readFileSync(join(__dirname, '../../src/deals/deals.service.ts'), 'utf8');
    expect(board).toContain('await this.boardRows(user, f);');
  });
});

// ── The page ────────────────────────────────────────────────────────────────

const it_ = (over: Partial<PipelineCalendarItem>): PipelineCalendarItem => ({
  id: 'x', kind: 'plan', label: 'Appointment', title: 'Visit Marina Office', day: '2026-12-15', time: '10:00', at: null, dealId: 'd1',
  customerName: 'Anna', who: { userId: 'u-ann', name: 'Ann' }, overdue: false, status: 'Upcoming', ...over,
});

describe('the page\'s own rules', () => {
  it('a view in the address is one of the three, else none', () => {
    expect(BOARD_VIEWS).toEqual(['kanban', 'list', 'calendar']);
    expect([boardViewOf('calendar'), boardViewOf('list'), boardViewOf('grid'), boardViewOf(null)]).toEqual(['calendar', 'list', null, null]);
  });

  it('a month in the address, else this month', () => {
    expect([calendarMonthOf('2026-11', '2026-12'), calendarMonthOf('2026-13', '2026-12'), calendarMonthOf(null, '2026-12')]).toEqual(['2026-11', '2026-12', '2026-12']);
  });

  it('the chips turn kinds on and off; a phone lists the days that have something, in order', () => {
    const items = [it_({ id: 'b', day: '2026-12-20', kind: 'activity' }), it_({ id: 'a', day: '2026-12-03' }), it_({ id: 'c', day: '2026-12-03', kind: 'follow_up' }), it_({ id: 'nov', day: '2026-11-30' })];
    expect(shownItems(items, new Set(['plan'])).map((i) => i.id)).toEqual(['a', 'nov']);
    expect(daysWithItems(items, '2026-12').map((d) => [d.day, d.items.map((i) => i.id)])).toEqual([['2026-12-03', ['a', 'c']], ['2026-12-20', ['b']]]);
  });

  it('a colour per kind, red when overdue, and a line that says what, when, how it stands and whose', () => {
    expect([itemColor(it_({})), itemColor(it_({ kind: 'follow_up' })), itemColor(it_({ kind: 'activity' })), itemColor(it_({ overdue: true }))]).toEqual(['info', 'warning', 'success', 'error']);
    expect(itemSummary(it_({}))).toBe('Appointment: Visit Marina Office · 10:00 · Upcoming · Ann');
    expect(itemSummary(it_({ overdue: true, status: 'Late', who: null, time: null }))).toBe('Appointment: Visit Marina Office · Overdue');
  });

  const read = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8').replace(/\r\n/g, '\n');
  const PAGE = read('pages', 'DealsPage.tsx');
  const CAL = read('components', 'deal', 'PipelineCalendar.tsx');

  it('the board switches to it beside Kanban and Table, keeps it in the address, and adds a history entry', () => {
    expect(PAGE).toMatch(/<ToggleButton value="calendar" aria-label="Calendar view">/);
    expect(PAGE).toMatch(/boardViewOf\(sp\.get\('view'\)\)/);
    const set = PAGE.slice(PAGE.indexOf('const setView = '), PAGE.indexOf('const setView = ') + 160);
    expect(set).toMatch(/n\.set\('view', v\)/);
    expect(set).not.toMatch(/replace: true/);
  });

  it('asks with the board\'s own filters and opens the deal a card opens', () => {
    expect(PAGE).toContain("api.get<Board>('/deals/board', { params: boardParams })");
    expect(PAGE).toContain('<PipelineCalendar params={boardParams} onOpen={setOpenDealId} />');
  });

  it('is the shared month grid, with the newest answer only, a list on a phone and the day behind "+N more"', () => {
    expect(CAL).toMatch(/<MonthCalendar[\s\S]*onMore=\{setDay\}/);
    expect(CAL).toMatch(/if \(mine === asked\.current\)/);
    expect(CAL).toMatch(/useMediaQuery\(theme\.breakpoints\.down\('md'\)\)/);
    expect(CAL).toMatch(/setSp\(n, \{ replace: true \}\)/); // stepping months is not a history entry each
  });
});
