import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { bangkokToday, parseDayUTC } from '../../src/common/day-range';
import { VisitService } from '../../src/visit/visit.service';
import { VisitWorkflowService } from '../../src/visit/visit-workflow.service';
import { OfficeVisitService } from '../../src/office-visit/office-visit.service';
import type { Row } from '../support/memory-db';
import { ANNA, BEN, MGR, planRow, world } from './fixtures';

/**
 * Every door that finishes a piece of work with a report, on a real service and a database that remembers:
 * without a follow-up it stays shut and nothing is written, with one it opens once.
 */
const plusDays = (n: number) => new Date(parseDayUTC(bangkokToday())!.getTime() + n * 86400_000).toISOString().slice(0, 10);
const TOMORROW = plusDays(1);
const next = { type: 'call_again', date: TOMORROW, time: '10:00' };
const report = { purposes: [], visitType: 'on_site', summary: 'Met the owner', conversation: 'Wants the new price list', actionPlan: 'Send it' };
const checkedOut = { checkin: { id: 'c1', checkOutAt: new Date(), photos: [{ phase: 'activity' }] } };
const call = { workflowTemplate: 'call_appointment', actionType: 'call', communicationType: 'call' };

function visits(plan: Row = {}) {
  const w = world({ visitPlan: [planRow('p1', plan)], conversationLog: [], auditLog: [], agencyActivityMark: [], visitAttendee: [] });
  const svc = new VisitService(w.db as any, { get: (_k: string, d: any) => d } as any, {} as any, w.realtime as any, w.svc);
  const flow = new VisitWorkflowService(w.db as any, w.audit as any, w.realtime as any, {} as any, w.gate as any, w.svc);
  const p1 = () => w.t.visitPlan.find((p) => p.id === 'p1')!;
  return { ...w, visit: svc, flow, p1, made: () => w.t.visitPlan.filter((p) => p.id !== 'p1') };
}
const untouched = (w: ReturnType<typeof visits>) => {
  expect(w.t.sellerFollowUp).toEqual([]);
  expect(w.t.visitReport).toEqual([]);
  expect(w.made()).toEqual([]);
  expect(w.p1().status).toBe('pending');
};

describe('POST /visits/plans/:id/report', () => {
  it.each([
    ['no follow-up at all', undefined], ['no time', { ...next, time: '' }], ['no next step', { ...next, type: '' }],
    ['a date of today', { ...next, date: bangkokToday() }],
  ])('%s: refused, and the report is not written either', async (_what, followUp) => {
    const w = visits(checkedOut);
    await expect(w.visit.submitReport(ANNA, 'p1', { ...report, followUp } as any)).rejects.toMatchObject({ response: { code: 'FOLLOW_UP_REQUIRED' } });
    untouched(w);
  });

  it('a visit: one save writes the report and the follow-up, and the plan is finished', async () => {
    const w = visits(checkedOut);
    await w.visit.submitReport(ANNA, 'p1', { ...report, followUp: next } as any);
    expect(w.t.visitReport[0]).toMatchObject({ summary: 'Met the owner', nextVisitDate: new Date(TOMORROW) });
    expect(w.p1()).toMatchObject({ status: 'done', nextActionType: 'call_again' });
    expect(w.made()).toHaveLength(1);
    expect(w.t.task).toHaveLength(1);
  });

  it('a call: finished by the same one save', async () => {
    const w = visits(call);
    await w.visit.submitReport(ANNA, 'p1', { ...report, recipientName: 'Khun A', followUp: next } as any);
    expect(w.p1().status).toBe('done');
  });

  it('a type that is only a report ("Agency Called Us"): the same', async () => {
    const w = visits({ workflowTemplate: 'agency_called_us', actionType: 'call' });
    await expect(w.visit.submitReport(ANNA, 'p1', report as any)).rejects.toBeInstanceOf(BadRequestException);
    await w.visit.submitReport(ANNA, 'p1', { ...report, followUp: next } as any);
    expect(w.p1().status).toBe('done');
  });

  it('saved a second time with another date it moves the follow-up and makes no second one', async () => {
    const w = visits(checkedOut);
    await w.visit.submitReport(ANNA, 'p1', { ...report, followUp: next } as any);
    await w.visit.submitReport(ANNA, 'p1', { ...report, summary: 'Corrected', followUp: { ...next, date: plusDays(3), time: '15:30' } } as any);
    expect(w.made()).toHaveLength(1);
    expect(w.made()[0]).toMatchObject({ planTime: '15:30', planDate: new Date(`${plusDays(3)}T00:00:00Z`) });
    expect(w.t.task).toHaveLength(1);
    expect(w.t.visitReport).toHaveLength(1);
  });

  it('a report finished before this rule can be corrected without one', async () => {
    const w = visits({ ...checkedOut, status: 'done' });
    await w.visit.submitReport(ANNA, 'p1', report as any);
    expect(w.t.visitReport).toHaveLength(1);
    expect(w.t.sellerFollowUp).toEqual([]);
  });

  it('the report on the follow-up itself ends the first one and starts the next', async () => {
    const w = visits(checkedOut);
    await w.visit.submitReport(ANNA, 'p1', { ...report, followUp: next } as any);
    const second = w.made()[0];
    second.communicationType = 'call';
    await w.visit.submitReport(ANNA, second.id, { ...report, recipientName: 'Khun A', followUp: { ...next, date: plusDays(5) } } as any);
    expect(w.t.sellerFollowUp[0].closedAt).toBeTruthy();
    expect(w.t.task[0].status).toBe('done');
    expect(w.t.sellerFollowUp[1]).toMatchObject({ originId: second.id, rootId: 'p1', closedAt: null });
  });

  it("a colleague cannot write it, so cannot set the seller's follow-up", async () => {
    const w = visits(checkedOut);
    await expect(w.visit.submitReport(BEN, 'p1', { ...report, followUp: next } as any)).rejects.toBeInstanceOf(ForbiddenException);
    untouched(w);
  });
});

describe('the two Next Action doors', () => {
  it('PATCH workflow/next-action: date and time for every type, and only by the seller or a manager', async () => {
    const w = visits({ workflowTemplate: 'training', actionType: 'training' });
    await expect(w.flow.setNextAction(ANNA, 'p1', 'call_again', TOMORROW)).rejects.toMatchObject({ response: { code: 'FOLLOW_UP_REQUIRED' } });
    await expect(w.flow.setNextAction(BEN, 'p1', 'call_again', TOMORROW, '10:00')).rejects.toBeInstanceOf(ForbiddenException);
    untouched(w);
    await w.flow.setNextAction(MGR, 'p1', 'call_again', TOMORROW, '10:00');
    await w.flow.setNextAction(MGR, 'p1', 'call_again', plusDays(2), '11:00');
    expect(w.made()).toHaveLength(1);
    expect(w.t.followUpTask).toHaveLength(1); // it used to add one on every save
    expect(w.t.sellerFollowUp[0].userId).toBe('u-anna'); // set by the manager, rings the seller
  });

  it('then the report finds it set and asks for nothing more', async () => {
    const w = visits(checkedOut);
    await w.flow.setNextAction(ANNA, 'p1', 'call_again', TOMORROW, '10:00');
    await w.visit.submitReport(ANNA, 'p1', report as any);
    expect(w.p1().status).toBe('done');
    expect(w.made()).toHaveLength(1);
  });

  it('POST call-text-next-action: the same rule, also after "Unable to Call"', async () => {
    const w = visits({ ...call, communicationType: null, checkinSkippedReason: 'No answer' });
    await expect(w.visit.callTextNextAction(ANNA, 'p1', 'call_again', TOMORROW)).rejects.toMatchObject({ response: { code: 'FOLLOW_UP_REQUIRED' } });
    untouched(w);
    await w.visit.callTextNextAction(ANNA, 'p1', 'call_again', TOMORROW, '10:00');
    expect(w.p1().status).toBe('cancelled');
    expect(w.made()).toHaveLength(1);
  });
});

describe('office visits: create, update and complete', () => {
  const visitRow = (over: Row = {}): Row => ({
    id: 'ov1', visitNo: 'OV-1', agencyId: 'ag1', createdById: 'u-anna', saleId: 'u-anna', saleIds: ['u-anna'], customerName: 'Mr. Lee',
    purpose: 'appointment,discussion', customerKind: null, customerPurposes: [], result: null, note: null, status: 'checked_in',
    nextVisitDate: null, nextVisitTime: null, nextPlanStatus: null, nextAction: null, followUpRequired: null, followUpResponsibleId: null, bookingId: null, deletedAt: null, ...over,
  });
  function office(row?: Row) {
    const w = world({ officeVisit: row ? [visitRow(row)] : [], user: [{ id: 'u-anna', name: 'Anna' }], booking: [], dealStage: [], project: [], unit: [], agencyStaff: [], lead: [] });
    const svc = new OfficeVisitService(w.db as any, w.realtime as any, w.audit as any, { addTimeline: jest.fn(async () => undefined) } as any, { createInAppFor: jest.fn(async () => undefined) } as any, undefined, w.svc);
    return { ...w, office: svc, made: () => w.t.visitPlan.filter((p) => p.id !== 'p1') };
  }
  const body = { purpose: 'appointment,discussion', agencyId: 'ag1', customerName: 'Mr. Lee', saleIds: ['u-anna'], note: 'Showed the model unit', result: 'interested' };

  it('a new visit whose report is complete needs a date and a time; with no agency its follow-up is a task', async () => {
    const w = office();
    const walkIn = { ...body, agencyId: undefined };
    await expect(w.office.create('u-anna', { ...walkIn, nextVisitDate: TOMORROW }, ANNA)).rejects.toMatchObject({ response: { code: 'FOLLOW_UP_REQUIRED' } });
    expect(w.t.officeVisit).toEqual([]);
    const made: any = await w.office.create('u-anna', { ...walkIn, nextVisitDate: TOMORROW, nextVisitTime: '14:00' }, ANNA);
    expect(made.status).toBe('completed');
    expect(w.t.officeVisit[0]).toMatchObject({ status: 'completed', nextVisitTime: '14:00' });
    expect(w.made()).toEqual([]);
    expect(w.t.task).toEqual([expect.objectContaining({ title: 'Follow Up — Mr. Lee', customerName: 'Mr. Lee', dueTime: '14:00' })]);
    expect(w.t.sellerFollowUp[0]).toMatchObject({ originType: 'office_visit', originId: w.t.officeVisit[0].id, userId: 'u-anna' });
  });

  it('a visitor who is still here needs nothing: the visit is recorded, the report comes later', async () => {
    const w = office();
    await w.office.create('u-anna', { ...body, agencyId: undefined, note: '', result: '' }, ANNA);
    expect(w.t.officeVisit[0].status).toBe('checked_in');
    expect(w.t.sellerFollowUp).toEqual([]);
  });

  it('update: the save that finishes the report asks for it; the next one moves it', async () => {
    const w = office({});
    await expect(w.office.update('ov1', 'u-anna', 'sales', { note: 'x', result: 'interested' })).rejects.toMatchObject({ response: { code: 'FOLLOW_UP_REQUIRED' } });
    expect(w.t.officeVisit[0]).toMatchObject({ status: 'checked_in', note: null });
    await w.office.update('ov1', 'u-anna', 'sales', { note: 'x', result: 'interested', nextVisitDate: TOMORROW, nextVisitTime: '14:00' });
    expect(w.t.officeVisit[0].status).toBe('completed');
    await w.office.update('ov1', 'u-anna', 'sales', { nextVisitDate: plusDays(4), nextVisitTime: '09:30' });
    expect(w.made()).toHaveLength(1);
    expect(w.made()[0].planTime).toBe('09:30');
    expect(w.t.task).toHaveLength(1);
  });

  it('a report finished before this rule is corrected as before', async () => {
    const w = office({ status: 'completed', note: 'old', result: 'interested', nextVisitDate: new Date('2026-11-01T00:00:00Z') });
    await w.office.update('ov1', 'u-anna', 'sales', { note: 'old, corrected' });
    expect(w.t.officeVisit[0].note).toBe('old, corrected');
    expect(w.t.sellerFollowUp).toEqual([]);
  });

  it('complete: the button does not go round it', async () => {
    const w = office({ note: 'x', result: 'interested' });
    await expect(w.office.complete('ov1', 'u-anna', 'sales')).rejects.toMatchObject({ response: { code: 'FOLLOW_UP_REQUIRED' } });
    expect(w.t.officeVisit[0].status).toBe('checked_in');
  });
});
