/**
 * The start form of a workflow, and the body POST /workflows/instances takes from it — no React, so
 * the API's jest specs can run it. The fields themselves are components/workflow/WorkflowStartFields.
 *
 * Every id here is of a stated kind: staff are EMPLOYEE ids (Task.assignedToId is an employee id),
 * a customer is a CustomerLead id, an agency an Agency id.
 */
import { shiftYmd } from './today';

export interface StaffOption { id: string; name: string; code?: string; isActive?: boolean }
export interface StartPick { id: string; name: string; code?: string }

export type SubjectType = '' | 'customer' | 'employee' | 'agency';
export interface StartForm {
  name: string;
  subjectType: SubjectType;
  subject: StartPick | null;
  staff: StaffOption[];
  agency: StartPick | null;
}
export const EMPTY_START: StartForm = { name: '', subjectType: '', subject: null, staff: [], agency: null };

/** What a workflow can be FOR (server: SUBJECT_TYPES in workflow.service.ts). */
export const SUBJECT_KINDS = ['customer', 'employee', 'agency'] as const;

/** The body POST /workflows/instances takes, from the form. */
export function startPayload(f: StartForm) {
  const agencyId = f.agency?.id ?? (f.subjectType === 'agency' ? f.subject?.id : undefined);
  return {
    name: f.name.trim() || undefined,
    entityType: f.subjectType && f.subject ? f.subjectType : 'general',
    entityId: f.subjectType && f.subject ? f.subject.id : undefined,
    assigneeIds: f.staff.map((s) => s.id),
    agencyId,
  };
}

/** Where the shared Create Workflow dialog was opened from — the props its callers pass. */
export interface DialogContext {
  entityType: string; entityId?: string; entityName?: string; agencyId?: string; agencyName?: string;
}

const isKind = (t: string) => (SUBJECT_KINDS as readonly string[]).includes(t);
const LINKED_AGENCY = 'Agency on this record';

/**
 * The start fields, filled in from where the dialog was opened (owner, 2026-11-18):
 *   agency page        the agency is what the workflow is for, and so the agency taking part
 *   customer page      the customer (a CustomerLead id) is what it is for; the customer's agency takes part
 *   staff (SellerCard) the staff member (an EMPLOYEE id) is what it is for
 *   appointment, deal  not one of the three kinds: nothing is chosen as "for", the record's agency
 *                      takes part, and the workflow stays linked to the record (see dialogPayload)
 * The staff to tag are never pre-filled: the person starting it chooses who follows it.
 */
export function initialStart(ctx: DialogContext): StartForm {
  const name = ctx.entityName ?? '';
  if (isKind(ctx.entityType) && ctx.entityId) {
    const subject = { id: ctx.entityId, name: ctx.entityName || ctx.entityId };
    if (ctx.entityType === 'agency') return { ...EMPTY_START, name, subjectType: 'agency', subject, agency: null };
    const agency = ctx.entityType === 'customer' && ctx.agencyId
      ? { id: ctx.agencyId, name: ctx.agencyName || LINKED_AGENCY } : null;
    return { ...EMPTY_START, name, subjectType: ctx.entityType as SubjectType, subject, agency };
  }
  return {
    ...EMPTY_START, name,
    agency: ctx.agencyId ? { id: ctx.agencyId, name: ctx.agencyName || LINKED_AGENCY } : null,
  };
}

/**
 * The body for POST /workflows/instances from the dialog — the Workflow page's own (startPayload).
 * One addition: a workflow opened from an appointment or a deal, with nothing chosen as what it is
 * for, stays linked to that record as before (entityType appointment/deal + its id), instead of
 * becoming "general".
 */
export function dialogPayload(form: StartForm, ctx: DialogContext) {
  const body = startPayload(form);
  if (!form.subjectType && !isKind(ctx.entityType) && ctx.entityType && ctx.entityId) {
    return { ...body, entityType: ctx.entityType, entityId: ctx.entityId };
  }
  return body;
}

// ── A main task with titled sub-tasks (owner, 2026-12-15) ─────────────────────────────────────────
// Every sub-task is created at once, on its own date for its own person (server rule and words:
// api/src/workflow/workflow-subtasks.rules.ts). These mirror that rule so the dialog can say what is
// missing before sending; the server decides.

export interface SubtaskRow { title: string; dueDate: string; dueTime: string; person: StaffOption | null; tag: string }
export const EMPTY_SUBTASK: SubtaskRow = { title: '', dueDate: '', dueTime: '', person: null, tag: '' };
export const SUBTASK_MAX = 30;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const realDay = (v: string) => DAY_RE.test(v) && new Date(`${v}T00:00:00.000Z`).toISOString().slice(0, 10) === v;

/**
 * A template's steps as sub-task rows: each on today plus the days counted up to it (a step's +days
 * is from the step before), with nobody chosen - the person starting it picks each one.
 */
export function subtaskRowsFromSteps(steps: { title: string; tag?: string; offsetDays?: number }[], today: string): SubtaskRow[] {
  let day = today;
  return steps.filter((s) => s.title?.trim()).map((s) => {
    day = shiftYmd(day, Math.max(0, Number(s.offsetDays) || 0));
    return { ...EMPTY_SUBTASK, title: s.title.trim(), tag: s.tag ?? '', dueDate: day };
  });
}

/** What is still missing or wrong in the sub-tasks, in the server's words, or null when they can be sent. */
export function subtaskProblem(rows: SubtaskRow[], today: string): string | null {
  if (!rows.length) return 'Add at least one sub-task';
  if (rows.length > SUBTASK_MAX) return `A main task can have up to ${SUBTASK_MAX} sub-tasks`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const n = `Sub-task ${i + 1}`;
    const title = r.title.trim();
    if (!title) return `${n} needs a title`;
    if (!r.dueDate) return `${n} ("${title}") needs a date`;
    if (!realDay(r.dueDate)) return `${n} ("${title}"): the date is not a real day`;
    if (r.dueDate < today) return `${n} ("${title}"): the date cannot be in the past`;
    if (r.dueTime && !TIME_RE.test(r.dueTime)) return `${n} ("${title}"): the time must be HH:mm`;
    if (!r.person) return `${n} ("${title}") needs a person`;
  }
  return null;
}

/** The body POST /workflows/instances takes for a main task: the start fields plus its sub-tasks. */
export function mainTaskPayload(f: StartForm, rows: SubtaskRow[]) {
  return {
    ...startPayload(f),
    subtasks: rows.map((r) => ({
      title: r.title.trim(),
      dueDate: r.dueDate,
      ...(r.dueTime ? { dueTime: r.dueTime } : {}),
      assigneeId: r.person?.id ?? '',
      ...(r.tag ? { tag: r.tag } : {}),
    })),
  };
}

/** Is this running workflow a main task - every step has its own date and person (server: isSubtaskPlan). */
export function isMainTask(steps: unknown): boolean {
  return Array.isArray(steps) && steps.length > 0
    && steps.every((s) => !!s && typeof (s as { assigneeId?: unknown }).assigneeId === 'string' && realDay(String((s as { dueDate?: unknown }).dueDate ?? '')));
}

/**
 * Acting as sales, a person gives sub-tasks only to themselves (owner, 2026-12-16): the rule of every
 * task, decided on the server (api/src/task/task-people.rules.ts assignsOthersAsSales, which reads the
 * active role - the server falls back to the permanent one when none is set, as this does).
 */
export function subtasksSelfOnly(user: { role?: string | null; activeRole?: string | null } | null | undefined): boolean {
  return (user?.activeRole || user?.role) === 'sales';
}

/** The rows as they are sent: a seller's are all their own, whoever the rows say. */
export function rowsToSend(rows: SubtaskRow[], selfOnly: boolean, me: StaffOption | null): SubtaskRow[] {
  return selfOnly ? rows.map((r) => ({ ...r, person: me })) : rows;
}
