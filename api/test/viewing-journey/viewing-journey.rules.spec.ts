import {
  JOURNEY, activation, addBangkokMonths, customersByAgency, effectiveDue, firstSteps, isViewing, journeyStatsBySeller,
  nextMonthSeq, parseAnswer, sellerCandidates, stepDueAt, stepKind, stepLabel, stepState, STEP_OUTCOMES, END_OUTCOMES,
  FIRST_MONTH_SEQ, doneOnTime, outcomeLabel,
} from '../../src/viewing-journey/viewing-journey.rules';
import { JOURNEY_ORIGIN, JOURNEY_SWITCH } from '../../src/viewing-journey/viewing-journey.keys';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';

const bkk = (day: string, time: string) => new Date(`${day}T${time}:00+07:00`);

describe('the after-viewing journey: its steps and when they are due', () => {
  const viewed = bkk('2026-12-15', '14:00');

  it('1 hour, 1 day, 2 days, 1 week, then the first month', () => {
    expect(firstSteps(viewed).map((s) => [s.seq, s.kind, s.dueAt.toISOString()])).toEqual([
      [1, '1h', bkk('2026-12-15', '15:00').toISOString()],
      [2, '1d', bkk('2026-12-16', '14:00').toISOString()],
      [3, '2d', bkk('2026-12-17', '14:00').toISOString()],
      [4, '1w', bkk('2026-12-22', '14:00').toISOString()],
      [5, '1m', bkk('2027-01-15', '14:00').toISOString()],
    ]);
    expect([1, 4, 5, 6, 16].map(stepLabel)).toEqual(['1 hour', '1 week', '1 month', '2 months', '12 months']);
    expect(stepKind(7)).toBe('3m');
  });

  it('a step that would fall at night waits for 08:00 Bangkok, as every ring does', () => {
    expect(stepDueAt(bkk('2026-12-15', '19:30'), 1)).toEqual(bkk('2026-12-16', '08:00'));
    expect(stepDueAt(bkk('2026-12-15', '06:30'), 1)).toEqual(bkk('2026-12-15', '08:00'));
    expect(stepDueAt(bkk('2026-12-15', '18:00'), 1)).toEqual(bkk('2026-12-15', '19:00'));
  });

  it('months are calendar months on the Bangkok clock; the 31st becomes the end of a short month', () => {
    expect(addBangkokMonths(bkk('2027-01-31', '10:00'), 1)).toEqual(bkk('2027-02-28', '10:00'));
    expect(addBangkokMonths(bkk('2026-12-15', '00:30'), 1)).toEqual(bkk('2027-01-15', '00:30'));
    expect(stepDueAt(bkk('2026-12-15', '10:00'), FIRST_MONTH_SEQ + 2)).toEqual(bkk('2027-03-15', '10:00'));
  });

  it('one month at a time, up to the last month', () => {
    expect(nextMonthSeq(1)).toBeNull();
    expect(nextMonthSeq(4)).toBeNull();
    expect(nextMonthSeq(5)).toBe(6);
    expect(nextMonthSeq(4 + JOURNEY.maxMonths - 1)).toBe(4 + JOURNEY.maxMonths);
    expect(nextMonthSeq(4 + JOURNEY.maxMonths)).toBeNull();
  });
});

describe('what a viewing is, and who follows it up', () => {
  it('a project visit or a site visit, not deleted — the Online Sale summary\'s own two marks', () => {
    expect(isViewing({ meetingMode: 'project_visit' })).toBe(true);
    expect(isViewing({ visitType: 'site_visit' })).toBe(true);
    expect(isViewing({ meetingMode: 'marina_office', visitType: 'customer_visit' })).toBe(false);
    expect(isViewing({ meetingMode: 'online_meeting' })).toBe(false);
    expect(isViewing({ meetingMode: 'project_visit', deletedAt: new Date() })).toBe(false);
  });

  it('the person named for the follow-up, then the customer\'s seller, the visit\'s, the deal\'s — once each', () => {
    expect(sellerCandidates(
      { followUpResponsibleId: 'u-f', saleId: 'u-s', saleIds: ['u-s', 'u-t'] },
      { ownerIds: ['e-o', 'e-o'] },
      { saleId: 'u-d' },
    )).toEqual([{ userId: 'u-f' }, { employeeId: 'e-o' }, { userId: 'u-s' }, { userId: 'u-t' }, { userId: 'u-d' }]);
    expect(sellerCandidates({ saleId: null }, null, null)).toEqual([]);
  });
});

describe('setting a step up', () => {
  const due = bkk('2026-12-20', '10:00');
  it('a day ahead it gets its task and ring; over 12 hours late it is missed instead', () => {
    expect(activation(due, bkk('2026-12-19', '09:59'))).toBe('later');
    expect(activation(due, bkk('2026-12-19', '10:00'))).toBe('now');
    expect(activation(due, bkk('2026-12-20', '22:00'))).toBe('now');
    expect(activation(due, bkk('2026-12-20', '22:01'))).toBe('missed');
  });
});

describe('where a step stands', () => {
  const step = { dueAt: bkk('2026-12-16', '14:00') };
  const at = (t: string, d = '2026-12-16') => bkk(d, t);

  it('upcoming, due today, overdue', () => {
    expect(stepState(step, null, at('10:00', '2026-12-15'))).toBe('upcoming');
    expect(stepState(step, null, at('09:00'))).toBe('due_today');
    expect(stepState(step, null, at('14:00'))).toBe('overdue');
  });

  it('its own outcome first, then its task: closing the task on the Tasks page is doing the step', () => {
    expect(stepState({ ...step, doneAt: at('09:00'), outcome: 'reached' }, null, at('15:00'))).toBe('done');
    expect(stepState({ ...step, doneAt: at('09:00'), outcome: 'missed' }, null, at('15:00'))).toBe('missed');
    expect(stepState({ ...step, doneAt: at('09:00'), outcome: 'journey_ended' }, null, at('15:00'))).toBe('cancelled');
    expect(stepState(step, { status: 'done' }, at('15:00'))).toBe('done');
    expect(stepState(step, { status: 'cancelled' }, at('15:00'))).toBe('cancelled');
  });

  it('a task moved to another day moves the step with it', () => {
    const task = { status: 'pending', dueDate: new Date('2026-12-18T00:00:00Z'), dueTime: '09:30' };
    expect(effectiveDue(step, task)).toEqual(bkk('2026-12-18', '09:30'));
    expect(stepState(step, task, at('15:00'))).toBe('upcoming');
    // a task with no time keeps the step's own time
    expect(effectiveDue(step, { status: 'pending', dueDate: new Date('2026-12-18T00:00:00Z'), dueTime: null })).toEqual(bkk('2026-12-18', '14:00'));
  });

  it('on time = done by the end of the Bangkok day it was due', () => {
    expect(doneOnTime(bkk('2026-12-16', '14:00'), bkk('2026-12-16', '23:59'))).toBe(true);
    expect(doneOnTime(bkk('2026-12-16', '14:00'), bkk('2026-12-17', '00:01'))).toBe(false);
  });
});

describe('what came of it', () => {
  it('one of the listed outcomes, with a note; Other needs the note', () => {
    expect(parseAnswer({ outcome: 'reached', note: '  will call back  ' }, STEP_OUTCOMES)).toEqual({ outcome: 'reached', note: 'will call back' });
    expect(parseAnswer({ outcome: 'bought' }, END_OUTCOMES)).toEqual({ outcome: 'bought', note: null });
    expect(() => parseAnswer({ outcome: 'bought' }, STEP_OUTCOMES)).toThrow(/Choose what came of it/);
    expect(() => parseAnswer({ outcome: 'other' }, STEP_OUTCOMES)).toThrow(/Write what happened/);
    expect(() => parseAnswer(null, STEP_OUTCOMES)).toThrow();
    // the system's own outcomes are never chosen on the page
    expect(() => parseAnswer({ outcome: 'missed' }, STEP_OUTCOMES)).toThrow();
    expect(() => parseAnswer({ outcome: 'replaced' }, END_OUTCOMES)).toThrow();
    expect(outcomeLabel('replaced')).toMatch(/newer viewing/);
  });
});

describe('the reports', () => {
  const range = { gte: bkk('2026-12-01', '00:00'), lt: bkk('2027-01-01', '00:00') };

  it('per seller: viewings and steps in the range, open journeys and overdue steps as they are now', () => {
    const journeys = [
      { id: 'j1', userId: 'u-a', viewedAt: bkk('2026-12-05', '10:00'), status: 'open' },
      { id: 'j2', userId: 'u-a', viewedAt: bkk('2026-11-20', '10:00'), status: 'open' },
      { id: 'j3', userId: null, viewedAt: bkk('2026-12-06', '10:00'), status: 'ended' },
    ];
    const s = (journeyId: string, state: any, due: Date, doneAt: Date | null = null, userId: string | null = 'u-a') => ({ journeyId, userId, state, due, doneAt });
    const stats = journeyStatsBySeller(journeys, [
      s('j1', 'done', bkk('2026-12-05', '11:00'), bkk('2026-12-05', '18:00')),
      s('j1', 'done', bkk('2026-12-06', '10:00'), bkk('2026-12-08', '10:00')),
      s('j1', 'missed', bkk('2026-12-07', '10:00'), bkk('2026-12-08', '10:00')),
      s('j1', 'overdue', bkk('2026-12-12', '10:00')),
      s('j2', 'overdue', bkk('2026-11-21', '10:00')), // overdue now, though due before the range
      s('j1', 'cancelled', bkk('2026-12-13', '10:00')),
      s('j3', 'done', bkk('2026-12-06', '11:00'), bkk('2026-12-06', '12:00'), null),
    ], range);
    expect(stats.get('u-a')).toEqual({ viewings: 1, openJourneys: 2, stepsDue: 4, doneOnTime: 1, doneLate: 1, missed: 1, overdueNow: 2 });
    expect(stats.get('')).toEqual({ viewings: 1, openJourneys: 0, stepsDue: 1, doneOnTime: 1, doneLate: 0, missed: 0, overdueNow: 0 });
  });

  it('per agency: customers, still active, viewed, in a journey, in the pipeline, sold; no agency last', () => {
    const rows = customersByAgency({
      leads: [
        { id: 'l1', agencyId: 'ag1', status: 'active' },
        { id: 'l2', agencyId: 'ag1', status: 'closed' },
        { id: 'l3', agencyId: 'ag2', status: 'active' },
        { id: 'l4', agencyId: null, status: 'active' },
        { id: 'l5', agencyId: null, status: 'active' },
        { id: 'l6', agencyId: null, status: 'active' },
      ],
      journeys: [{ leadId: 'l1', status: 'open' }, { leadId: 'l2', status: 'ended' }],
      deals: [{ leadId: 'l1', bucket: 'followUp1' }, { leadId: 'l2', bucket: 'closedDeals' }, { leadId: 'l3', bucket: 'cancelled' }],
      isClosed: (s) => s === 'closed',
    });
    expect(rows).toEqual([
      { agencyId: 'ag1', customers: 2, active: 1, viewed: 2, inJourney: 1, inPipeline: 1, sold: 1 },
      { agencyId: 'ag2', customers: 1, active: 1, viewed: 0, inJourney: 0, inPipeline: 0, sold: 0 },
      { agencyId: null, customers: 3, active: 3, viewed: 0, inJourney: 0, inPipeline: 0, sold: 0 },
    ]);
  });
});

describe('its switch', () => {
  it('is on the Notification Center page under Sales & Leads, and starts Off', () => {
    const def = NOTIFICATIONS.find((n) => n.key === JOURNEY_SWITCH)!;
    expect(def).toMatchObject({ kind: 'auto', section: 'Sales & Leads', defaultOn: false, channels: ['In-app'] });
    expect(JOURNEY_ORIGIN).toBe('journey_step');
  });
});
