/**
 * FR11 — one connected schedule and calendar: appointments join the merge.
 *
 * FR11 was already true for two of the three records people plan work with: the calendar merged
 * VisitPlans and Tasks. Appointments were absent, so a booked, alarmed, checked-in gallery
 * appointment did not appear on the calendar at all and the month showed free time that was not.
 *
 * The two claims these tests exist to keep honest:
 *
 *   - an appointment belongs to EVERY participant's calendar and is still ONE appointment
 *     ("a plan created in one entry point is visible in all permitted views ... without creating
 *     a second appointment");
 *   - an overlap is only ever claimed between two appointments of the same person whose times
 *     really intersect. Plans and tasks carry a DAY, not a time, and two things on one day are
 *     not a clash. A warning that fires on every busy day is a warning nobody reads.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  appointmentIsFor, buildCalendarDays, countByKind, isDeadAppointment, markOverlaps,
  type AppointmentRow, type CalendarDayRow,
} from '../../src/scheduling/calendar-merge.rules';

const D = (iso: string) => new Date(iso);

const appt = (over: Partial<AppointmentRow> & { start?: string; end?: string } = {}): AppointmentRow => ({
  id: over.id ?? 'a1',
  apptDate: over.apptDate ?? D('2026-10-20T00:00:00Z'),
  startTime: over.start === null ? null : D(`2026-10-20T${over.start ?? '10:00'}:00Z`),
  endTime: over.end === null ? null : D(`2026-10-20T${over.end ?? '11:00'}:00Z`),
  status: over.status ?? 'confirmed',
  // `=== undefined`, not `??`: a case that passes null means "this appointment has no type",
  // and `??` would hand it the default back and quietly test the wrong thing.
  apptType: over.apptType === undefined ? 'showroom' : over.apptType,
  postponeCount: over.postponeCount ?? 0,
  originalDate: over.originalDate ?? null,
  customerName: over.customerName ?? null,
  agency: over.agency === undefined ? { name: 'Alpha Agency' } : over.agency,
  sale: over.sale === undefined ? { name: 'Anna Chen' } : over.sale,
  closer: over.closer === undefined ? null : over.closer,
});

const plan = (date: string) => ({
  planDate: D(`${date}T00:00:00Z`), status: 'pending', actionType: 'visit_agency',
  agency: { name: 'Alpha Agency' }, employee: { name: 'Anna Chen' },
});

const task = (date: string) => ({
  dueDate: D(`${date}T00:00:00Z`), status: 'in_progress', title: 'Call back',
  agency: null, assignedTo: { name: 'Anna Chen' },
});

const rowsOn = (days: Record<string, CalendarDayRow[]>, date: string) => days[date] ?? [];

describe('FR11 · an appointment on the calendar', () => {
  it('appears on its day, as its own kind', () => {
    const days = buildCalendarDays([], [], [appt()]);
    const rows = rowsOn(days, '2026-10-20');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'appointment', agencyName: 'Alpha Agency', employeeName: 'Anna Chen' });
  });

  it('carries its time, which a plan and a task do not', () => {
    const days = buildCalendarDays([plan('2026-10-20')], [task('2026-10-20')], [appt({ start: '14:00', end: '15:30' })]);
    const rows = rowsOn(days, '2026-10-20');
    const a = rows.find((r) => r.kind === 'appointment')!;
    expect([a.startTime, a.endTime]).toEqual(['14:00', '15:30']);
    for (const r of rows.filter((x) => x.kind !== 'appointment')) {
      expect(r.startTime).toBeUndefined();
      expect(r.endTime).toBeUndefined();
    }
  });

  it('sits beside the plans and tasks of the same day rather than replacing them', () => {
    const days = buildCalendarDays([plan('2026-10-20')], [task('2026-10-20')], [appt()]);
    expect(countByKind(rowsOn(days, '2026-10-20'))).toEqual({ plan: 1, task: 1, appointment: 1 });
  });

  it('is labelled by the customer when there is no agency, and never by an invented name', () => {
    const noAgency = buildCalendarDays([], [], [appt({ agency: null, customerName: 'Khun Somchai' })]);
    expect(rowsOn(noAgency, '2026-10-20')[0].agencyName).toBe('Khun Somchai');

    const bare = buildCalendarDays([], [], [appt({ agency: null, customerName: null, apptType: null })]);
    expect(rowsOn(bare, '2026-10-20')[0].agencyName).toBe('Appointment');
  });

  it('shows the closer when no seller holds it, and nobody when neither does', () => {
    const byCloser = buildCalendarDays([], [], [appt({ sale: null, closer: { name: 'Carl Ford' } })]);
    expect(rowsOn(byCloser, '2026-10-20')[0].employeeName).toBe('Carl Ford');

    const orphan = buildCalendarDays([], [], [appt({ sale: null, closer: null })]);
    expect(rowsOn(orphan, '2026-10-20')[0].employeeName).toBe('');
  });

  it('is marked as rescheduled when it was moved, by count or by an original date', () => {
    expect(rowsOn(buildCalendarDays([], [], [appt({ postponeCount: 2 })]), '2026-10-20')[0])
      .toMatchObject({ rescheduled: true, postponeCount: 2 });
    expect(rowsOn(buildCalendarDays([], [], [appt({ originalDate: D('2026-10-18T00:00:00Z') })]), '2026-10-20')[0].rescheduled)
      .toBe(true);
    expect(rowsOn(buildCalendarDays([], [], [appt()]), '2026-10-20')[0].rescheduled).toBe(false);
  });

  it('holds no time once it is cancelled', () => {
    const rows = rowsOn(buildCalendarDays([], [], [appt({ status: 'cancelled' })]), '2026-10-20');
    expect(rows[0].status).toBe('cancelled');
    expect([rows[0].startTime, rows[0].endTime]).toEqual([null, null]);
  });

  it('treats the statuses that mean "not happening" as dead, case-insensitively', () => {
    for (const s of ['cancelled', 'Canceled', 'DELETED', 'no_show']) expect(isDeadAppointment(s)).toBe(true);
    for (const s of ['confirmed', 'pending', 'arrived', '']) expect(isDeadAppointment(s)).toBe(false);
  });
});

describe('FR11 · whose calendar an appointment is on', () => {
  const ids = { saleId: 'u-sale', closerId: 'u-closer', coSaleIds: ['u-co'], participantIds: ['u-part'] };

  it('is on the seller, the closer, a co-seller and a listed participant', () => {
    for (const u of ['u-sale', 'u-closer', 'u-co', 'u-part']) expect(appointmentIsFor(ids, u)).toBe(true);
  });

  it('is not on anybody else', () => {
    expect(appointmentIsFor(ids, 'u-other')).toBe(false);
  });

  it('is on nobody when the id is empty, rather than on everybody', () => {
    expect(appointmentIsFor(ids, '')).toBe(false);
  });

  it('copes with the arrays being absent', () => {
    expect(appointmentIsFor({ saleId: 'u-sale' }, 'u-sale')).toBe(true);
    expect(appointmentIsFor({ saleId: 'u-sale' }, 'u-co')).toBe(false);
  });
});

describe('FR11 · overlapping appointments', () => {
  it('flags two that really intersect, both of them', () => {
    const days = buildCalendarDays([], [], [
      appt({ id: 'a1', start: '10:00', end: '11:30' }),
      appt({ id: 'a2', start: '11:00', end: '12:00' }),
    ]);
    const rows = rowsOn(days, '2026-10-20');
    expect(rows.map((r) => r.overlaps)).toEqual([true, true]);
  });

  it('does not flag back-to-back meetings', () => {
    const days = buildCalendarDays([], [], [
      appt({ id: 'a1', start: '10:00', end: '11:00' }),
      appt({ id: 'a2', start: '11:00', end: '12:00' }),
    ]);
    expect(rowsOn(days, '2026-10-20').some((r) => r.overlaps)).toBe(false);
  });

  it('does not flag two people who are each busy at the same time', () => {
    const days = buildCalendarDays([], [], [
      appt({ id: 'a1', start: '10:00', end: '11:00', sale: { name: 'Anna Chen' } }),
      appt({ id: 'a2', start: '10:30', end: '11:30', sale: { name: 'Bob Jones' } }),
    ]);
    expect(rowsOn(days, '2026-10-20').some((r) => r.overlaps)).toBe(false);
  });

  it('never flags a plan or a task, however many share the day', () => {
    const days = buildCalendarDays(
      [plan('2026-10-20'), plan('2026-10-20')],
      [task('2026-10-20'), task('2026-10-20')],
      [],
    );
    expect(rowsOn(days, '2026-10-20').some((r) => r.overlaps)).toBe(false);
  });

  it('never flags a cancelled appointment, and it does not make the other one flagged', () => {
    const days = buildCalendarDays([], [], [
      appt({ id: 'a1', start: '10:00', end: '11:30' }),
      appt({ id: 'a2', start: '10:30', end: '11:00', status: 'cancelled' }),
    ]);
    expect(rowsOn(days, '2026-10-20').some((r) => r.overlaps)).toBe(false);
  });

  it('does not reach across days', () => {
    const days = buildCalendarDays([], [], [
      appt({ id: 'a1', start: '10:00', end: '11:30' }),
      appt({ id: 'a2', apptDate: D('2026-10-21T00:00:00Z'), start: '10:30', end: '11:00' }),
    ]);
    expect(rowsOn(days, '2026-10-20').some((r) => r.overlaps)).toBe(false);
    expect(rowsOn(days, '2026-10-21').some((r) => r.overlaps)).toBe(false);
  });

  it('flags every member of a three-way clash', () => {
    const days = markOverlaps({
      '2026-10-20': [
        { agencyName: 'A', status: 'confirmed', employeeName: 'Anna Chen', kind: 'appointment', actionType: null, startTime: '09:00', endTime: '12:00' },
        { agencyName: 'B', status: 'confirmed', employeeName: 'Anna Chen', kind: 'appointment', actionType: null, startTime: '10:00', endTime: '10:30' },
        { agencyName: 'C', status: 'confirmed', employeeName: 'Anna Chen', kind: 'appointment', actionType: null, startTime: '11:00', endTime: '13:00' },
      ],
    });
    expect(days['2026-10-20'].map((r) => r.overlaps)).toEqual([true, true, true]);
  });

  it('does not flag an appointment with nobody on it', () => {
    const days = buildCalendarDays([], [], [
      appt({ id: 'a1', start: '10:00', end: '11:30', sale: null, closer: null }),
      appt({ id: 'a2', start: '10:30', end: '11:00', sale: null, closer: null }),
    ]);
    expect(rowsOn(days, '2026-10-20').some((r) => r.overlaps)).toBe(false);
  });
});

describe('FR11 · both calendar endpoints, and the page', () => {
  const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'scheduling', 'scheduling.service.ts'), 'utf8');
  const PAGE = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'CalendarPage.tsx'), 'utf8');

  it('both endpoints pass appointments to the one builder', () => {
    // There is one merge on purpose, so a field added for the month view cannot be missing from
    // the range view. Both call sites must hand it the appointments.
    expect(SRC.match(/buildCalendarDays\(plans, tasks, appts\)/g) ?? []).toHaveLength(2);
    expect(SRC.match(/this\.appointmentsForCalendar\(gte, lt, employeeId\)/g) ?? []).toHaveLength(2);
  });

  it('resolves the employee to a user before matching appointments', () => {
    const i = SRC.indexOf('appointmentsForCalendar');
    const body = SRC.slice(i, i + 1600);
    expect(body).toContain('employee');
    expect(body).toContain('userId');
    // an employee with no account holds no appointment, and must not fall through to everybody's
    expect(body).toContain('if (!userId) return [];');
  });

  it('leaves soft-deleted appointments off the calendar', () => {
    const i = SRC.indexOf('appointmentsForCalendar');
    expect(SRC.slice(i, i + 1600)).toContain('deletedAt: null');
  });

  it('the page knows appointment as its own type, not as an activity', () => {
    expect(PAGE).toContain("k === 'appointment' ? 'Appointment'");
    expect(PAGE).not.toMatch(/const label = v\.kind === 'task' \? 'Task' : 'Activity'/);
  });

  it('the page shows the time and the two markers', () => {
    expect(PAGE).toContain('v.startTime');
    expect(PAGE).toContain('v.overlaps');
    expect(PAGE).toContain('v.rescheduled');
  });
});
