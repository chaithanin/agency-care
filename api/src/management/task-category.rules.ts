/**
 * What kind of work a task is, as a word on the task calendar (owner, 2026-12-10: "on each item show
 * its category: customer, task, call, visit, old customer, sold, others").
 *
 * Read from what the task already records, never from its title. Nothing a task says is guessed at:
 * a tag this table does not list, with no deal, lead or activity behind it, is Others. The first that
 * fits wins:
 *
 *   sold          its deal stands at a stage marked won (DealStage.isWon), as Booking counts a sale
 *   old customer  the activity it belongs to was filed as Old Customer (common/report-types.ts), or
 *                 the activity's Type of Customer is "old"
 *   call          tag call
 *   visit         tag visit, visit_us, or the Management category Schedule a project visit
 *   customer      tag customer, Follow-up (holding), or the Management category Follow up customer
 *   call / visit / customer   the activity it belongs to, by the kind every report already gives it
 *                 (common/activity-label.ts): Call / Text and LINE are a call; a site visit and Visit
 *                 Us a visit; Bring Customer a customer. A report type goes by its Activity Calendar
 *                 category (Agency Called Us is a call, New Agency a visit). An Event or Other says nothing.
 *   customer      it is for a deal or a lead that is not sold
 *   task          work handed out inside the company: the other Management categories (General,
 *                 Verify payment, ...), a follow-up made on the board, an internal task, and the
 *                 tasks of requests (help, approval, PR, expense, leave, agency request)
 *   others        anything else: an event, a meeting, a training, Other ...
 */
import { activityKindOf } from '../common/activity-label';
import { reportOnlyType } from '../common/report-types';

export const TASK_KINDS = {
  customer: 'Customer', task: 'Task', call: 'Call', visit: 'Visit', old_customer: 'Old customer', sold: 'Sold', others: 'Others',
} as const;
export type TaskKind = keyof typeof TASK_KINDS;

const BY_TAG: Record<string, TaskKind> = {
  call: 'call',
  visit: 'visit', visit_us: 'visit', schedule_visit: 'visit',
  customer: 'customer', followup_hold: 'customer', follow_up_customer: 'customer',
};

/** Work handed out inside the company. `followup` is the next step a manager's approval opens on the board. */
const TASK_TAGS = new Set([
  'general', 'verify_payment', 'prepare_quotation', 'check_documents', 'prepare_contract', 'approve_discount', 'follow_up_agency',
  'followup', 'internal',
  'help_request', 'approval_request', 'purchase_request', 'expense_claim', 'leave_request', 'agency_request',
]);

export interface TaskKindFacts {
  tag?: string | null;
  dealId?: string | null;
  customerLeadId?: string | null;
  /** The deal it is for stands at a won stage. */
  dealWon?: boolean;
  /** The activity it belongs to (visitPlanId), if any. */
  plan?: { workflowTemplate?: string | null; actionType?: string | null; customerType?: string | null } | null;
}

export function taskKind(t: TaskKindFacts): TaskKind {
  if (t.dealWon) return 'sold';
  const plan = t.plan ?? null;
  const template = (plan?.workflowTemplate ?? '').trim().toLowerCase();
  if (template === 'old_customer' || (plan?.customerType ?? '').trim().toLowerCase() === 'old') return 'old_customer';
  const tag = (t.tag ?? '').trim().toLowerCase();
  if (BY_TAG[tag]) return BY_TAG[tag];
  if (plan) {
    const kind = activityKindOf(plan);
    // a report type counts as Other on the Matrix, yet its calendar category says what it was
    const filed = reportOnlyType(template)?.category;
    if (kind === 'call' || kind === 'line' || filed === 'call_text') return 'call';
    if (kind === 'visit' || kind === 'visit_us' || filed === 'agency_visit') return 'visit';
    if (kind === 'bring_customer') return 'customer';
  }
  if (t.dealId || t.customerLeadId) return 'customer';
  if (TASK_TAGS.has(tag)) return 'task';
  return 'others';
}
