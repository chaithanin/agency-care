import { BadRequestException } from '@nestjs/common';

/**
 * The Monday meeting and the week around it (owner, 2026-12-05):
 *
 *   "every person can add his own agenda ... and see from which topic details he add the topic on
 *    ... each department can add their own agenda to the meeting"
 *   "every monday we have monday meeting so all managers need to send the agenda ... reminder on
 *    friday and saturday ... people should see it on their task and schedule calendar"
 *   "for seller need to set up reminder for them to make their agency plan week plan for their next
 *    week"
 *   "in monday meeting we need to see the weekly agency plan ... the report of last week sales and
 *    agency and data performance"
 *
 * Pure rules, so the service, the reminder jobs and the tests agree on them. Days are Bangkok
 * calendar days as "YYYY-MM-DD"; a week runs Monday to Sunday, because the meeting that reads it is
 * on Monday.
 */

/** The departments a topic can be for: who brings it, and how the agenda is grouped. */
export const AGENDA_TOPICS = [
  { key: 'sales', label: 'Sales' },
  { key: 'agency', label: 'Agency' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'management', label: 'Management' },
  { key: 'admin', label: 'Admin & HR' },
  { key: 'finance', label: 'Finance' },
  { key: 'other', label: 'Other' },
] as const;
export type AgendaTopic = (typeof AGENDA_TOPICS)[number]['key'];
export const isAgendaTopic = (v: unknown): v is AgendaTopic =>
  typeof v === 'string' && AGENDA_TOPICS.some((t) => t.key === v);

export const AGENDA_TEXT_MAX = 2000;
export const MAX_AGENDA_ITEMS = 200;

export interface AgendaInput { text?: unknown; topic?: unknown; agencyId?: unknown }

/** What to store for an agenda item, or why not. `partial` for an edit. */
export function parseAgendaInput(dto: AgendaInput, partial = false) {
  const out: { text?: string; topic?: AgendaTopic; agencyId?: string | null } = {};
  if (!partial || dto.text !== undefined) {
    if (typeof dto.text !== 'string' || !dto.text.trim()) throw new BadRequestException('Please write the topic');
    const t = dto.text.trim();
    if (t.length > AGENDA_TEXT_MAX) throw new BadRequestException(`A topic must be under ${AGENDA_TEXT_MAX} characters`);
    out.text = t;
  }
  if (!partial || dto.topic !== undefined) {
    if (dto.topic === undefined && !partial) out.topic = 'other';
    else if (isAgendaTopic(dto.topic)) out.topic = dto.topic;
    else throw new BadRequestException('Please choose which department it is for');
  }
  if (dto.agencyId !== undefined) {
    if (dto.agencyId === null || dto.agencyId === '') out.agencyId = null;
    else if (typeof dto.agencyId === 'string') out.agencyId = dto.agencyId.trim();
    else throw new BadRequestException('Please choose the agency again');
  }
  return out;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const asDate = (key: string) => new Date(`${key}T00:00:00.000Z`);
const keyOf = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(key: string, n: number): string {
  if (!DAY.test(key)) throw new Error(`Not a day: ${key}`);
  const d = asDate(key);
  d.setUTCDate(d.getUTCDate() + n);
  return keyOf(d);
}

/** The Monday of the week `key` is in (a Sunday belongs to the week that started six days before). */
export function mondayOf(key: string): string {
  const dow = asDate(key).getUTCDay(); // 0 Sunday ... 6 Saturday
  return addDays(key, dow === 0 ? -6 : 1 - dow);
}

/** The next Monday strictly after `key` - the meeting a Friday or Saturday reminder is for. */
export function nextMonday(key: string): string {
  return addDays(mondayOf(key), 7);
}

/** Monday to Sunday of the week `key` is in, inclusive. */
export function weekOf(key: string): { from: string; to: string } {
  const from = mondayOf(key);
  return { from, to: addDays(from, 6) };
}

/** "Mon 7 Dec" - how a reminder names the day. */
export function shortDay(key: string): string {
  return asDate(key).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** The Bangkok instant a calendar day starts at, for timestamp columns. */
export const bangkokStart = (key: string) => new Date(`${key}T00:00:00.000+07:00`);

/** People on a meeting now who were not before: the ones to tell and give a task. */
export function newlyTagged(before: string[], after: string[]): string[] {
  const had = new Set(before);
  return [...new Set(after)].filter((id) => !had.has(id));
}

/**
 * The reminder tasks are made at most once per person: `sourceType` + `sourceId` is unique on a task,
 * so a second run of the same Friday job (another instance, a retry) cannot make a second one.
 */
export const reminderSource = {
  agenda: (meetingId: string, employeeId: string) => ({ sourceType: 'meeting_agenda', sourceId: `${meetingId}:${employeeId}` }),
  attend: (meetingId: string, employeeId: string) => ({ sourceType: 'meeting_attend', sourceId: `${meetingId}:${employeeId}` }),
  weekPlan: (monday: string, employeeId: string) => ({ sourceType: 'week_plan', sourceId: `${monday}:${employeeId}` }),
};

export const agendaTaskTitle = (monday: string) => `Send your agenda for the Monday meeting (${shortDay(monday)})`;
export const weekPlanTaskTitle = (monday: string) => `Plan your agencies for next week (from ${shortDay(monday)})`;
export const WEEK_PLAN_HOW =
  'Which agencies you will visit, call or send marketing materials to, and which customers you will '
  + 'follow up, meet or send information to - with the focus for each. Add them on Activity Plan.';
