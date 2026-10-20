/**
 * Gallery Appointments — who is told what, and when. Plain functions so the timing and the wording
 * can be tested without a clock, a database or LINE.
 *
 * Every message goes through the notification outbox (Baseline module 8): it is claimed on
 * (event, person, refId) before anything is sent, so the same notice can never reach the same person
 * twice — not from two overlapping runs, not after a restart. The refId is what decides "the same":
 *   · the alarm's refId carries the start time, so a postponed appointment gets a fresh alarm;
 *   · a postpone's refId carries its count, so each postpone is announced once.
 */
import { MEETING_MODE_LABELS, MeetingMode, PURPOSE_LABELS, assignees } from './gallery.rules';

/** How long before the start the alarm goes off. */
export const ALARM_LEAD_MIN = 15;

/** What the messages need to know about an appointment — the shape GalleryAppointmentService.views() returns. */
export interface NoticeAppt {
  id: string;
  startTime: Date;
  meetingMode: string | null;
  source: string | null;
  directChannel: string | null;
  agency: { name: string } | null;
  customerName: string | null;
  bringsCustomer: string | null;
  purposes: string[];
  projects: { name: string }[];
  sale: { name: string } | null;
}

export interface Message { refId: string; title: string; body: string; link: string }

/**
 * Is the alarm due? Any appointment that starts within the next 15 minutes and has not started yet.
 * That one rule also covers an appointment booked (or postponed to) less than 15 minutes ahead —
 * it alarms at once — and a run missed during a restart, as long as the customer is still to come.
 */
export function alarmDue(start: Date, now: Date): boolean {
  const ms = start.getTime() - now.getTime();
  return ms > 0 && ms <= ALARM_LEAD_MIN * 60_000;
}

/** The person who booked it plus everyone who works it, each once. */
export function alarmRecipients(a: { createdById: string; saleId?: string | null; closerId?: string | null; coSaleIds?: string[] | null }): string[] {
  return [...new Set([a.createdById, ...assignees(a)].filter(Boolean))];
}

/** Everyone to tell about a change, except the person who made it. */
export function changeRecipients(
  a: { createdById: string; saleId?: string | null; closerId?: string | null; coSaleIds?: string[] | null },
  actorId: string,
): string[] {
  return alarmRecipients(a).filter((u) => u !== actorId);
}

/** People who are on the appointment now but were not before — they get "booked for me". */
export function newlyAssigned(before: string[], after: string[], actorId: string): string[] {
  const had = new Set(before);
  return after.filter((u) => !had.has(u) && u !== actorId);
}

// Formatted by hand rather than with toLocale*: the month abbreviation differs between Node/ICU
// versions ("Sep" vs "Sept"), and a LINE message should read the same on every server.
// Bangkok is UTC+7 all year (no daylight saving).
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const bkk = (d: Date) => new Date(d.getTime() + 7 * 3600_000);
const pad = (n: number) => String(n).padStart(2, '0');
const time = (d: Date) => { const b = bkk(d); return `${pad(b.getUTCHours())}:${pad(b.getUTCMinutes())}`; };
const day = (d: Date) => { const b = bkk(d); return `${WEEKDAYS[b.getUTCDay()]} ${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}`; };
const when = (d: Date) => `${day(d)} ${time(d)}`;

/** "ABC Property, bringing Mr. Lee" · "Ms. Kim (Direct · Online)". */
export function whoLine(a: NoticeAppt): string {
  if (a.source === 'agency') {
    const agency = a.agency?.name ?? 'Agency';
    if (a.bringsCustomer === 'yes') return `${agency}, bringing ${a.customerName ?? 'a customer'}`;
    return `${agency} (no customer)`;
  }
  const how = a.directChannel === 'call' ? 'Call' : 'Online';
  return `${a.customerName ?? 'Customer'} (Direct · ${how})`;
}

function meetingLine(a: NoticeAppt): string {
  const mode = MEETING_MODE_LABELS[a.meetingMode as MeetingMode] ?? 'Appointment';
  return a.projects.length ? `${mode}: ${a.projects.map((p) => p.name).join(', ')}` : mode;
}

function purposeLine(a: NoticeAppt): string | null {
  if (!a.purposes.length) return null;
  return `Purpose: ${a.purposes.map((k) => PURPOSE_LABELS[k] ?? k).join(', ')}`;
}

export const appointmentLink = (id: string) => `/appointments?appointment=${id}`;

export function alarmMessage(a: NoticeAppt, now: Date): Message {
  const mins = Math.max(1, Math.round((a.startTime.getTime() - now.getTime()) / 60_000));
  return {
    refId: `${a.id}@${a.startTime.toISOString()}`,
    title: `⏰ Appointment in ${mins} min — ${time(a.startTime)}`,
    body: [
      whoLine(a),
      meetingLine(a),
      purposeLine(a),
      a.sale ? `Salesperson: ${a.sale.name}` : null,
    ].filter(Boolean).join('\n'),
    link: appointmentLink(a.id),
  };
}

export function assignedMessage(a: NoticeAppt): Message {
  return {
    refId: a.id,
    title: `📅 Appointment booked for you — ${when(a.startTime)}`,
    body: [whoLine(a), meetingLine(a), purposeLine(a)].filter(Boolean).join('\n'),
    link: appointmentLink(a.id),
  };
}

export function postponedMessage(a: NoticeAppt, from: Date, reason: string, postponeCount: number): Message {
  return {
    refId: `${a.id}:postponed:${postponeCount}`,
    title: `↪️ Appointment postponed — now ${when(a.startTime)}`,
    body: [whoLine(a), `Was ${when(from)}`, `Reason: ${reason}`].join('\n'),
    link: appointmentLink(a.id),
  };
}

const ARRIVED_TITLE: Record<string, string> = {
  marina_office: '🟢 Customer arrived at Marina Office',
  online_meeting: '🟢 Online meeting started',
  project_visit: '🟢 Project visit started',
};

/** Told to everyone who works the appointment — the report is now waiting on their My Day. */
export function arrivedMessage(a: NoticeAppt, visitNo: string): Message {
  return {
    refId: `${a.id}:arrived:${visitNo}`,
    title: ARRIVED_TITLE[a.meetingMode ?? ''] ?? '🟢 Customer arrived',
    body: [whoLine(a), meetingLine(a), 'Please complete the visit report on My Day.'].join('\n'),
    link: '/my-day',
  };
}

export function cancelledMessage(a: NoticeAppt, reason: string): Message {
  return {
    refId: `${a.id}:cancelled`,
    title: `✖️ Appointment cancelled — was ${when(a.startTime)}`,
    body: [whoLine(a), `Reason: ${reason}`].join('\n'),
    link: appointmentLink(a.id),
  };
}
