import { BadRequestException, NotFoundException } from '@nestjs/common';
import { NOW, bkk, ofPlan, planRow, save, world } from './fixtures';

const ask = { type: 'visit_again', date: '2026-12-09', time: '10:00' };
const follow = (w: ReturnType<typeof world>) => w.t.sellerFollowUp[0];
const madePlans = (w: ReturnType<typeof world>) => w.t.visitPlan.filter((p) => p.id !== 'p1');

describe('a report makes its follow-up once', () => {
  it('the next activity, its task and its line in Follow-ups, all on the day and time chosen', async () => {
    const w = world();
    await save(w, ask, ofPlan({ nextPlan: 'Bring the new price list' }));
    const [plan] = madePlans(w);
    expect(plan).toMatchObject({
      agencyId: 'ag1', employeeId: 'e-anna', planTime: '10:00', workflowTemplate: 'routine_visit', status: 'pending',
      note: 'Follow-up: Visit Again. Bring the new price list',
    });
    expect(plan.planDate.toISOString()).toBe('2026-12-09T00:00:00.000Z');
    expect(w.t.task).toHaveLength(1);
    expect(w.t.task[0]).toMatchObject({ title: 'Visit Again — Siam Property', assignedToId: 'e-anna', assigneeIds: ['e-anna'], dueTime: '10:00', visitPlanId: plan.id, sourceType: 'seller_follow_up' });
    expect(w.t.task[0].timeRemindedAt).toBeTruthy(); // the "Task Time Reached" job must not ring it a second time
    expect(w.t.followUpTask).toHaveLength(1);
    expect(follow(w)).toMatchObject({ planId: plan.id, taskId: w.t.task[0].id, userId: 'u-anna', rootType: 'visit_plan', rootId: 'p1', ringCount: 0 });
    expect(follow(w).nextRingAt).toEqual(bkk('2026-12-09', '10:00'));
  });

  it('a second save moves them', async () => {
    const w = world();
    await save(w, ask);
    await save(w, { type: 'call_again', date: '2026-12-11', time: '14:30' });
    expect(madePlans(w)).toHaveLength(1);
    expect(w.t.task).toHaveLength(1);
    expect(w.t.followUpTask).toHaveLength(1);
    expect(madePlans(w)[0]).toMatchObject({ planTime: '14:30', workflowTemplate: 'call_appointment' });
    expect(w.t.task[0]).toMatchObject({ title: 'Call Again — Siam Property', dueTime: '14:30' });
    expect(follow(w).nextRingAt).toEqual(bkk('2026-12-11', '14:30'));
  });

  it('two taps on Save at the same moment make one activity and one task', async () => {
    const w = world();
    const [a, b] = await Promise.all([w.svc.check(ofPlan(), ask, true, NOW), w.svc.check(ofPlan(), ask, true, NOW)]);
    await Promise.all([w.svc.place(a!, 'u-anna'), w.svc.place(b!, 'u-anna')]);
    expect(w.t.sellerFollowUp).toHaveLength(1);
    expect(madePlans(w)).toHaveLength(1);
    expect(w.t.task).toHaveLength(1);
    expect(w.t.followUpTask).toHaveLength(1);
  });

  it('the same answers sent again write nothing, even after the date has passed', async () => {
    const w = world();
    await save(w, ask);
    const plan = { ...madePlans(w)[0] };
    w.audit.log.mockClear();
    const again = await save(w, ask, ofPlan(), bkk('2026-12-15', '10:00'));
    expect(again).toMatchObject({ set: true, choice: ask });
    expect(w.audit.log).not.toHaveBeenCalled();
    expect(madePlans(w)[0]).toEqual(plan);
  });

  it('an activity that was called off is not brought back: a new date makes a new one', async () => {
    const w = world();
    await save(w, ask);
    const first = madePlans(w)[0];
    first.status = 'cancelled';
    await w.svc.syncPlan(first.id);
    expect(w.t.task[0].status).toBe('cancelled');
    await save(w, { ...ask, date: '2026-12-12' });
    expect(madePlans(w)).toHaveLength(2);
    expect(w.t.task).toHaveLength(1); // the same task, open again
    expect(w.t.task[0]).toMatchObject({ status: 'pending', visitPlanId: madePlans(w)[1].id });
  });

  it('one that was already started is not moved from the old report', async () => {
    const w = world();
    await save(w, ask);
    madePlans(w)[0].communicationType = 'call';
    await expect(save(w, { ...ask, date: '2026-12-12' })).rejects.toThrow(/already been started/);
    expect(madePlans(w)[0].planTime).toBe('10:00');
  });

  it("takes over check-out's own untouched \"Sales follow-up\" task, and an old next-action line", async () => {
    const w = world({
      task: [{ id: 't-auto', visitPlanId: 'p1', type: 'auto', title: 'Sales follow-up', status: 'pending', sourceType: null, privateOwnerId: null }],
      followUpTask: [{ id: 'f-old', visitPlanId: 'p1', status: 'open', title: 'call again — Siam Property', createdAt: NOW }],
    });
    await save(w, ask);
    expect(w.t.task.map((t) => t.id)).toEqual(['t-auto']);
    expect(w.t.followUpTask.map((t) => t.id)).toEqual(['f-old']);
  });

  it('a follow-up of a follow-up keeps the first record as its root', async () => {
    const w = world();
    await save(w, ask);
    const second = madePlans(w)[0].id;
    await save(w, { ...ask, date: '2026-12-20' }, ofPlan({ id: second }));
    expect(w.t.sellerFollowUp[1]).toMatchObject({ originId: second, rootType: 'visit_plan', rootId: 'p1' });
  });
});

describe('what is refused before anything is written', () => {
  it('no follow-up, a date that is not later than today, a day off', async () => {
    const w = world({ staffSchedule: [{ id: 's', employeeId: 'e-anna', type: 'day_off', date: new Date('2026-12-09T00:00:00Z') }] });
    await expect(save(w, {})).rejects.toMatchObject({ response: { code: 'FOLLOW_UP_REQUIRED' } });
    await expect(save(w, { ...ask, date: '2026-12-08' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(save(w, ask)).rejects.toThrow(/day off/i);
    expect(w.t.sellerFollowUp).toEqual([]);
    expect(madePlans(w)).toEqual([]);
  });

  it('a report finished before this rule needs none, and may be given one', async () => {
    const w = world();
    expect(await w.svc.check(ofPlan(), undefined, false, NOW)).toBeNull();
    expect(await w.svc.check(ofPlan(), ask, false, NOW)).toMatchObject({ set: false });
  });
});

describe('the follow-up and its activity stay in step', () => {
  it('the report on the activity ends it: task done, line done, no more ringing', async () => {
    const w = world();
    await save(w, ask);
    const plan = madePlans(w)[0];
    const late = bkk('2026-12-09', '12:00');
    expect((await w.svc.forRecord('visit_plan', 'p1', late)).next).toMatchObject({ state: 'pending', planId: plan.id, who: 'Siam Property' });
    expect((await w.svc.forRecord('visit_plan', plan.id, late)).of).toMatchObject({ state: 'pending', originId: 'p1' });
    expect((await w.svc.forRecord('task', w.t.task[0].id, late)).of).toMatchObject({ state: 'pending' });
    w.t.visitReport.push({ id: 'r2', visitPlanId: plan.id, summary: 'Called' });
    await w.svc.syncPlan(plan.id);
    expect(follow(w)).toMatchObject({ nextRingAt: null });
    expect(follow(w).closedAt).toBeTruthy();
    expect(w.t.task[0].status).toBe('done');
    expect(w.t.followUpTask[0].status).toBe('done');
    expect((await w.svc.forRecord('visit_plan', 'p1', late)).next!.state).toBe('done');
  });

  it('moving the activity moves the task and the ring; moving the task moves the activity', async () => {
    const w = world();
    await save(w, ask);
    const plan = madePlans(w)[0];
    const at = new Date(Date.now() + 3 * 86400_000);
    plan.planDate = new Date(`${at.toISOString().slice(0, 10)}T00:00:00Z`);
    plan.planTime = '15:00';
    await w.svc.syncPlan(plan.id);
    expect(w.t.task[0]).toMatchObject({ dueDate: plan.planDate, dueTime: '15:00' });
    expect(follow(w).nextRingAt).toEqual(follow(w).dueAt);
    await w.svc.moveFromTask({ id: w.t.task[0].id, dueDate: plan.planDate, dueTime: '16:00' });
    expect(plan.planTime).toBe('16:00');
    expect(w.t.task[0].dueTime).toBe('16:00');
  });

  it('a rescheduled copy of the activity carries the follow-up on', async () => {
    const w = world();
    await save(w, ask);
    const plan = madePlans(w)[0];
    w.t.visitPlan.push(planRow('p9', { planDate: new Date('2099-01-05T00:00:00Z'), planTime: '09:00' }));
    await w.svc.syncPlan(plan.id, { replacedBy: 'p9' });
    expect(follow(w)).toMatchObject({ planId: 'p9', closedAt: null });
    expect(w.t.task[0]).toMatchObject({ visitPlanId: 'p9', dueTime: '09:00' });
  });

  it('called off with the visit it came from, unless it was started', async () => {
    const office = ofPlan({ type: 'office_visit', id: 'ov1', purpose: undefined });
    const w = world({ officeVisit: [{ id: 'ov1', deletedAt: null, customerName: 'Mr. Lee', nextPlanStatus: 'planned' }] });
    await save(w, { date: '2026-12-09', time: '10:00' }, office);
    expect(follow(w)).toMatchObject({ action: 'follow_up', rootType: 'office_visit', rootId: 'ov1' });
    expect(w.t.task[0].title).toBe('Follow Up — Siam Property');
    await w.svc.callOff('office_visit', 'ov1', 'The office visit was deleted.');
    expect(madePlans(w)[0].status).toBe('cancelled');
    expect(w.t.task[0].status).toBe('cancelled');

    const started = world({ officeVisit: [{ id: 'ov1', deletedAt: null }] });
    await save(started, { date: '2026-12-09', time: '10:00' }, office);
    madePlans(started)[0].checkin = { id: 'c' };
    await started.svc.callOff('office_visit', 'ov1', 'x');
    expect(madePlans(started)[0].status).toBe('pending');
  });
});

describe('ringing', () => {
  const due = bkk('2026-12-09', '10:00');
  const min = (n: number) => new Date(due.getTime() + n * 60_000);

  it('NOTHING OLD RINGS: plans, tasks and follow-ups saved before this rule have no row, and no row means no ring', async () => {
    const old = new Date('2026-12-01T00:00:00Z');
    const w = world({
      visitPlan: [planRow('old', { planDate: old, planTime: '10:00', nextActionType: 'call_again', nextActionAt: old })],
      task: [{ id: 't-old', title: 'x', status: 'pending', dueDate: old, dueTime: '10:00', assignedToId: 'e-anna' }],
      followUpTask: [{ id: 'f-old', status: 'open', dueDate: old, assigneeId: 'e-anna' }],
      officeVisit: [{ id: 'ov-old', nextVisitDate: old, nextPlanStatus: 'planned' }],
    });
    expect(await w.svc.ringDue(due)).toBe(0);
    expect(w.sent).toEqual([]);
  });

  it('rings the seller at the time, with one entry in the bell and the phone after that', async () => {
    const w = world();
    await save(w, ask);
    w.sent.length = 0;
    expect(await w.svc.ringDue(min(-1))).toBe(0);
    expect(await w.svc.ringDue(due)).toBe(1);
    expect(await w.svc.ringDue(min(1))).toBe(0); // not again within the five minutes
    expect(await w.svc.ringDue(min(5))).toBe(1);
    expect(w.sent.map((s) => s.how)).toEqual(['bell', 'screen', 'push', 'screen']);
    expect(new Set(w.sent.map((s) => s.userId))).toEqual(new Set(['u-anna']));
    expect(w.sent[0]).toMatchObject({ title: 'Follow up now: Siam Property', link: `/visits/${madePlans(w)[0].id}`, ring: 'call' });
    expect(w.sent[2].ring).toBe('call');
  });

  it('two servers on the same minute ring once', async () => {
    const w = world();
    await save(w, ask);
    const rung = await Promise.all([w.svc.ringDue(due), w.svc.ringDue(due)]);
    expect(rung.sort()).toEqual([0, 1]);
    expect(w.rings()).toHaveLength(1);
  });

  it('stops after six, and the follow-up stays Pending', async () => {
    const w = world();
    await save(w, ask);
    for (let m = 0; m <= 120; m++) await w.svc.ringDue(min(m));
    expect(w.rings()).toHaveLength(6);
    expect((await w.svc.forRecord('visit_plan', 'p1', min(120))).next!.state).toBe('pending');
  });

  it('answered on one device, every device stops and it never rings again', async () => {
    const w = world();
    await save(w, ask);
    await w.svc.ringDue(due);
    const id = follow(w).id;
    expect(await w.svc.ringing('u-anna', min(0))).toEqual([expect.objectContaining({ id, who: 'Siam Property', label: 'Visit Again', time: '10:00', seconds: 60 })]);
    expect(await w.svc.answer('u-anna', id, min(0))).toEqual({ link: `/visits/${madePlans(w)[0].id}` });
    expect(w.sent.at(-1)).toMatchObject({ userId: 'u-anna', event: 'followup:stop' });
    expect(await w.svc.ringing('u-anna', min(0))).toEqual([]);
    expect(await w.svc.ringDue(min(5))).toBe(0);
    expect((await w.svc.forRecord('visit_plan', 'p1', min(5))).next!.state).toBe('pending'); // answering is not reporting
  });

  it('Later is quiet until then, and then rings again', async () => {
    const w = world();
    await save(w, ask);
    await w.svc.ringDue(due);
    const id = follow(w).id;
    await w.svc.later('u-anna', id, 30, due);
    expect(await w.svc.ringing('u-anna', min(1))).toEqual([]);
    expect(await w.svc.ringDue(min(29))).toBe(0);
    expect(await w.svc.ringDue(min(30))).toBe(1);
    await expect(w.svc.later('u-anna', id, 7, due)).rejects.toBeInstanceOf(BadRequestException);
  });

  it("never somebody else's: they cannot answer it or put it off, and it does not ring for them", async () => {
    const w = world();
    await save(w, ask);
    await w.svc.ringDue(due);
    const id = follow(w).id;
    expect(await w.svc.ringing('u-ben', due)).toEqual([]);
    await expect(w.svc.answer('u-ben', id, due)).rejects.toBeInstanceOf(NotFoundException);
    await expect(w.svc.later('u-ben', id, 10, due)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('given to another seller it rings for that one; a seller who left is not rung', async () => {
    const w = world();
    await save(w, ask);
    madePlans(w)[0].employeeId = 'e-ben';
    await w.svc.ringDue(due);
    expect(w.rings().map((r) => r.userId)).toEqual(['u-ben']);

    const left = world();
    await save(left, ask);
    left.t.employee[0].isActive = false;
    expect(await left.svc.ringDue(due)).toBe(0);
  });

  it('moved, reported or cancelled without telling this service: read fresh, so it does not ring', async () => {
    for (const change of [{ planDate: new Date('2026-12-20T00:00:00Z') }, { status: 'cancelled' }, { status: 'done' }]) {
      const w = world();
      await save(w, ask);
      Object.assign(madePlans(w)[0], change);
      expect(await w.svc.ringDue(due)).toBe(0);
    }
    const w = world();
    await save(w, ask);
    w.t.visitReport.push({ id: 'r', visitPlanId: madePlans(w)[0].id });
    expect(await w.svc.ringDue(due)).toBe(0);
  });

  it('a follow-up set for the night waits for 08:00', async () => {
    const w = world();
    await save(w, { ...ask, time: '21:00' });
    expect(follow(w).nextRingAt).toEqual(bkk('2026-12-10', '08:00'));
  });

  it('the switch on the Notification Center turns it off', async () => {
    const w = world();
    await save(w, ask);
    follow(w).nextRingAt = new Date(0);
    w.gate.isOn.mockResolvedValue(false);
    await w.svc.followUpRingCron();
    expect(w.rings()).toEqual([]);
    expect(w.gate.isOn).toHaveBeenCalledWith('follow_up_ring');
  });
});
