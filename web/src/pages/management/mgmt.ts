// ── Shared constants for the Management module (elder-friendly UI) ──
// ทุกสถานะต้องมี "สี + ข้อความ" เสมอ ห้ามใช้สีอย่างเดียว

export const BIG = {
  body: 18,          // ตัวอักษรเนื้อหาขั้นต่ำ
  title: 30,         // หัวข้อหลัก
  sub: 22,           // หัวข้อรอง
  btnHeight: 52,     // ปุ่มสูงอย่างน้อย 48px
};

export interface StatusMeta { label: string; color: string; bg: string }

export const STATUS: Record<string, StatusMeta> = {
  pending:     { label: 'Not started',          color: '#374151', bg: '#E5E7EB' },
  in_progress: { label: 'In progress',          color: '#FFFFFF', bg: '#2563EB' },
  waiting:     { label: 'Waiting for info',     color: '#FFFFFF', bg: '#EA580C' },
  submitted:   { label: 'Waiting for approval', color: '#FFFFFF', bg: '#7C3AED' },
  done:        { label: 'Completed',            color: '#FFFFFF', bg: '#16A34A' },
  overdue:     { label: 'Overdue',              color: '#FFFFFF', bg: '#DC2626' },
  cancelled:   { label: 'Cancelled',            color: '#374151', bg: '#E5E7EB' },
};

/** สถานะที่แสดงจริง — งานที่เลยกำหนดให้ขึ้น "Overdue" แทน */
export function shownStatus(t: { status: string; overdueDays?: number }): StatusMeta {
  if ((t.overdueDays ?? 0) > 0 && t.status !== 'done' && t.status !== 'cancelled') return STATUS.overdue;
  return STATUS[t.status] ?? STATUS.pending;
}

/** A task as the lists, the calendar and the pipeline get it (api/src/management/task-extras.service.ts). */
export interface TaskRow {
  id: string; title: string; status: string; priority?: string;
  assignee?: string | null; assigneeCount?: number; assigneePosition?: string | null;
  assignedBy?: string | null; assignedByPosition?: string | null; assignedById?: string | null; assignedByPhoto?: string | null;
  dueDate?: string | null; overdueDays: number; doneAt?: string | null; createdAt?: string | null;
  /** The day it was first due; the due date of a late task is moved every night. */
  firstDue?: string | null;
  /** How it was done - message | call | meet - asked in its report (#29); null on an older one. */
  channel?: string | null;
  /** Its department (People → Master), when it was given one or its lead person had one (#30). */
  departmentId?: string | null;
  unitNo?: string | null; projectName?: string | null; customerName?: string | null; agencyName?: string | null;
  /** Part of a request about an agency sent to staff. */
  teamRequest?: boolean;
  visibility?: string;
  description?: string | null;
  /** Everybody responsible, the lead first. */
  people?: { id: string; name: string; photoUrl: string | null }[];
  /** The newest comment or report on it. */
  lastWritten?: Written | null;
  /** The newest that one of the people ON it wrote, when that is not `lastWritten` itself. */
  theirLast?: Written | null;
  /** What kind of work it is: Customer, Task, Call, Visit, Old customer, Sold or Others (task-category.rules.ts). */
  category?: { key: string; label: string };
  /** What it is about: Agency, Customer follow-up, Sales follow-up, Internal or Others (task-topic.rules.ts). */
  topic?: { key: string; label: string };
  /** The quick buttons the server takes from this person on this task (task-quick.rules.ts). */
  quick?: QuickMove[];
  /** False when this person may read the task in a list but not write on it. */
  canComment?: boolean;
  /** Whether this person may add files to it: the attachments' own rule (task-quick.rules.ts `mayAttach`). */
  canAttach?: boolean;
}

export interface Written { kind: 'comment' | 'report'; text: string; at: string | null; byName: string | null; byPhoto: string | null }
export type QuickMove = 'start' | 'done' | 'report' | 'approve';

/** The red of a delay as a fill with white on it, or on a white tile. */
export const LATE = '#B91C1C';
/** The same as text on the page: the theme's own red, lighter in dark mode. */
export const LATE_TEXT = 'error.main';
const closed = (status: string) => status === 'done' || status === 'cancelled';
export const isLate = (t: { status: string; overdueDays?: number }) => (t.overdueDays ?? 0) > 0 && !closed(t.status);
export const delayText = (days: number) => `Delayed ${days} day${days === 1 ? '' : 's'}`;

/** The status itself, for a row with its own mark for a delay: "In progress" and "Delayed 3 days" are two facts. */
export const statusOf = (status: string): StatusMeta => (status === 'overdue' ? STATUS.pending : STATUS[status] ?? STATUS.pending);

/** Every text a task's card shows, for a list searched in the browser. */
export const taskTexts = (t: TaskRow) => [
  t.title, t.teamRequest ? 'Agency request' : '', t.agencyName, t.customerName, t.projectName, t.unitNo,
  t.assignee, ...(t.people ?? []).map((p) => p.name), t.assigneePosition, t.assignedBy, t.assignedByPosition,
  t.description, t.lastWritten?.text, t.lastWritten?.byName, statusOf(t.status).label, isLate(t) ? `${delayText(t.overdueDays)} overdue` : '',
  t.priority && t.priority !== 'medium' ? PRIORITY[t.priority]?.label : '', t.visibility === 'private' ? 'Private' : '',
];

/** When it is due, or was. A late task is told by the day it was first due: the nightly job puts its due date on today. */
export function dueLine(t: { status: string; dueDate?: string | null; firstDue?: string | null; overdueDays?: number }): string {
  if (!t.dueDate) return 'No due date';
  return isLate(t) || closed(t.status) ? `Was due ${dayText(t.firstDue ?? t.dueDate)}` : dueText(t.dueDate);
}

export const PRIORITY: Record<string, { label: string; color: string }> = {
  medium: { label: 'Normal',    color: '#2563EB' },
  high:   { label: 'Important', color: '#EA580C' },
  urgent: { label: 'Urgent',    color: '#DC2626' },
};

export const WORKLOAD: Record<string, { label: string; color: string }> = {
  available:  { label: 'Free to take work', color: '#16A34A' },
  normal:     { label: 'Normal workload',   color: '#2563EB' },
  busy:       { label: 'Quite busy',        color: '#EA580C' },
  overloaded: { label: 'Too much work',     color: '#DC2626' },
  on_leave:   { label: 'On leave',          color: '#6B7280' },
};

/** วันครบกำหนดแบบอ่านง่าย — ไม่ใช้ตัวย่อ */
export function dueText(dueDate?: string | null, overdueDays = 0): string {
  if (!dueDate) return 'No due date';
  if (overdueDays > 0) return `Overdue by ${overdueDays} day${overdueDays > 1 ? 's' : ''}`;
  const d = new Date(dueDate);
  const today = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }));
  const diff = Math.round((d.getTime() - today.getTime()) / 86400000);
  if (diff === 0) return 'Due today';
  if (diff === 1) return 'Due tomorrow';
  if (diff > 1 && diff <= 7) return `Due in ${diff} days`;
  return `Due ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`;
}

/**
 * `everyone`: the page is open to every signed-in staff member, so the button shows for them too.
 * The rest are management pages - a salesperson has no route to them (App.tsx), so MgmtNav does
 * not offer them a button that lands on "not found".
 */
export const MENU: { to: string; label: string; everyone?: boolean }[] = [
  // Owner, 2026-12-08: the first box on the row. Everybody has one: the page shows their own tasks.
  { to: '/management/my-tasks', label: 'My task plan', everyone: true },
  { to: '/management', label: 'Home' },
  { to: '/management/tasks', label: 'All tasks' },
  { to: '/management/team', label: 'Team' },
  // Owner, 2026-11-30: company documents by category, and morning / weekly meeting minutes.
  { to: '/management/documents', label: 'Documents', everyone: true },
  { to: '/management/meetings', label: 'Meetings', everyone: true },
  { to: '/reports', label: 'Reports' },
  { to: '/settings', label: 'Settings' },
];

/**
 * Who may add, edit and delete Documents and Meetings - the web mirror of
 * api/src/common/mgmt-records-access.ts, used ONLY to hide buttons that would be refused. The
 * server decides; this must not grant anything it does not.
 */
export const MGMT_RECORD_ROLES = ['manager', 'admin', 'super_admin'] as const;
export const MGMT_RECORD_POSITIONS = ['agency_support_manager', 'businessman'] as const;
export function canManageRecords(user: {
  role?: string | null; activeRole?: string | null; employee?: { position?: string | null } | null;
} | null | undefined): boolean {
  if (!user) return false;
  const roles = MGMT_RECORD_ROLES as readonly string[];
  if (roles.includes(user.role ?? '') || roles.includes(user.activeRole ?? '')) return true;
  return (MGMT_RECORD_POSITIONS as readonly string[]).includes(user.employee?.position ?? '');
}

export const DOCUMENT_CATEGORIES: { key: string; label: string; color: string }[] = [
  { key: 'training',        label: 'Training',        color: '#2563EB' },
  { key: 'sop',             label: 'SOP',             color: '#7C3AED' },
  { key: 'target',          label: 'Target',          color: '#EA580C' },
  { key: 'meeting_minutes', label: 'Meeting minutes', color: '#16A34A' },
  { key: 'job_description', label: 'Job description', color: '#0891B2' },
  { key: 'promotion',       label: 'Promotion',       color: '#DB2777' },
  { key: 'others',          label: 'Others',          color: '#6B7280' },
];
export const categoryLabel = (key: string) => DOCUMENT_CATEGORIES.find((c) => c.key === key)?.label ?? key;

export const MEETING_TYPES: { key: string; label: string; color: string }[] = [
  { key: 'morning', label: 'Morning', color: '#EA580C' },
  { key: 'weekly',  label: 'Weekly',  color: '#2563EB' },
  { key: 'other',   label: 'Other',   color: '#6B7280' },
];
export const meetingTypeMeta = (key: string) => MEETING_TYPES.find((t) => t.key === key) ?? MEETING_TYPES[2];

/** "2026-11-30" as "30 November 2026" - the date as written, never shifted by a time zone. */
export function dayText(day?: string | null): string {
  if (!day) return 'No date';
  const [y, m, d] = day.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return day;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Today in Bangkok as "YYYY-MM-DD", the default date for a new meeting. */
export const bangkokToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

/**
 * One person's tasks on the All tasks list. By employee id - the lead OR one of the people on a task,
 * as the card counts them; a search by name found only the tasks they lead.
 */
export function tasksOf(m: { employeeId: string; name: string }, filter: string) {
  return `/management/tasks?${new URLSearchParams({ filter, employee: m.employeeId, who: m.name })}`;
}
