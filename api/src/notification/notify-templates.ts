/**
 * What a notification says (pure — no DB, no I/O), so every place that raises the same event
 * words it the same way and the wording is unit-tested.
 *
 * Owner's brief (2026-09-18):
 *  - a new lead must show WHO it is assigned to and WHEN it was created, and open the lead page
 *  - a task must show the description, who assigned it, who it is for, when it was assigned and
 *    when it is due
 */

const DATE_OPTS: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' };
const TIME_OPTS: Intl.DateTimeFormatOptions = { ...DATE_OPTS, hour: '2-digit', minute: '2-digit', hour12: false };

export function fmtDate(d?: Date | string | null): string {
  if (!d) return '—';
  const x = new Date(d);
  return isNaN(x.getTime()) ? '—' : x.toLocaleDateString('en-GB', DATE_OPTS);
}

export function fmtDateTime(d?: Date | string | null): string {
  if (!d) return '—';
  const x = new Date(d);
  return isNaN(x.getTime()) ? '—' : x.toLocaleString('en-GB', TIME_OPTS);
}

/** "Nok", "Nok and Ann", "Nok, Ann and 2 more" — never an empty string. */
export function nameList(names: (string | null | undefined)[], max = 2): string {
  const clean = [...new Set(names.map((n) => (n ?? '').trim()).filter(Boolean))];
  if (!clean.length) return 'nobody yet';
  if (clean.length <= max) return clean.length === 1 ? clean[0] : `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]}`;
  return `${clean.slice(0, max).join(', ')} and ${clean.length - max} more`;
}

export interface LeadNotice {
  leadName: string;
  salesNames: (string | null | undefined)[];
  closerNames: (string | null | undefined)[];
  createdAt: Date | string | null;
  /** Who registered the lead, when known. */
  createdByName?: string | null;
}

/** Body for "new lead" — for managers (created) and for the people it was assigned to. */
export function leadNoticeBody(n: LeadNotice): string {
  const lines = [
    n.leadName,
    `Sales: ${nameList(n.salesNames)}`,
    `Closer: ${nameList(n.closerNames)}`,
    `Created: ${fmtDateTime(n.createdAt)}${n.createdByName ? ` by ${n.createdByName}` : ''}`,
  ];
  return lines.join('\n');
}

export const leadCreatedTitle = '🆕 New lead created';
export const leadAssignedTitle = '🆕 New lead assigned to you';

/** The lead page this notification opens (matches the /customers/:id route). */
export function leadLink(leadId: string): string {
  return `/customers/${leadId}`;
}

export interface TaskNotice {
  title: string;
  description?: string | null;
  assignerName?: string | null;
  assigneeNames: (string | null | undefined)[];
  assignedAt: Date | string | null;
  dueDate?: Date | string | null;
  priority?: string | null;
}

/**
 * Body for "task assigned". The description is trimmed to keep the notification readable;
 * the full text is on the task page the notification opens.
 */
export function taskAssignedBody(n: TaskNotice, maxDescription = 160): string {
  const desc = (n.description ?? '').trim().replace(/\s+/g, ' ');
  const lines = [n.title.trim()];
  if (desc) lines.push(desc.length > maxDescription ? `${desc.slice(0, maxDescription - 1)}…` : desc);
  lines.push(`Assigned by: ${nameList([n.assignerName])}`);
  lines.push(`Assigned to: ${nameList(n.assigneeNames)}`);
  lines.push(`Assigned: ${fmtDate(n.assignedAt)} · Due: ${fmtDate(n.dueDate)}`);
  return lines.join('\n');
}

export const taskAssignedTitle = '📋 Task assigned to you';

export function taskLink(taskId: string): string {
  return `/management/tasks/${taskId}`;
}
