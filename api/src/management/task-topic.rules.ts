/**
 * What a task is about, for the first row of chips above the task lists (owner, 2026-12-29: "we need
 * to have option to search by agency related things or for customer follow up or sales follow up with
 * customer. So we can view it by category filter also"; asked which categories, "Both": this row, and
 * under it the calendar's kinds, task-category.rules.ts).
 *
 * Read from what the task records, never from its title, as the kind is. The first that fits wins, so
 * a task for a deal that also names its agency is a sale:
 *
 *   sales      Sales follow-up: a deal or a unit. Its deal is sold, it is for a deal or a deposit, it
 *              names a unit, or it is the work of a sale: a quotation, a payment (the reminder of an
 *              instalment too), a contract, a discount, the documents, a holding follow-up
 *   customer   Customer follow-up: a customer or a lead that is not in a deal yet. It is for a lead,
 *              it names a customer, its type is Customer, Follow up customer, Schedule a project visit
 *              or the automatic call to a new lead, or its kind is Customer or Old customer (the
 *              activity it belongs to brought a customer, or was filed as Old Customer)
 *   agency     Agency: about an agency, with no customer or deal behind it. It is for an agency or an
 *              agency's onboarding, it belongs to an activity (every activity is with an agency), its
 *              type is Follow up an agency, an agency request, onboarding, visit, visit us or call, or
 *              it is a request about an agency sent to staff
 *   internal   Internal: work handed out inside the company. General, internal, a follow-up made on
 *              the board, a help, approval, purchase, expense or leave request, a meeting reminder
 *   others     anything else: an event, a training, a message made into a task with nothing behind it
 */
import { TASK_KINDS, TaskKind, TaskKindFacts, taskKind } from './task-category.rules';

export const TASK_TOPICS = {
  agency: 'Agency', customer: 'Customer follow-up', sales: 'Sales follow-up', internal: 'Internal', others: 'Others',
} as const;
export type TaskTopic = keyof typeof TASK_TOPICS;

/** The work of a sale. `payment` is the reminder of an instalment (payments.scheduler.ts). */
const SALES_TAGS = new Set(['prepare_quotation', 'verify_payment', 'prepare_contract', 'approve_discount', 'check_documents', 'followup_hold', 'payment']);
/** `auto_call`: the call to a new lead that the automation gives its seller (automation.service.ts). */
const CUSTOMER_TAGS = new Set(['customer', 'follow_up_customer', 'schedule_visit', 'auto_call']);
const AGENCY_TAGS = new Set(['follow_up_agency', 'agency_request', 'onboarding', 'visit', 'visit_us', 'call']);
/** A request about an agency sent to staff, an advertising or material request, an onboarding's plan. */
const AGENCY_SOURCES = new Set(['agency_team_request', 'advertising_request', 'material_request', 'agency_onboarding']);
/** `followup`: the next step a manager's approval opens on the board, when nothing else is behind it. */
const INTERNAL_TAGS = new Set(['general', 'internal', 'followup', 'help_request', 'approval_request', 'purchase_request', 'expense_claim', 'leave_request']);
const INTERNAL_SOURCES = new Set(['approval_request', 'purchase_request', 'expense_claim', 'leave_request', 'meeting_agenda', 'meeting_attend', 'week_plan']);

/** What the kind is read from, and what else the topic needs. Every one is a column of the task. */
export interface TaskTopicFacts extends TaskKindFacts {
  agencyId?: string | null;
  onboardingId?: string | null;
  depositId?: string | null;
  unitNo?: string | null;
  customerName?: string | null;
  sourceType?: string | null;
  helpRequestId?: string | null;
}

const word = (v?: string | null) => (v ?? '').trim().toLowerCase();
const said = (v?: string | null) => !!v?.trim();

/** `kind` is the task's kind when the caller has it already; it is worked out from the same facts. */
export function taskTopic(t: TaskTopicFacts, kind: TaskKind = taskKind(t)): TaskTopic {
  const tag = word(t.tag);
  const source = word(t.sourceType);
  if (kind === 'sold' || t.dealId || t.depositId || said(t.unitNo) || SALES_TAGS.has(tag)) return 'sales';
  if (t.customerLeadId || said(t.customerName) || CUSTOMER_TAGS.has(tag) || kind === 'customer' || kind === 'old_customer') return 'customer';
  if (t.agencyId || t.onboardingId || t.plan || AGENCY_TAGS.has(tag) || AGENCY_SOURCES.has(source)) return 'agency';
  if (t.helpRequestId || INTERNAL_TAGS.has(tag) || INTERNAL_SOURCES.has(source)) return 'internal';
  return 'others';
}

/** A task's kind and topic together: the two rows of chips. */
export interface TaskSort { kind: TaskKind; topic: TaskTopic }

export const sortOf = (t: TaskTopicFacts): TaskSort => {
  const kind = taskKind(t);
  return { kind, topic: taskTopic(t, kind) };
};

// ── The chips picked ────────────────────────────────────────────────────────

/** One topic and one kind at most; null is All. */
export interface TaskPicks { topic: TaskTopic | null; kind: TaskKind | null }

export const isTaskTopic = (v: string): v is TaskTopic => Object.prototype.hasOwnProperty.call(TASK_TOPICS, v);
export const isTaskKind = (v: string): v is TaskKind => Object.prototype.hasOwnProperty.call(TASK_KINDS, v);

/**
 * The picks in a query (`topic`, `kind`). Empty or `all` is All. A word that is neither is refused by
 * the caller with `unknown`, as an unknown filter is: a typo must not read as "everything".
 */
export function readPicks(q: { topic?: string | null; kind?: string | null }): TaskPicks & { unknown: string | null } {
  const topic = word(q.topic);
  const kind = word(q.kind);
  const t = topic && topic !== 'all' ? topic : '';
  const k = kind && kind !== 'all' ? kind : '';
  const unknown = t && !isTaskTopic(t) ? 'Unknown topic' : k && !isTaskKind(k) ? 'Unknown kind' : null;
  return { topic: t && isTaskTopic(t) ? t : null, kind: k && isTaskKind(k) ? k : null, unknown };
}

export const hasPicks = (p: TaskPicks) => !!(p.topic || p.kind);

/** Does a task of this sort stay with these picks? One that could not be sorted stays only under All. */
export const fitsPicks = (s: TaskSort | undefined, p: TaskPicks) =>
  (!p.topic || s?.topic === p.topic) && (!p.kind || s?.kind === p.kind);

export interface ChipCounts { topic: Record<'all' | TaskTopic, number>; kind: Record<'all' | TaskKind, number> }

/**
 * How many tasks each chip would show. A row's chips are counted with the other row's pick on, and
 * not their own: under "Agency" the kinds say how many agency calls and visits there are, and the
 * topics say what picking another topic would show. `all` is the row's own total.
 */
export function chipCounts(sorts: (TaskSort | undefined)[], p: TaskPicks): ChipCounts {
  const topic = Object.fromEntries(['all', ...Object.keys(TASK_TOPICS)].map((k) => [k, 0])) as ChipCounts['topic'];
  const kind = Object.fromEntries(['all', ...Object.keys(TASK_KINDS)].map((k) => [k, 0])) as ChipCounts['kind'];
  for (const s of sorts) {
    if (fitsPicks(s, { topic: null, kind: p.kind })) { topic.all += 1; if (s) topic[s.topic] += 1; }
    if (fitsPicks(s, { topic: p.topic, kind: null })) { kind.all += 1; if (s) kind[s.kind] += 1; }
  }
  return { topic, kind };
}
