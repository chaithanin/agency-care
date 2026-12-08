import { readFileSync } from 'fs';
import { join } from 'path';
import {
  afterPlanChange, askOn, dayAndTime, dueAtOf, followUpPlanShape, followUpProblem, followUpState, isAsked, planStanding, sameFollowUp,
} from '../../src/seller-follow-up/seller-follow-up.rules';
import { LATER_MINUTES, RING, inRingHours, laterAt, ringDecision, ringTime, ringingNow } from '../../src/seller-follow-up/follow-up-ring.rules';
import { NEXT_ACTION_LABELS, nextActionLabel } from '../../src/common/next-actions';
import { visitFollowUpStep } from '../../src/office-visit/visit-follow-up.rules';
import { WORKFLOW_TEMPLATES } from '../../src/visit/visit-workflow.service';
import { NOW, bkk } from './fixtures';

const ok = { type: 'call_again', date: '2026-12-09', time: '10:00' };

describe('what a report must end with', () => {
  it('a next step, a date and a time', () => {
    expect(followUpProblem('visit_plan', ok, NOW)).toBeNull();
    expect(followUpProblem('visit_plan', {}, NOW)).toMatch(/the next step, the date, the time/);
    expect(followUpProblem('visit_plan', { ...ok, time: '' }, NOW)).toMatch(/Still missing: the time\./);
    expect(followUpProblem('visit_plan', null, NOW)).toMatch(/Still missing/);
  });

  it('the date is later than today IN BANGKOK', () => {
    expect(followUpProblem('visit_plan', { ...ok, date: '2026-12-08' }, NOW)).toMatch(/later than today/);
    expect(followUpProblem('visit_plan', { ...ok, date: '2026-12-01' }, NOW)).toMatch(/later than today/);
    // 23:30 on the 8th in Bangkok is still the 8th, and 00:30 on the 9th is the 9th although UTC says the 8th
    expect(followUpProblem('visit_plan', ok, bkk('2026-12-08', '23:30'))).toBeNull();
    expect(followUpProblem('visit_plan', ok, bkk('2026-12-09', '00:30'))).toMatch(/later than today/);
  });

  it('only a real day, a real time and a step of the list', () => {
    expect(followUpProblem('visit_plan', { ...ok, date: '2026-02-31' }, NOW)).toMatch(/not a real day/);
    expect(followUpProblem('visit_plan', { ...ok, time: '25:00' }, NOW)).toMatch(/time of day/);
    expect(followUpProblem('visit_plan', { ...ok, type: 'constructor' }, NOW)).toMatch(/from the list/);
    expect(followUpProblem('visit_plan', { type: ['call_again'], date: 5, time: {} } as any, NOW)).toMatch(/Still missing/);
  });

  it('an office visit has no list of steps: its date and time are enough', () => {
    expect(followUpProblem('office_visit', { date: '2026-12-09', time: '10:00' }, NOW)).toBeNull();
    expect(askOn('office_visit', { date: '2026-12-09' })).toMatchObject({ type: 'follow_up' });
    expect(askOn('office_visit', null)).toEqual({});
    expect(isAsked({ time: '10:00' })).toBe(true);
    expect(isAsked({ type: '', date: ' ' })).toBe(false);
  });

  it('every next step makes an activity type that exists', () => {
    for (const a of [...Object.keys(NEXT_ACTION_LABELS), 'follow_up', 'constructor']) {
      expect(Object.keys(WORKFLOW_TEMPLATES)).toContain(followUpPlanShape(a).workflowTemplate);
    }
    expect(followUpPlanShape('visit_again').workflowTemplate).toBe('routine_visit');
    expect(followUpPlanShape('call_again')).toMatchObject({ workflowTemplate: 'call_appointment', plannedCommunicationType: 'call' });
    expect(followUpPlanShape('send_price').plannedCommunicationType).toBe('text');
  });

  it('the web offers exactly the same next steps, with the same words', () => {
    const web = readFileSync(join(__dirname, '../../../web/src/utils/nextActions.ts'), 'utf8');
    const pairs = [...web.matchAll(/^ {2}(\w+): '([^']+)',$/gm)].map((m) => [m[1], m[2]]);
    expect(Object.fromEntries(pairs)).toEqual(NEXT_ACTION_LABELS);
    expect(nextActionLabel('follow_up')).toBe('Follow Up');
  });

  it('a Bangkok day and time goes to the instant and back', () => {
    expect(dueAtOf('2026-12-09', '07:15').toISOString()).toBe('2026-12-09T00:15:00.000Z');
    expect(dayAndTime(dueAtOf('2026-12-09', '00:30'))).toEqual({ date: '2026-12-09', time: '00:30' });
  });
});

describe('where a follow-up stands', () => {
  const row = { dueAt: bkk('2026-12-09', '10:00'), planId: 'p2', taskId: 't2' };
  const plan = { status: 'pending', planDate: new Date('2026-12-09T00:00:00Z'), planTime: '10:00' };
  const before = bkk('2026-12-09', '09:59');
  const after = bkk('2026-12-09', '10:01');

  it('waits until its time, and is Pending from then until its report', () => {
    expect(followUpState(row, plan, null, before)).toBe('waiting');
    expect(followUpState(row, plan, null, after)).toBe('pending');
    expect(followUpState(row, { ...plan, report: { id: 'r' } }, null, after)).toBe('done');
  });

  it('closing the task, or ticking the activity done with nothing written, does not end it', () => {
    expect(followUpState(row, plan, { status: 'done' }, after)).toBe('pending');
    expect(followUpState(row, { ...plan, status: 'done' }, { status: 'done' }, after)).toBe('pending');
    expect(afterPlanChange(row, { ...plan, status: 'done' })).toEqual({ do: 'quiet' });
  });

  it('follows its activity when that is moved, cancelled or postponed', () => {
    expect(followUpState(row, { ...plan, planDate: new Date('2026-12-12T00:00:00Z') }, null, after)).toBe('waiting');
    expect(followUpState(row, { ...plan, status: 'cancelled' }, null, after)).toBe('cancelled');
    expect(followUpState(row, { ...plan, status: 'postponed' }, null, after)).toBe('postponed');
    expect(followUpState(row, null, null, after)).toBe('cancelled'); // deleted
    expect(afterPlanChange(row, { ...plan, planTime: '11:00' })).toEqual({ do: 'move', dueAt: bkk('2026-12-09', '11:00') });
    expect(afterPlanChange(row, plan)).toEqual({ do: 'same' });
  });

  it('with no activity its task ends it, and with neither the answer does', () => {
    expect(followUpState({ ...row, planId: null }, null, { status: 'pending' }, after)).toBe('pending');
    expect(followUpState({ ...row, planId: null }, null, { status: 'done' }, after)).toBe('done');
    expect(followUpState({ dueAt: row.dueAt }, null, null, after)).toBe('pending');
    expect(followUpState({ dueAt: row.dueAt, answeredAt: after }, null, null, after)).toBe('done');
  });

  it('may be moved only while nothing has happened on it', () => {
    expect(planStanding(plan)).toBe('free');
    for (const worked of [{ checkin: { id: 'c' } }, { communicationType: 'call' }, { report: { id: 'r' } }, { status: 'done' }]) expect(planStanding({ ...plan, ...worked })).toBe('worked');
    for (const gone of [null, { ...plan, status: 'cancelled' }, { ...plan, status: 'postponed' }]) expect(planStanding(gone)).toBe('gone');
  });

  it('the same answers sent back are not a change, however old the date is', () => {
    expect(sameFollowUp({ type: 'call_again', date: '2026-12-09', time: '10:00' }, { action: 'call_again', dueAt: row.dueAt }, plan)).toBe(true);
    expect(sameFollowUp({ type: 'call_again', date: '2026-12-09', time: '10:30' }, { action: 'call_again', dueAt: row.dueAt }, plan)).toBe(false);
  });
});

describe('when it rings', () => {
  const at = bkk('2026-12-09', '10:00');
  const row = { nextRingAt: at, ringCount: 0, lastRungAt: null, answeredAt: null, closedAt: null };
  const fact = { state: 'pending' as const, live: true, dueAt: at, userId: 'u-anna' };

  it('never outside 08:00 to 20:00 Bangkok', () => {
    expect(inRingHours(bkk('2026-12-09', '07:59'))).toBe(false);
    expect(inRingHours(bkk('2026-12-09', '08:00'))).toBe(true);
    expect(inRingHours(bkk('2026-12-09', '19:59'))).toBe(true);
    expect(inRingHours(bkk('2026-12-09', '20:00'))).toBe(false);
    expect(ringTime(bkk('2026-12-09', '21:00'))).toEqual(bkk('2026-12-10', '08:00'));
    expect(ringTime(bkk('2026-12-09', '06:00'))).toEqual(bkk('2026-12-09', '08:00'));
    expect(ringDecision({ ...row, nextRingAt: bkk('2026-12-09', '19:58') }, fact, bkk('2026-12-09', '20:00'))).toEqual({ do: 'wait', nextRingAt: bkk('2026-12-10', '08:00') });
  });

  it('for a minute, again every 5 minutes, at most 6 times', () => {
    expect(RING).toMatchObject({ seconds: 60, againMinutes: 5, maxUnanswered: 6 });
    let r: any = { ...row };
    const times: Date[] = [];
    for (let i = 0; i < 20 && r.nextRingAt; i++) {
      const now = r.nextRingAt;
      const step = ringDecision(r, fact, now);
      if (step.do !== 'ring') break;
      times.push(now);
      r = { ...r, ringCount: step.ringCount, nextRingAt: step.nextRingAt, lastRungAt: now };
    }
    expect(times).toEqual([0, 5, 10, 15, 20, 25].map((m) => new Date(at.getTime() + m * 60_000)));
    expect(r.nextRingAt).toBeNull();
  });

  it('not once it is answered, reported, called off, moved to a later time, or belongs to nobody', () => {
    expect(ringDecision({ ...row, answeredAt: at }, fact, at).do).toBe('stop');
    expect(ringDecision({ ...row, closedAt: at }, fact, at).do).toBe('stop');
    expect(ringDecision(row, { ...fact, state: 'done' }, at).do).toBe('stop');
    expect(ringDecision(row, { ...fact, live: false }, at).do).toBe('stop');
    expect(ringDecision(row, { ...fact, userId: null }, at).do).toBe('stop');
    expect(ringDecision(row, { ...fact, dueAt: bkk('2026-12-10', '15:00') }, at)).toEqual({ do: 'wait', nextRingAt: bkk('2026-12-10', '15:00') });
    expect(ringDecision({ ...row, nextRingAt: null }, fact, at).do).toBe('stop'); // a row that was never armed
  });

  it('switched back on after a week, it does not ring the whole week', () => {
    expect(ringDecision(row, fact, bkk('2026-12-09', '19:00')).do).toBe('ring');
    expect(ringDecision(row, fact, bkk('2026-12-16', '10:00')).do).toBe('stop');
  });

  it('Later is 10 minutes, 30 minutes or an hour, and nothing else', () => {
    expect([...LATER_MINUTES]).toEqual([10, 30, 60]);
    expect(laterAt(30, at)).toEqual(bkk('2026-12-09', '10:30'));
    expect(laterAt(60, bkk('2026-12-09', '19:30'))).toEqual(bkk('2026-12-10', '08:00'));
    for (const bad of [0, -10, 5, 10000, 'x', null, undefined]) expect(laterAt(bad, at)).toBeNull();
  });

  it('a page opened in the middle of a ring gets what is left of it', () => {
    const rung = { ...row, ringCount: 1, lastRungAt: at };
    expect(ringingNow(rung, new Date(at.getTime() + 20_000))).toEqual({ seconds: 40 });
    expect(ringingNow(rung, new Date(at.getTime() + 120_000))).toEqual({ seconds: 0 }); // on the screen, silent
    expect(ringingNow(rung, new Date(at.getTime() + 5 * 60_000))).toBeNull();
    expect(ringingNow({ ...rung, answeredAt: at }, at)).toBeNull();
    expect(ringingNow({ ...rung, ringCount: 0 }, at)).toBeNull(); // put off
  });
});

describe('the follow-up of an office visit report', () => {
  const v = { completedBefore: false, completed: true, hasFollowUp: false };
  it('is required by the save that finishes the report, and by no other', () => {
    expect(visitFollowUpStep(v)).toBe('required');
    expect(visitFollowUpStep({ ...v, completed: false })).toBe('none');
    expect(visitFollowUpStep({ ...v, completedBefore: true })).toBe('none'); // finished before this rule
    expect(visitFollowUpStep({ ...v, completedBefore: true, time: '10:00' })).toBe('keep'); // and one may be added
    expect(visitFollowUpStep({ ...v, completedBefore: true, hasFollowUp: true })).toBe('keep');
  });
  it('the one exception is the answer that was there already: Follow-up Required, No', () => {
    expect(visitFollowUpStep({ ...v, followUpRequired: false })).toBe('none');
    expect(visitFollowUpStep({ ...v, followUpRequired: false, hasFollowUp: true, completedBefore: true })).toBe('call_off');
    expect(visitFollowUpStep({ ...v, followUpRequired: null })).toBe('required');
    expect(visitFollowUpStep({ ...v, nextPlanStatus: 'cancelled' })).toBe('required'); // "Cancelled" is not a way round it
    expect(visitFollowUpStep({ ...v, nextPlanStatus: 'cancelled', hasFollowUp: true, completedBefore: true })).toBe('call_off');
  });
});
