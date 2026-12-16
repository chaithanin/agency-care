import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ViewingJourneyService } from '../../src/viewing-journey/viewing-journey.service';
import { SellerFollowUpService } from '../../src/seller-follow-up/seller-follow-up.service';
import { CustomerSightService } from '../../src/common/customer-sight';
import { FOLLOW_UP_SOURCE } from '../../src/seller-follow-up/seller-follow-up.rules';
import { memoryDb, type Row } from '../support/memory-db';

/**
 * The after-viewing journey on a database that remembers, with the REAL follow-up ring and the REAL
 * customer sight: a step is rung by the code that rings every follow-up, and a seller sees only their own.
 */
beforeAll(() => { jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined); });

const bkk = (day: string, time: string) => new Date(`${day}T${time}:00+07:00`);
const NOW = bkk('2026-12-15', '16:00');

const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any;
const ANNA = { id: 'u-anna', role: 'sales', activeRole: 'sales', employeeId: 'e-anna' } as any;
const BEN = { id: 'u-ben', role: 'sales', activeRole: 'sales', employeeId: 'e-ben' } as any;

const viewing = (id: string, over: Row = {}): Row => ({
  id, visitAt: bkk('2026-12-15', '14:00'), leadId: 'l1', bookingId: null, agencyId: 'ag1', customerName: 'Somchai',
  saleId: 'u-anna', saleIds: ['u-anna'], followUpResponsibleId: null, meetingMode: 'project_visit', visitType: 'customer_visit', deletedAt: null, ...over,
});

function world(tables: Record<string, Row[]> = {}, opts: { switchRow?: boolean; gateOff?: string[] } = {}) {
  const db = memoryDb({
    agency: [{ id: 'ag1', name: 'Siam Property' }, { id: 'ag2', name: 'Bangkok Homes' }],
    employee: [
      { id: 'e-anna', userId: 'u-anna', name: 'Anna', isActive: true, teamId: null },
      { id: 'e-ben', userId: 'u-ben', name: 'Ben', isActive: true, teamId: null },
    ],
    user: [{ id: 'u-anna', name: 'Anna' }, { id: 'u-ben', name: 'Ben' }],
    customerLead: [
      { id: 'l1', name: 'Somchai', ownerIds: ['e-anna'], closerIds: [], teamId: null, agencyId: 'ag1', status: 'active', dataScope: 'operational' },
      { id: 'l2', name: 'Malee', ownerIds: ['e-ben'], closerIds: [], teamId: null, agencyId: 'ag2', status: 'active', dataScope: 'operational' },
    ],
    booking: [], officeVisit: [], viewingJourney: [], viewingJourneyStep: [], task: [], sellerFollowUp: [], visitPlan: [], team: [], followUpTask: [],
    notificationSetting: opts.switchRow === false ? [] : [{ notifType: 'viewing_journey', isEnabled: true }],
    ...tables,
  }, {
    unique: { viewingJourney: ['visitId'], viewingJourneyStep: ['journeyId', 'seq'], sellerFollowUp: ['originType', 'originId'] },
    defaults: {
      viewingJourney: () => ({ status: 'open', outcome: null, note: null, endedAt: null, endedById: null, dealId: null, agencyId: null, employeeId: null, userId: null }),
      viewingJourneyStep: () => ({ activatedAt: null, doneAt: null, doneById: null, outcome: null, note: null, taskId: null, employeeId: null, userId: null }),
      sellerFollowUp: () => ({ planId: null, taskId: null, followUpTaskId: null, employeeId: null, userId: null, action: null, nextRingAt: null, ringCount: 0, lastRungAt: null, answeredAt: null, closedAt: null }),
      task: () => ({ status: 'pending', privateOwnerId: null, sourceType: null, sourceId: null, doneAt: null }),
    },
    relations: {
      viewingJourneyStep: (s, t) => ({ journey: t.viewingJourney.find((j) => j.id === s.journeyId) ?? null }),
      viewingJourney: (j, t) => ({ steps: t.viewingJourneyStep.filter((s) => s.journeyId === j.id).sort((a, b) => a.seq - b.seq) }),
      task: (k, t) => ({ assignedTo: t.employee.find((e) => e.id === k.assignedToId) ?? null }),
    },
  });
  (db as any).migrationsDone = true;
  const off = new Set(opts.gateOff ?? []);
  const gate = { isOn: jest.fn(async (k: string) => !off.has(k)), channelOn: jest.fn(async () => true) };
  const sent: Array<{ how: string; userId: string; title?: string; link?: string }> = [];
  const realtime = { emitChange: jest.fn(), emitToUser: jest.fn((userId: string, event: string) => sent.push({ how: event, userId })) };
  const notif = { createInAppFor: jest.fn(async (_k: string, userId: string, title: string, _b: string, _t: string, link: string) => sent.push({ how: 'bell', userId, title, link })) };
  const push = { sendToUser: jest.fn(async (userId: string, p: Row) => sent.push({ how: 'push', userId, title: p.title, link: p.link })) };
  const audit = { log: jest.fn() };
  const followUps = new SellerFollowUpService(db as any, audit as any, realtime as any, notif as any, push as any, gate as any);
  const sight = new CustomerSightService(db as any, { employeeIdFor: async (u: any) => u.employeeId ?? null } as any);
  const deals = { report: jest.fn(async () => ({ salesRows: [], totals: { customers: 0 }, truncated: false })) };
  const svc = new ViewingJourneyService(db as any, audit as any, realtime as any, gate as any, sight, followUps, deals as any);
  const t = db.tables;
  return { db, t, svc, followUps, gate, sent, audit, deals, off };
}

describe('starting a journey', () => {
  it('a viewing starts one journey with its first five steps, for the customer\'s seller', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    const r = await w.svc.tick(NOW);
    expect(r.started).toBe(1);
    expect(w.t.viewingJourney).toHaveLength(1);
    expect(w.t.viewingJourney[0]).toMatchObject({ visitId: 'v1', leadId: 'l1', agencyId: 'ag1', userId: 'u-anna', employeeId: 'e-anna', customerName: 'Somchai', status: 'open' });
    expect(w.t.viewingJourneyStep.map((s) => s.kind)).toEqual(['1h', '1d', '2d', '1w', '1m']);
  });

  it('is idempotent: a second run, or the same viewing twice, adds nothing', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    await w.svc.tick(NOW);
    await w.svc.tick(NOW);
    await w.svc.tick(new Date(NOW.getTime() + 60_000));
    expect(w.t.viewingJourney).toHaveLength(1);
    expect(w.t.viewingJourneyStep).toHaveLength(5);
    expect(w.t.sellerFollowUp).toHaveLength(2); // 1 hour and 1 day are within a day: each set up once
    expect(w.t.task).toHaveLength(2);
  });

  it('only viewings with a customer: an office meeting, a deleted visit, a visit with no customer start nothing', async () => {
    const w = world({
      officeVisit: [
        viewing('v-office', { meetingMode: 'marina_office' }),
        viewing('v-gone', { deletedAt: NOW }),
        viewing('v-nobody', { leadId: null }),
        viewing('v-old', { visitAt: bkk('2026-12-10', '10:00') }),
      ],
    });
    expect((await w.svc.tick(NOW)).started).toBe(0);
    expect(w.t.viewingJourney).toHaveLength(0);
  });

  it('the customer of the deal, when the visit names only the deal', async () => {
    const w = world({ officeVisit: [viewing('v1', { leadId: null, bookingId: 'd1', saleId: null, saleIds: [] })], booking: [{ id: 'd1', leadId: 'l2', saleId: 'u-ben', deletedAt: null }] });
    await w.svc.tick(NOW);
    expect(w.t.viewingJourney[0]).toMatchObject({ leadId: 'l2', dealId: 'd1', userId: 'u-ben' });
  });

  it('a newer viewing ends the older journey ("replaced") and its rings; an older one starts nothing', async () => {
    const w = world({ officeVisit: [viewing('v1', { visitAt: bkk('2026-12-13', '10:00') })] });
    await w.svc.tick(bkk('2026-12-13', '12:00'));
    const first = w.t.viewingJourney[0];
    expect(w.t.sellerFollowUp.length).toBeGreaterThan(0);
    w.t.officeVisit.push(viewing('v2'));
    w.t.officeVisit.push(viewing('v0', { visitAt: bkk('2026-12-12', '10:00') }));
    const r = await w.svc.tick(NOW);
    expect(r).toMatchObject({ started: 1, replaced: 1 });
    expect(w.t.viewingJourney.find((j) => j.id === first.id)).toMatchObject({ status: 'ended', outcome: 'replaced' });
    expect(w.t.viewingJourney.filter((j) => j.status === 'open').map((j) => j.visitId)).toEqual(['v2']);
    expect(w.t.viewingJourney.some((j) => j.visitId === 'v0')).toBe(false);
    // the old journey's rings and tasks are closed
    const oldSteps = w.t.viewingJourneyStep.filter((s) => s.journeyId === first.id);
    expect(oldSteps.every((s) => s.doneAt)).toBe(true);
    for (const s of oldSteps.filter((x) => x.taskId)) {
      expect(w.t.task.find((k) => k.id === s.taskId)!.status).toBe('cancelled');
      expect(w.t.sellerFollowUp.find((f) => f.originId === s.id)!.closedAt).toBeTruthy();
    }
  });

  it('a closed customer starts no journey', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    w.t.customerLead[0].status = 'lost';
    await w.svc.tick(NOW);
    expect(w.t.viewingJourney).toHaveLength(0);
  });
});

describe('a step: its task, its ring, and the follow-up ring that rings it', () => {
  it('the task is a follow-up task, due at the step\'s time, for the seller, already "time-reminded"', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    await w.svc.tick(NOW);
    const step1 = w.t.viewingJourneyStep.find((s) => s.seq === 1)!;
    const ring = w.t.sellerFollowUp.find((f) => f.originId === step1.id)!;
    expect(ring).toMatchObject({ originType: 'journey_step', rootType: 'office_visit', rootId: 'v1', userId: 'u-anna', employeeId: 'e-anna', taskId: step1.taskId });
    expect(ring.nextRingAt).toEqual(bkk('2026-12-15', '15:00'));
    const task = w.t.task.find((k) => k.id === step1.taskId)!;
    expect(task).toMatchObject({
      title: 'Viewing follow-up (1 hour) — Somchai', dueTime: '15:00', assignedToId: 'e-anna', assigneeIds: ['e-anna'],
      customerLeadId: 'l1', tag: 'followup', sourceType: FOLLOW_UP_SOURCE, sourceId: ring.id, status: 'pending',
    });
    expect(task.dueDate).toEqual(new Date('2026-12-15T00:00:00Z'));
    expect(task.timeRemindedAt).toEqual(NOW);
    // steps further than a day ahead wait
    expect(w.t.viewingJourneyStep.filter((s) => s.activatedAt).map((s) => s.seq)).toEqual([1, 2]);
  });

  it('rings through the existing follow-up ring, with a link to its task', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    await w.svc.tick(NOW);
    expect(await w.followUps.ringDue(NOW)).toBe(1);
    const step1 = w.t.viewingJourneyStep.find((s) => s.seq === 1)!;
    expect(w.sent).toEqual(expect.arrayContaining([
      { how: 'bell', userId: 'u-anna', title: 'Follow up now: Somchai', link: `/management/tasks/${step1.taskId}` },
      { how: 'followup:ring', userId: 'u-anna' },
    ]));
  });

  it('switched off: the job reads nothing, and journey steps no longer ring - other follow-ups still do', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    await w.svc.tick(NOW);
    w.off.add('viewing_journey');
    w.t.sellerFollowUp.push({ id: 'other', originType: 'office_visit', originId: 'v9', rootType: 'office_visit', rootId: 'v9', employeeId: 'e-ben', userId: 'u-ben', action: 'call', dueAt: NOW, nextRingAt: NOW, ringCount: 0, lastRungAt: null, answeredAt: null, closedAt: null, planId: null, taskId: null, followUpTaskId: null });
    w.t.officeVisit.push({ ...viewing('v9'), customerName: 'Walk-in' });
    expect(await w.followUps.ringDue(NOW)).toBe(1);
    expect(w.sent.filter((s) => s.how === 'bell').map((s) => s.userId)).toEqual(['u-ben']);
    expect(await w.svc.switchedOn()).toBe(false);
  });

  it('the switch starts Off: with no row of its own saying On, nothing starts', async () => {
    const w = world({ officeVisit: [viewing('v1')] }, { switchRow: false });
    expect(await w.svc.switchedOn()).toBe(false);
    await w.svc.journeyCron();
    expect(w.t.viewingJourney).toHaveLength(0);
    const off = world({ officeVisit: [viewing('v1')] });
    off.t.notificationSetting[0].isEnabled = false;
    expect(await off.svc.switchedOn()).toBe(false);
    const early = world({ officeVisit: [viewing('v1')] });
    (early.db as any).migrationsDone = false;
    expect(await early.svc.switchedOn()).toBe(false);
  });

  it('a step found more than 12 hours late is marked missed and never rung', async () => {
    const w = world({ officeVisit: [viewing('v1', { visitAt: bkk('2026-12-13', '09:00') })] });
    await w.svc.tick(NOW); // 1 hour (12-13 10:00) is long past; 1 day (12-14 09:00) too; 2 days (12-15 09:00) is 7 hours late
    const by = (seq: number) => w.t.viewingJourneyStep.find((s) => s.seq === seq)!;
    expect(by(1)).toMatchObject({ outcome: 'missed', taskId: null });
    expect(by(2)).toMatchObject({ outcome: 'missed', taskId: null });
    expect(by(3).taskId).toBeTruthy();
    expect(w.t.sellerFollowUp).toHaveLength(1);
  });

  it('the next month is added when a month is set up, up to the last month', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    await w.svc.tick(NOW);
    await w.svc.tick(bkk('2027-01-14', '15:00')); // a day before the first month
    expect(w.t.viewingJourneyStep.map((s) => s.kind)).toEqual(['1h', '1d', '2d', '1w', '1m', '2m']);
  });

  it('a customer closed since the viewing ends the journey instead of ringing on', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    await w.svc.tick(NOW);
    w.t.customerLead[0].status = 'closed';
    const r = await w.svc.tick(bkk('2026-12-16', '15:00'));
    expect(r.ended).toBe(1);
    expect(w.t.viewingJourney[0]).toMatchObject({ status: 'ended', outcome: 'customer_closed' });
  });

  it('a journey with no seller still has its steps, with no task and no ring', async () => {
    const w = world({ officeVisit: [viewing('v1', { saleId: null, saleIds: [] })] });
    w.t.customerLead[0].ownerIds = [];
    await w.svc.tick(NOW);
    expect(w.t.viewingJourney[0].userId).toBeNull();
    expect(w.t.viewingJourneyStep.filter((s) => s.activatedAt)).toHaveLength(2);
    expect(w.t.task).toHaveLength(0);
    expect(w.t.sellerFollowUp).toHaveLength(0);
  });
});

describe('writing what came of it', () => {
  it('the seller writes a step up: its task closes as done and its ring stops', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    await w.svc.tick(NOW);
    const step1 = w.t.viewingJourneyStep.find((s) => s.seq === 1)!;
    const out = await w.svc.writeStep(ANNA, step1.id, { outcome: 'interested', note: 'Wants a 2-bed' }, NOW);
    expect(out).toMatchObject({ outcome: 'interested', outcomeLabel: 'Still interested' });
    expect(w.t.viewingJourneyStep.find((s) => s.id === step1.id)).toMatchObject({ outcome: 'interested', note: 'Wants a 2-bed', doneById: 'u-anna' });
    expect(w.t.task.find((k) => k.id === step1.taskId)!.status).toBe('done');
    expect(w.t.sellerFollowUp.find((f) => f.originId === step1.id)!.closedAt).toBeTruthy();
    expect(await w.followUps.ringDue(NOW)).toBe(0);
    await expect(w.svc.writeStep(ANNA, step1.id, { outcome: 'reached' }, NOW)).rejects.toThrow(/already closed/);
  });

  it('not before it is due (a day ahead), and only by someone who sees the customer', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    await w.svc.tick(NOW);
    const week = w.t.viewingJourneyStep.find((s) => s.seq === 4)!;
    await expect(w.svc.writeStep(ANNA, week.id, { outcome: 'reached' }, NOW)).rejects.toThrow(/not due yet/);
    const step1 = w.t.viewingJourneyStep.find((s) => s.seq === 1)!;
    await expect(w.svc.writeStep(BEN, step1.id, { outcome: 'reached' }, NOW)).rejects.toThrow(/not yours/);
    await expect(w.svc.endJourney(BEN, w.t.viewingJourney[0].id, { outcome: 'bought' }, NOW)).rejects.toThrow(/not yours/);
  });

  it('ending a journey by hand closes its open steps, their tasks and rings; a step already done stays done', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    await w.svc.tick(NOW);
    const [s1, s2] = [1, 2].map((q) => w.t.viewingJourneyStep.find((s) => s.seq === q)!);
    w.t.task.find((k) => k.id === s1.taskId)!.status = 'done';
    const r = await w.svc.endJourney(MGR, w.t.viewingJourney[0].id, { outcome: 'bought', note: 'Unit 12A' }, NOW);
    expect(r).toMatchObject({ status: 'ended', outcome: 'bought' });
    expect(w.t.viewingJourney[0]).toMatchObject({ status: 'ended', outcome: 'bought', note: 'Unit 12A', endedById: 'u-mgr' });
    expect(w.t.viewingJourneyStep.find((s) => s.id === s1.id)!.outcome).toBeNull(); // done on its task
    expect(w.t.viewingJourneyStep.find((s) => s.id === s2.id)!.outcome).toBe('journey_ended');
    expect(w.t.task.find((k) => k.id === s2.taskId)!.status).toBe('cancelled');
    expect(w.t.sellerFollowUp.every((f) => f.closedAt)).toBe(true);
    await expect(w.svc.endJourney(MGR, w.t.viewingJourney[0].id, { outcome: 'bought' }, NOW)).rejects.toThrow(/already ended/);
    // nothing more is set up for it
    await w.svc.tick(bkk('2026-12-17', '13:00'));
    expect(w.t.task).toHaveLength(2);
  });
});

describe('reading', () => {
  it('the list: a seller sees their own customers\' journeys only; a manager sees all', async () => {
    const w = world({ officeVisit: [viewing('v1'), viewing('v2', { leadId: 'l2', saleId: 'u-ben', saleIds: ['u-ben'], customerName: 'Malee', agencyId: 'ag2' })] });
    await w.svc.tick(NOW);
    const mine = await w.svc.list(ANNA, {}, NOW);
    expect(mine.journeys.map((j) => j.customerName)).toEqual(['Somchai']);
    expect((await w.svc.list(MGR, {}, NOW)).journeys).toHaveLength(2);
    const j = mine.journeys[0];
    expect(j).toMatchObject({ sellerName: 'Anna', agencyName: 'Siam Property', viewedDate: '2026-12-15', viewedTime: '14:00', overdue: 1, status: 'open' });
    expect(j.steps.map((s) => [s.label, s.state, s.mayWrite])).toEqual([
      ['1 hour', 'overdue', true], ['1 day', 'upcoming', true], ['2 days', 'upcoming', false], ['1 week', 'upcoming', false], ['1 month', 'upcoming', false],
    ]);
    expect(mine.switchOn).toBe(true);
    expect((await w.svc.list(ANNA, { lead: 'l2' }, NOW)).journeys).toHaveLength(0);
  });

  it('per seller: the journey counts beside the Leads report\'s own deal counts, by seller', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    await w.svc.tick(NOW);
    w.deals.report.mockResolvedValueOnce({
      salesRows: [{ saleId: 'u-anna', salesName: 'Anna', customers: 3, open: 1, followUp1: 1, followUp2: 0, followUp3: 0, followUp4: 0, holding: 1, reservation: 0, closedDeals: 1 }],
      totals: { customers: 3 }, truncated: false,
    } as any);
    const r = await w.svc.bySeller(MGR, { from: '2026-12-01', to: '2026-12-31' }, NOW);
    expect(w.deals.report).toHaveBeenCalledWith(MGR, { by: 'seller' });
    expect(r.rows).toEqual([expect.objectContaining({
      sellerId: 'u-anna', name: 'Anna', customers: 3, open: 2, holding: 1, closedDeals: 1,
      viewings: 1, openJourneys: 1, overdueNow: 1, stepsDue: 4, // the first month falls in January
    })]);
    expect(r.totals).toMatchObject({ customers: 3, viewings: 1 });
  });

  it('per agency: the customers in sight, by agency', async () => {
    const w = world({ officeVisit: [viewing('v1')] });
    await w.svc.tick(NOW);
    const all = await w.svc.byAgency(MGR);
    expect(all.rows.map((r) => [r.agencyName, r.customers, r.viewed, r.inJourney])).toEqual([['Siam Property', 1, 1, 1], ['Bangkok Homes', 1, 0, 0]]);
    const ben = await w.svc.byAgency(BEN);
    expect(ben.rows.map((r) => r.agencyName)).toEqual(['Bangkok Homes']);
  });
});
