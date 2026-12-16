import { readFileSync } from 'fs';
import { join } from 'path';
import {
  DAY_OFF_SILENT_KEYS, dayKey, dayOffError, dayOffIndex, isOffOn, silencedOnDayOff,
} from '../../src/staff-schedule/day-off.rules';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';

/**
 * AC-07 - a day off that actually stops something (2026-10-13).
 *
 * Acceptance: "Day-off employees cannot be assigned activities on the applicable date. No reminders
 * are sent for the covered day-off schedule. The user receives a clear validation message when a
 * blocked action is attempted."
 *
 * ── What existed, and what did not ────────────────────────────────────────────
 *
 * The schedule was already there: `StaffSchedule` rows with `type: 'day_off'`, a Staff Calendar
 * page, and a manager-only API to write them. What did not exist was any CONSEQUENCE - `visit.service.ts`
 * never looked at the schedule, so work could still be assigned to somebody on leave, and the
 * morning reminders still went to them.
 *
 * The TigerSoft import is the other half of AC-07 and is not here: it needs their API, which nobody
 * has confirmed exists. Saying so beats shipping a sync against a guessed interface.
 *
 * ── The two halves carry very different risk ──────────────────────────────────
 *
 * BLOCKING is safe to get slightly wrong: somebody sees a message and acts on it.
 *
 * SILENCING is not, because nobody sees what did not arrive. So silencing is an explicit
 * allow-list that defaults to SENDING, and these tests spend most of their effort on what must
 * still get through.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

const row = (employeeId: string, date: string, type = 'day_off') => ({ employeeId, date, type });

describe('reading the schedule', () => {
  it('a day off on the date is a day off', () => {
    const ix = dayOffIndex([row('e1', '2026-10-20')]);
    expect(isOffOn(ix, 'e1', '2026-10-20')).toBe(true);
  });

  it('another date is not', () => {
    const ix = dayOffIndex([row('e1', '2026-10-20')]);
    expect(isOffOn(ix, 'e1', '2026-10-21')).toBe(false);
  });

  it('another employee is not', () => {
    const ix = dayOffIndex([row('e1', '2026-10-20')]);
    expect(isOffOn(ix, 'e2', '2026-10-20')).toBe(false);
  });

  it('a `working` row is not a day off', () => {
    expect(isOffOn(dayOffIndex([row('e1', '2026-10-20', 'working')]), 'e1', '2026-10-20')).toBe(false);
  });

  it('an unknown type is NOT treated as leave', () => {
    // A later feature adding `half_day` or `training` must not start blocking real work by accident.
    // Blocking on an unrecognised value would be a guess, and the safe guess is "they are working".
    expect(isOffOn(dayOffIndex([row('e1', '2026-10-20', 'half_day')]), 'e1', '2026-10-20')).toBe(false);
  });

  it('a timestamp on the day still matches the day', () => {
    const ix = dayOffIndex([{ employeeId: 'e1', date: new Date('2026-10-20T00:00:00.000Z'), type: 'day_off' }]);
    expect(isOffOn(ix, 'e1', new Date('2026-10-20T13:45:00.000Z'))).toBe(true);
  });

  it('a nonsense date matches nothing instead of throwing', () => {
    expect(dayKey('not-a-date')).toBe('');
    expect(isOffOn(dayOffIndex([row('e1', '2026-10-20')]), 'e1', 'not-a-date')).toBe(false);
    expect(dayOffIndex([row('e1', 'not-a-date')]).size).toBe(0);
  });

  it('empty or missing input is empty, not an error', () => {
    expect(dayOffIndex([]).size).toBe(0);
    expect(dayOffIndex(undefined as never).size).toBe(0);
  });
});

describe('the message a person actually sees', () => {
  it('names the person and the date', () => {
    // Whoever is assigning is usually looking at several people and several dates; "this employee
    // is off" would leave them guessing which.
    const m = dayOffError('Kate', ['2026-10-20']);
    expect(m).toContain('Kate');
    expect(m).toContain('2026-10-20');
    expect(m).toContain('day off');
  });

  it('lists several dates, in order', () => {
    const m = dayOffError('Kate', ['2026-10-22', '2026-10-20']);
    expect(m.indexOf('2026-10-20')).toBeLessThan(m.indexOf('2026-10-22'));
  });

  it('a long series is summarised rather than printed in full', () => {
    const m = dayOffError('Kate', ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07']);
    expect(m).toContain('and 2 more');
  });

  it('duplicates are collapsed', () => {
    expect(dayOffError('Kate', ['2026-10-20', '2026-10-20'])).not.toContain('and');
  });

  it('a missing name still reads as a sentence', () => {
    expect(dayOffError('', ['2026-10-20'])).toMatch(/^That employee is on a day off/);
    expect(dayOffError('   ', [])).toMatch(/^That employee is on a day off/);
  });
});

describe('assignment is refused, before anything is written', () => {
  const svc = SRC('visit', 'visit.service.ts');
  // the check itself, shared with the follow-up a report ends with (2026-12-08)
  const guard = SRC('staff-schedule', 'day-off.guard.ts');

  it('a single plan is checked', () => {
    expect(svc).toContain('await this.assertNotOnDayOff(dto.employeeId, [new Date(dto.planDate)], employee.name);');
  });

  it('the check runs BEFORE the create, so a refusal leaves nothing behind', () => {
    const checkAt = svc.indexOf('await this.assertNotOnDayOff(dto.employeeId, [new Date(dto.planDate)]');
    const createAt = svc.indexOf('data: { ...baseData, planDate: new Date(dto.planDate) },');
    expect(checkAt).toBeGreaterThan(-1);
    expect(createAt).toBeGreaterThan(checkAt);
  });

  it('every date of a recurring series is checked', () => {
    expect(svc).toContain('await this.assertNotOnDayOff(dto.employeeId, dates, employee.name);');
  });

  it('one bad date in a series refuses the whole request', () => {
    // Creating eleven of twelve would be a silent gap in a recurring plan - worse than being told
    // to pick different dates.
    expect(svc).toContain('ONE of them being a day off refuses the whole');
    expect(guard).toContain('throw new BadRequestException(dayOffError(');
  });

  // Changed 2026-12-15: the older "every agency on one day" bulk is refused for having no category,
  // so the bulk that remains is the items one, which checks every date it would write.
  it('a bulk create for many agencies is checked too', () => {
    expect(svc).toContain('await this.assertNotOnDayOff(dto.employeeId, dates, who?.name ?? undefined);');
    expect(svc).toContain('send the plans as items, each with its category');
  });

  it('it asks the database once for the whole set of dates', () => {
    expect(guard).toContain("where: { employeeId, type: 'day_off', date: { in: keys.map(");
  });

  it('an unreadable schedule does not block real work', () => {
    /**
     * Failing closed here would stop every plan in the product the moment one table hiccuped.
     *
     * Guarded as a whole rather than with `.catch` on the promise: my first version used `.catch`,
     * which cannot help when the schedule cannot be reached AT ALL - the property access throws
     * before a promise exists, and three existing specs went red on correct intent. A rejected
     * query and an unreachable table are the same thing to a caller.
     */
    expect(svc).toContain('return assertNotOnDayOff(this.prisma, employeeId, dates, employeeName);');
    const body = guard.slice(guard.indexOf('export async function assertNotOnDayOff'));
    expect(body).toContain('try {');
    expect(body).toContain('} catch {');
    // The guard returns instead of rethrowing: an unreadable schedule means "carry on", not "stop".
    const catchAt = body.indexOf('} catch {');
    expect(body.slice(catchAt, catchAt + 40)).toContain('return;');
  });

  it('but a genuine day off still throws - the refusal is outside the guard', () => {
    expect(svc).toContain('return assertNotOnDayOff(this.prisma, employeeId, dates, employeeName);');
    const body = guard.slice(guard.indexOf('export async function assertNotOnDayOff'));
    const catchAt = body.indexOf('} catch {');
    const throwAt = body.indexOf('throw new BadRequestException(dayOffError(');
    expect(throwAt).toBeGreaterThan(catchAt);
  });
});

describe('what a day off silences - and what it must not', () => {
  it('the list is short and explicit', () => {
    expect(DAY_OFF_SILENT_KEYS.length).toBeGreaterThan(0);
    expect(DAY_OFF_SILENT_KEYS.length).toBeLessThan(25);
  });

  it('every key on it is a real notification in the registry', () => {
    // A key that matches nothing silences nothing, and reads as if it does.
    const known = new Set(NOTIFICATIONS.map((n) => n.key));
    for (const k of DAY_OFF_SILENT_KEYS) expect(known.has(k)).toBe(true);
  });

  it('and every one of them is automatic, never something a person pressed send on', () => {
    const byKey = new Map(NOTIFICATIONS.map((n) => [n.key, n]));
    for (const k of DAY_OFF_SILENT_KEYS) expect(byKey.get(k)!.kind).toBe('auto');
  });

  it('the morning brief and the day nudges are silenced', () => {
    for (const k of ['daily_brief', 'midday', 'afternoon', 'evening', 'dpc_l1', 'plan_reminder']) {
      expect(silencedOnDayOff(k)).toBe(true);
    }
  });

  it('manager escalations about OTHER people are NOT silenced', () => {
    // These are the dangerous ones. Silencing them because the manager is off hides a problem with
    // staff who are working - the opposite of what a day off should mean.
    for (const k of ['dpc_l2', 'dpc_l3', 'plan_escalation', 'visit_escalate', 'visit_sla', 'five_day_alert', 'team_no_checkin', 'notif_summary', 'followup_escalation']) {
      expect(silencedOnDayOff(k)).toBe(false);
    }
  });

  it('appointment alarms are NOT silenced', () => {
    // If an appointment somehow exists on a day off, the alarm is the one thing that stops a
    // customer being stood up. The block is what should prevent that appointment; swallowing its
    // alarm too would turn one mistake into two.
    expect(silencedOnDayOff('appointment_alarm')).toBe(false);
    expect(silencedOnDayOff('confirm_appointment')).toBe(false);
    expect(silencedOnDayOff('appointment_assigned')).toBe(false);
    expect(silencedOnDayOff('appointment_changed')).toBe(false);
  });

  it('an unknown key is not silenced', () => {
    // The default direction is SEND, because nobody sees a message that did not arrive.
    expect(silencedOnDayOff('something_new')).toBe(false);
    expect(silencedOnDayOff('')).toBe(false);
  });

  it('nothing manual is on the list', () => {
    const manual = new Set(NOTIFICATIONS.filter((n) => n.kind === 'manual').map((n) => n.key));
    for (const k of DAY_OFF_SILENT_KEYS) expect(manual.has(k)).toBe(false);
  });
});

describe('where the silencing happens', () => {
  const msg = SRC('notification', 'messaging.service.ts');

  it('at the one place every employee notification passes through', () => {
    // A rule applied in each of the twelve scheduled jobs is a rule that will be missing from the
    // thirteenth.
    expect(msg).toContain('if (silencedOnDayOff(key) && await this.offToday(employeeId)) {');
  });

  it('the card form is covered too', () => {
    // Otherwise the silenced reminder simply arrives as a card instead.
    const hits = msg.match(/silencedOnDayOff\(key\) && await this\.offToday\(employeeId\)/g) ?? [];
    expect(hits.length).toBe(2);
  });

  it('the switch is still checked first', () => {
    // An administrator turning a notification off must still win; the day-off rule is narrower.
    const at = msg.indexOf('async notifyEmployeeFor(');
    const body = msg.slice(at, at + 500);
    expect(body.indexOf('await this.on(key)')).toBeLessThan(body.indexOf('silencedOnDayOff(key)'));
  });

  it('an unreadable schedule silences NOTHING', () => {
    // Failing the other way would drop real messages whenever one table hiccuped, and nobody sees
    // a message that did not arrive. Guarded as a whole, for the same reason as the block above.
    const at = msg.indexOf('private async offToday');
    const body = msg.slice(at, at + 900);
    expect(body).toContain('try {');
    expect(body).toContain('} catch {');
    // `false` means "not off", so the reminder goes out. The other value would silence it.
    const catchAt = body.indexOf('} catch {');
    expect(body.slice(catchAt, catchAt + 40)).toContain('return false;');
  });

  it('it looks at today, which is the day the reminder is about', () => {
    // Bangkok's date since 2026-11-28 - the UTC one is still yesterday until 07:00
    expect(msg).toContain('const today = bangkokToday();');
  });
});

describe('the TigerSoft half is absent on purpose', () => {
  it('no sync was written against a guessed interface', () => {
    const svc = SRC('staff-schedule', 'day-off.rules.ts');
    expect(svc).not.toContain('tigersoft');
    expect(svc).not.toContain('TigerSoft');
  });
});
