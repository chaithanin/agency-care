import {
  NoticeAppt, alarmDue, alarmMessage, alarmRecipients, assignedMessage, cancelledMessage, changeRecipients,
  newlyAssigned, postponedMessage, whoLine,
} from './gallery-notify.rules';

const start = new Date('2026-09-22T07:00:00Z'); // 14:00 Bangkok
const min = (n: number) => new Date(start.getTime() - n * 60_000);

const appt = (over: Partial<NoticeAppt> = {}): NoticeAppt => ({
  id: 'a1', startTime: start, meetingMode: 'marina_office', source: 'agency', directChannel: null,
  agency: { name: 'ABC Property' }, customerName: 'Mr. Lee', bringsCustomer: 'yes',
  purposes: ['buy_condo', 'sign_reservation'], projects: [], sale: { name: 'Anna' }, ...over,
});

describe('when the alarm goes off', () => {
  it('is due from 15 minutes before until the start', () => {
    expect(alarmDue(start, min(16))).toBe(false);
    expect(alarmDue(start, min(15))).toBe(true);
    expect(alarmDue(start, min(5))).toBe(true);
    expect(alarmDue(start, min(0))).toBe(false); // started — too late to be useful
    expect(alarmDue(start, min(-1))).toBe(false);
  });

  it('an appointment booked 5 minutes ahead is alarmed at once (still before its start)', () => {
    expect(alarmDue(start, min(5))).toBe(true);
  });
});

describe('who hears it', () => {
  const a = { createdById: 'booker', saleId: 's1', closerId: 'c1', coSaleIds: ['co1', 's1'] };

  it('the alarm goes to whoever booked it and everyone assigned, once each', () => {
    expect(alarmRecipients(a)).toEqual(['booker', 's1', 'c1', 'co1']);
    expect(alarmRecipients({ createdById: 's1', saleId: 's1', closerId: null, coSaleIds: [] })).toEqual(['s1']);
  });

  it('a change is told to everyone except the person who made it', () => {
    expect(changeRecipients(a, 'c1')).toEqual(['booker', 's1', 'co1']);
  });

  it('only people newly added to an appointment hear "booked for you"', () => {
    expect(newlyAssigned(['s1', 'c1'], ['s1', 'c1', 'co1'], 'actor')).toEqual(['co1']);
    expect(newlyAssigned(['s1'], ['s2'], 's2')).toEqual([]); // the actor assigned themself
  });
});

describe('what it says', () => {
  it('names who is coming, the Agency way and the Direct way', () => {
    expect(whoLine(appt())).toBe('ABC Property, bringing Mr. Lee');
    expect(whoLine(appt({ bringsCustomer: 'no', customerName: null }))).toBe('ABC Property (no customer)');
    expect(whoLine(appt({ source: 'direct', directChannel: 'call', agency: null, customerName: 'Ms. Kim' }))).toBe('Ms. Kim (Direct · Call)');
    expect(whoLine(appt({ source: 'direct', directChannel: 'online', agency: null, customerName: 'Ms. Kim' }))).toBe('Ms. Kim (Direct · Online)');
  });

  it('the alarm counts down, carries the time, and links to the appointment', () => {
    const m = alarmMessage(appt(), min(15));
    expect(m.title).toBe('⏰ Appointment in 15 min — 14:00');
    expect(m.body).toContain('ABC Property, bringing Mr. Lee');
    expect(m.body).toContain('Visit Marina Office');
    expect(m.body).toContain('Purpose: Buy condo, Sign Reservation');
    expect(m.body).toContain('Salesperson: Anna');
    expect(m.link).toBe('/appointments?appointment=a1');
  });

  it('a Project Visit lists its projects', () => {
    const m = alarmMessage(appt({ meetingMode: 'project_visit', projects: [{ name: 'The Cloud' }, { name: 'Harmonia' }] }), min(10));
    expect(m.body).toContain('Project Visit: The Cloud, Harmonia');
  });

  it('the alarm ref carries the start time — so a postponed appointment is alarmed again', () => {
    const moved = new Date('2026-09-23T03:00:00Z');
    expect(alarmMessage(appt(), min(10)).refId).not.toBe(alarmMessage(appt({ startTime: moved }), min(10)).refId);
    expect(alarmMessage(appt(), min(10)).refId).toBe(alarmMessage(appt(), min(3)).refId); // but not twice for one time
  });

  it('each postpone is its own notice; a cancel is one notice', () => {
    const was = new Date('2026-09-21T07:00:00Z');
    expect(postponedMessage(appt(), was, 'Rain', 1).refId).toBe('a1:postponed:1');
    expect(postponedMessage(appt(), was, 'Rain', 2).refId).toBe('a1:postponed:2');
    const p = postponedMessage(appt(), was, 'Customer flight delayed', 1);
    expect(p.title).toContain('Tue 22 Sep 14:00');
    expect(p.body).toContain('Was Mon 21 Sep 14:00');
    expect(p.body).toContain('Reason: Customer flight delayed');
    expect(cancelledMessage(appt(), 'Changed mind')).toMatchObject({ refId: 'a1:cancelled' });
    expect(cancelledMessage(appt(), 'Changed mind').body).toContain('Reason: Changed mind');
  });

  it('"booked for you" is sent once per appointment per person', () => {
    expect(assignedMessage(appt()).refId).toBe('a1');
    expect(assignedMessage(appt()).title).toBe('📅 Appointment booked for you — Tue 22 Sep 14:00');
  });
});
