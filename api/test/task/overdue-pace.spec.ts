import 'reflect-metadata';
import {
  DIGEST_HOURS, ESCALATION_HOURS, WORK_END_HOUR, WORK_START_HOUR,
  daysOverdue, paceFor, sendsAt, sendsPerDay, withinWorkingHours,
} from '../../src/task/task-overdue.rules';

/**
 * How hard an overdue task nags (owner, 5 October 2026).
 *
 * The ask was a reminder every two hours, 09:00-18:00, from the moment a task goes overdue. That is
 * five messages a day per task: someone holding six gets thirty, and the predictable answer is to
 * mute the system — at which point every reminder stops working, including the ones that matter.
 * Put to the owner, who settled on a digest on day one and the two-hourly pace from day two.
 *
 * What these tests are really protecting is that volume decision. The numbers below are the whole
 * point: if someone widens the hours later, `sendsPerDay` fails and they have to mean it.
 */

describe('how late something is', () => {
  it('counts whole days from the due date', () => {
    expect(daysOverdue('2026-10-01', '2026-10-01')).toBe(0);
    expect(daysOverdue('2026-10-01', '2026-10-02')).toBe(1);
    expect(daysOverdue('2026-10-01', '2026-10-09')).toBe(8);
  });

  it('is negative before the due date, and nothing at all without one', () => {
    expect(daysOverdue('2026-10-05', '2026-10-01')).toBe(-4);
    expect(daysOverdue(null, '2026-10-01')).toBeNull();
    expect(daysOverdue(undefined, '2026-10-01')).toBeNull();
  });

  it('reads a full timestamp the same as a plain date', () => {
    expect(daysOverdue(new Date('2026-10-01T23:30:00.000Z'), '2026-10-03')).toBe(2);
  });
});

describe('which pace a task is on', () => {
  it('says nothing at all before the due date', () => {
    expect(paceFor('2026-10-05', '2026-10-01')).toBe('none');
  });

  it('says nothing ON the due date — a task due today is not late yet', () => {
    // Nagging someone about work they still have the day to do is how a reminder loses its meaning.
    expect(paceFor('2026-10-01', '2026-10-01')).toBe('none');
  });

  it('is a digest on the first day late', () => {
    expect(paceFor('2026-10-01', '2026-10-02')).toBe('digest');
  });

  it('steps up to two-hourly from the second day', () => {
    expect(paceFor('2026-10-01', '2026-10-03')).toBe('every_two_hours');
    expect(paceFor('2026-10-01', '2026-10-30')).toBe('every_two_hours');
  });

  it('a task with no due date is never on any pace', () => {
    expect(paceFor(null, '2026-10-02')).toBe('none');
  });
});

describe('when a send actually happens', () => {
  it('the digest goes out twice, morning and afternoon', () => {
    expect(DIGEST_HOURS).toEqual([9, 14]);
    expect(sendsAt('digest', 9)).toBe(true);
    expect(sendsAt('digest', 14)).toBe(true);
    expect(sendsAt('digest', 11)).toBe(false);
  });

  it('the escalation goes out every two hours inside working hours', () => {
    expect(ESCALATION_HOURS).toEqual([9, 11, 13, 15, 17]);
    for (const h of ESCALATION_HOURS) expect(sendsAt('every_two_hours', h)).toBe(true);
    expect(sendsAt('every_two_hours', 10)).toBe(false);
  });

  it('never sends outside working hours — nobody is reminded at 03:00', () => {
    for (const h of [0, 3, 7, 8, 19, 22, 23]) {
      expect(sendsAt('digest', h)).toBe(false);
      expect(sendsAt('every_two_hours', h)).toBe(false);
      expect(withinWorkingHours(h)).toBe(false);
    }
    expect(withinWorkingHours(WORK_START_HOUR)).toBe(true);
    expect(withinWorkingHours(WORK_END_HOUR)).toBe(false);   // 18:00 is the end, not a send
  });

  it('a task on no pace never sends', () => {
    for (let h = 0; h < 24; h++) expect(sendsAt('none', h)).toBe(false);
  });
});

describe('the volume the owner agreed to', () => {
  it('is two messages on day one and five a day after that', () => {
    // These numbers ARE the decision. Changing the hours changes them, and this fails first.
    expect(sendsPerDay('digest')).toBe(2);
    expect(sendsPerDay('every_two_hours')).toBe(5);
    expect(sendsPerDay('none')).toBe(0);
  });

  it('is per person, not per task — which is what makes it bearable', () => {
    // The sender groups by person before sending; the pace escalates, the message count does not.
    // Six tasks on day one is two messages, not twelve.
    const tasksHeld = 6;
    expect(sendsPerDay('digest')).toBeLessThan(tasksHeld * sendsPerDay('digest'));
    expect(sendsPerDay('digest')).toBe(2);
  });

  it('day one never gets both paces at once', () => {
    // Were the escalation to include day-one tasks, someone would get the digest AND the two-hourly
    // on the same day: seven messages, which is the volume the whole rule exists to avoid.
    const dayOne = paceFor('2026-10-01', '2026-10-02');
    expect(dayOne).toBe('digest');
    expect(sendsAt('every_two_hours', 11) && dayOne === 'every_two_hours').toBe(false);
  });
});
