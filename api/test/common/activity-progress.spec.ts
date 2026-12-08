import { OFF_PLAN_STATUSES, isReported, isWorked, progressOf, reportState, workedWhere } from '../../src/common/activity-progress';
import { isDonePlan } from '../../src/dashboard/seller-activity-split';

/**
 * The Manager Report of 7 December showed 0 agency visits and the Dashboard 3 calls, while the team had
 * made nine and written five of them up: every report waited for the plan's last step, Next Action.
 * "It has a bug, the data is not connected to our team reports" (2026-12-08).
 */
const R = { id: 'r1' };
const C = { id: 'c1' };
const DAY = '2026-12-07';
const NEXT = '2026-12-08';

describe('was it made, and is it written up', () => {
  it('a saved report counts before the follow-up is chosen', () => {
    const plan = { status: 'pending', report: R };
    expect(isWorked(plan)).toBe(true);
    expect(isReported(plan)).toBe(true);
    expect(isDonePlan(plan)).toBe(true);
    expect(progressOf({ ...plan, planDate: new Date(DAY) }, DAY)).toEqual({ reportState: 'written', worked: true, followUpMissing: true });
    expect(progressOf({ ...plan, status: 'done', planDate: new Date(DAY) }, DAY).followUpMissing).toBe(false);
  });

  it('work without a report is missing its report on the same day', () => {
    expect(reportState({ status: 'checked_in', checkin: C }, DAY, DAY)).toBe('missing');
    expect(reportState({ status: 'pending', communicationType: 'call' }, DAY, DAY)).toBe('missing');
    expect(reportState({ status: 'done' }, DAY, DAY)).toBe('missing');
  });

  it('a plan nobody touched is waiting until its day has passed', () => {
    expect(reportState({ status: 'pending' }, DAY, DAY)).toBe('waiting');
    expect(reportState({ status: 'pending' }, NEXT, DAY)).toBe('waiting');
    expect(reportState({ status: 'pending' }, DAY, NEXT)).toBe('missing');
    expect(isWorked({ status: 'pending' })).toBe(false);
    expect(isWorked({ status: 'missed' })).toBe(false);
  });

  it('a cancelled or moved plan owes no report and is never done', () => {
    for (const status of OFF_PLAN_STATUSES) {
      const plan = { status, report: R, checkin: C, communicationType: 'call' };
      expect(reportState(plan, DAY, NEXT)).toBe('cancelled');
      expect(isWorked(plan) || isReported(plan) || isDonePlan(plan)).toBe(false);
    }
  });

  it('the database asks the same question as the function', () => {
    const where = workedWhere() as any;
    const matches = (p: any) => !where.status.notIn.includes(p.status) && where.OR.some((c: any) =>
      c.status ? p.status === c.status : c.report ? !!p.report : c.checkin ? !!p.checkin : !!p.communicationType);
    for (const status of ['pending', 'done', 'checked_in', 'missed', ...OFF_PLAN_STATUSES])
      for (const report of [null, R]) for (const checkin of [null, C]) for (const communicationType of [null, 'call'])
        expect(matches({ status, report, checkin, communicationType })).toBe(isWorked({ status, report, checkin, communicationType }));
  });
});
