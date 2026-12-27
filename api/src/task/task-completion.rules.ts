/**
 * The completion report (owner, 2026-12-24): "When a salesperson completes an activity, they must
 * submit a completion report explaining what happened and the result ... Do not automatically mark a
 * task as completed simply because a salesperson opened it or added a comment." The owner then chose
 * "Every manual Done": every screen that marks a task done asks for the report, and the server
 * refuses Done without one. Done done by the system is unchanged.
 *
 * Pure rules. `TaskService.update` (PATCH /tasks/:id, and POST /tasks/bulk-status, which runs each
 * task through it) is the only place a PERSON sets a task to done, so it is the only place that asks
 * these. The web's one dialog for it is web/src/components/task/CompleteTaskDialog.tsx.
 *
 * ── The report ──────────────────────────────────────────────────────────────
 *
 *   What happened   required, any text that is not only spaces (was 5 characters until 2026-12-27), at most 2000
 *   Result          required, the same
 *
 * Kept in `Task.report` under `completion`, beside whatever else the report holds (the Management
 * flow keeps its work report in the same column): { whatHappened, result, at, byUserId, byName }.
 * `reason` is still accepted on PATCH /tasks/:id as a note, but it is not the report.
 *
 * ── When a person sets Done, it goes ahead only if ───────────────────────────
 *
 *   - the request carries a valid report (`completion`), or
 *   - the task already has one (it was completed with a report, reopened, and is closed again), or
 *   - the task carries the Management flow's work report (Discussion Summary and Visit Result, handed
 *     in on its Management page) - that report is what happened and the result.
 *
 * ── A task opened for a request (approval, PR, expense claim, leave, agency request) ──
 *
 * Its Done is the request's DECISION, made through the request's own service and its own rule - only
 * its approver may, anybody else is refused there (403). The owner, 2026-12-25 ("Require it too"): that
 * Done asks for the report as well. Every such Done carries its OWN report - one written for an earlier
 * decision does not count, because an agency request is decided in stages, and each stage's Done is a
 * decision of its own. The report is kept on the task once the decision went through, whether the
 * task closed or (an agency request moving on to its next stage) stays open for the next people.
 * It is asked wherever a person makes that Done from the task side:
 *
 *   PATCH /tasks/:id status done            the Tasks page (TaskService.update)
 *   POST /management/tasks/:id/decide       "Approve the request" on the task page (decideRecord)
 *   POST /management/tasks/:id/approve      refused for these tasks: it carries no report
 *
 * Rejecting stays as it was: a Cancelled carries its reason, and Done is what the report is for.
 * A decision made on the request's own page (Approval Center, PR, Expenses, Leave, Agency Requests)
 * closes the task the way the system does, below.
 *
 * ── Done by the system: never asked (none of them goes through TaskService.update) ──
 *
 *   management.service.ts approve        a manager approves a submitted work report
 *   task-link/linked-task closeForRecord  an approval / PR / expense / leave / agency request decided
 *                                         on its own page closes its task
 *   help-request/help-task-link           a help request resolved closes (or opens as done) its task
 *   seller-follow-up close                a visit report or a journey step closes its follow-up's task
 *   record-chat close                     an onboarding question answered in its chat (Send and mark answered)
 *   agency-onboarding syncPlanTask        the onboarding plan task, when the onboarding is completed
 *   meetings addAgendaItem                the manager's "add your agenda" reminder, once they added a topic
 *   meeting-reminders                     a seller's "plan your week" reminder, once their week is planned
 */
import { managedIn, type EditableTask } from './task-edit.rules';

/**
 * The least of each part, counted without spaces. It was 5; the owner chose "Accept any text"
 * (2026-12-27: a report of four letters kept Done closed and read as a bug), so any letter will do.
 * Spaces alone are still not a report, and the report is still required.
 */
export const COMPLETION_MIN = 1;
/** The most of each part. */
export const COMPLETION_MAX = 2000;

export const COMPLETION_REQUIRED = 'Write what happened and the result before marking this task done.';

/** What the person wrote. */
export interface CompletionInput { whatHappened: string; result: string }

/** What is kept on the task, under `report.completion`. */
export interface CompletionReport extends CompletionInput {
  /** When it was written, ISO. */
  at: string;
  byUserId: string;
  byName: string | null;
}

const PARTS: [keyof CompletionInput, string][] = [['whatHappened', 'What happened'], ['result', 'Result']];

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const filled = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
/** Characters that are not spaces - "     ." is not a report. */
const solid = (s: string) => s.replace(/\s/g, '').length;

/** Why this report cannot be kept, in plain words, or null when it can. */
export function completionProblem(input: unknown): string | null {
  if (!isObject(input)) return COMPLETION_REQUIRED;
  for (const [key, label] of PARTS) {
    const v = input[key];
    const text = typeof v === 'string' ? v.trim() : '';
    if (solid(text) < COMPLETION_MIN) return `Write something under "${label}".`;
    if (text.length > COMPLETION_MAX) return `"${label}" can be at most ${COMPLETION_MAX} characters.`;
  }
  return null;
}

/** The report as written, trimmed; null when it would be refused. */
export function readCompletion(input: unknown): CompletionInput | null {
  if (completionProblem(input)) return null;
  const r = input as Record<string, string>;
  return { whatHappened: r.whatHappened.trim(), result: r.result.trim() };
}

/** The completion report a task carries, or null. */
export function completionOf(report: unknown): CompletionReport | null {
  if (!isObject(report) || !isObject(report.completion)) return null;
  const c = report.completion;
  // the same rule as when it was written: a report that would be refused now is not a report
  if (completionProblem(c)) return null;
  return {
    whatHappened: String(c.whatHappened), result: String(c.result),
    at: typeof c.at === 'string' ? c.at : '', byUserId: typeof c.byUserId === 'string' ? c.byUserId : '',
    byName: typeof c.byName === 'string' ? c.byName : null,
  };
}

/** The Management flow's work report: what was discussed and the visit's result (ManagementService.submit asks both). */
export function hasWorkReport(report: unknown): boolean {
  return isObject(report) && filled(report.discussionSummary) && filled(report.visitResult);
}

/** The kinds of task whose Done decides the request they were opened for (task-edit.rules.ts managedIn). */
export const DECIDES_REQUEST: readonly string[] = ['approval_request', 'purchase_request', 'expense_claim', 'leave_request', 'agency_request'];

export type CompletingTask = Pick<EditableTask, 'status' | 'tag' | 'type' | 'helpRequestId' | 'sourceType'> & { report?: unknown };

/** Is this task's Done the decision of the request it was opened for? */
export function decidesRequest(task: CompletingTask): boolean {
  return DECIDES_REQUEST.includes(managedIn(task) ?? '');
}

/** Said when a request's task is approved through a path that carries no report. */
export const DECIDE_WITH_REPORT = 'This task decides a request: approve it on the task page, with what happened and the result.';

/**
 * Why a person may not set this task to done with this request, or null when they may. `sent` is the
 * request's `completion` - undefined (or null) when it carries none.
 */
export function completionRefusal(task: CompletingTask, sent: unknown): string | null {
  if (sent !== undefined && sent !== null) return completionProblem(sent);
  // a request's Done is a decision, and each decision carries its own report (owner, 2026-12-25)
  if (decidesRequest(task)) return COMPLETION_REQUIRED;
  if (completionOf(task.report) || hasWorkReport(task.report)) return null;
  return COMPLETION_REQUIRED;
}

/** The task's report with this completion in it - every other key of the report kept as it was. */
export function withCompletion(report: unknown, completion: CompletionReport): Record<string, unknown> {
  return { ...(isObject(report) ? report : {}), completion };
}

/** The report as it is kept, stamped with who wrote it and when. */
export function stampCompletion(input: CompletionInput, by: { id: string; name?: string | null }, at: Date = new Date()): CompletionReport {
  return { whatHappened: input.whatHappened, result: input.result, at: at.toISOString(), byUserId: by.id, byName: by.name ?? null };
}
