/**
 * One calendar, three kinds of thing on it (FR11) — pure rules.
 *
 * ── What was already connected, and what was not ─────────────────────────────
 *
 * FR11 ("one connected schedule and calendar") was already true for two of the three records
 * people plan work with: `buildCalendarDays` merged VisitPlans and Tasks, so a plan made from
 * one entry point showed up in every permitted view. APPOINTMENTS were missing. Both calendar
 * endpoints queried visit plans, tasks and holidays and nothing else, so a gallery appointment -
 * booked, alarmed, checked in, written up - did not appear on the calendar at all. Somebody
 * reading the month saw a free afternoon they did not have.
 *
 * ── Why appointments need their own join ─────────────────────────────────────
 *
 * The calendar's seller filter is an EMPLOYEE id. An appointment points at USERS: `saleId`,
 * `closerId`, `coSaleIds` and `participantIds` all hold user ids. So filtering appointments by the
 * employee id would quietly match nothing, which looks exactly like "this seller has no
 * appointments". The service resolves the employee's `userId` first and passes it here; these
 * rules then decide membership from the user id alone.
 *
 * ── What "overlap" may claim ─────────────────────────────────────────────────
 *
 * Only an appointment carries a start and an end. A visit plan and a task carry a DAY. Two things
 * on the same day are not an overlap, and saying so would cry wolf on every busy day until people
 * stopped reading the warning. So an overlap is only ever claimed between two appointments, for
 * the same person, whose times actually intersect - and a cancelled appointment holds no time at
 * all, so it never overlaps anything.
 *
 * No Prisma and no I/O here.
 */

export type CalendarKind = 'plan' | 'task' | 'appointment';

export interface CalendarDayRow {
  agencyName: string;
  status: string;
  employeeName: string;
  kind: CalendarKind;
  actionType: string | null;
  /** HH:mm, appointments only - a plan and a task are day-level. */
  startTime?: string | null;
  endTime?: string | null;
  /** Appointments only: this one was moved from an earlier date, and how many times. */
  rescheduled?: boolean;
  postponeCount?: number;
  /** Set by `markOverlaps`: this appointment's time intersects another of the same person's. */
  overlaps?: boolean;
  /** Appointment id, so a row can be opened from the calendar. */
  id?: string;
}

export type PlanRow = {
  planDate: Date; status: string; actionType?: string | null;
  agency: { name: string }; employee: { name: string };
};

export type TaskRow = {
  dueDate: Date | null; status: string; title?: string | null;
  agency?: { name: string } | null; assignedTo: { name: string };
};

export type AppointmentRow = {
  id: string;
  apptDate: Date;
  startTime: Date | null;
  endTime: Date | null;
  status: string;
  apptType?: string | null;
  postponeCount?: number | null;
  originalDate?: Date | null;
  customerName?: string | null;
  agency?: { name: string } | null;
  sale?: { name: string } | null;
  closer?: { name: string } | null;
};

/** A status that means the appointment is not happening, so it holds no time on the day. */
export const DEAD_APPOINTMENT_STATUSES = ['cancelled', 'canceled', 'deleted', 'no_show'];

export function isDeadAppointment(status: string): boolean {
  return DEAD_APPOINTMENT_STATUSES.includes((status ?? '').toLowerCase());
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

/** HH:mm in UTC, which is how every other time on these endpoints is already rendered. */
function hhmm(d: Date | null | undefined): string | null {
  if (!d) return null;
  return d.toISOString().slice(11, 16);
}

/**
 * Who an appointment belongs to on a person's calendar.
 *
 * FR11: "multi-participant activities show each participant's calendar". The seller, the closer,
 * any co-seller and any listed participant all have it on theirs - it is one appointment seen from
 * several calendars, never a copy per person.
 */
export function appointmentIsFor(
  appt: { saleId?: string | null; closerId?: string | null; coSaleIds?: string[] | null; participantIds?: string[] | null },
  userId: string,
): boolean {
  if (!userId) return false;
  if (appt.saleId === userId || appt.closerId === userId) return true;
  return (appt.coSaleIds ?? []).includes(userId) || (appt.participantIds ?? []).includes(userId);
}

/** The label a row shows when it is not about an agency: the customer, else the type, else "Appointment". */
function appointmentLabel(a: AppointmentRow): string {
  return a.agency?.name || a.customerName || a.apptType || 'Appointment';
}

export function buildCalendarDays(
  plans: PlanRow[],
  tasks: TaskRow[],
  appointments: AppointmentRow[] = [],
): Record<string, CalendarDayRow[]> {
  const days: Record<string, CalendarDayRow[]> = {};
  for (const p of plans) {
    (days[dayKey(p.planDate)] ??= []).push({
      agencyName: p.agency.name, status: p.status, employeeName: p.employee.name,
      kind: 'plan', actionType: p.actionType ?? null,
    });
  }
  for (const t of tasks) {
    if (!t.dueDate) continue;
    (days[dayKey(t.dueDate)] ??= []).push({
      agencyName: t.agency?.name ?? t.title ?? 'Task', status: t.status, employeeName: t.assignedTo.name,
      kind: 'task', actionType: null,
    });
  }
  for (const a of appointments) {
    const dead = isDeadAppointment(a.status);
    (days[dayKey(a.apptDate)] ??= []).push({
      id: a.id,
      agencyName: appointmentLabel(a),
      status: a.status,
      // The seller owns it; the closer is shown when there is no seller, which happens on a
      // walk-in a closer took. Neither is invented when both are missing.
      employeeName: a.sale?.name ?? a.closer?.name ?? '',
      kind: 'appointment',
      actionType: a.apptType ?? null,
      startTime: dead ? null : hhmm(a.startTime),
      endTime: dead ? null : hhmm(a.endTime),
      rescheduled: (a.postponeCount ?? 0) > 0 || !!a.originalDate,
      postponeCount: a.postponeCount ?? 0,
    });
  }
  return markOverlaps(days);
}

/**
 * Flag appointments whose times intersect for the same person, on the day they share.
 *
 * Half-open intervals: a 10:00-11:00 and an 11:00-12:00 do not overlap, because back-to-back
 * meetings are the normal shape of a day, not a clash. A row with no time (a plan, a task, or a
 * cancelled appointment) is never flagged and never makes another row flagged.
 */
export function markOverlaps(days: Record<string, CalendarDayRow[]>): Record<string, CalendarDayRow[]> {
  for (const rows of Object.values(days)) {
    const timed = rows.filter((r) => r.kind === 'appointment' && r.startTime && r.endTime);
    for (let i = 0; i < timed.length; i++) {
      for (let j = i + 1; j < timed.length; j++) {
        const a = timed[i];
        const b = timed[j];
        if (!a.employeeName || a.employeeName !== b.employeeName) continue;
        if (a.startTime! < b.endTime! && b.startTime! < a.endTime!) {
          a.overlaps = true;
          b.overlaps = true;
        }
      }
    }
  }
  return days;
}

/** How many rows of each kind a day holds - for the day summary on the calendar. */
export function countByKind(rows: CalendarDayRow[]): Record<CalendarKind, number> {
  const out: Record<CalendarKind, number> = { plan: 0, task: 0, appointment: 0 };
  for (const r of rows) out[r.kind] += 1;
  return out;
}
