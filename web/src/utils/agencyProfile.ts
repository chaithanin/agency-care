/**
 * Pure logic behind the Agency profile tabs (documents, tasks, expenses, ratings).
 *
 * It lives here, away from the components, because these are the rules that have to stay
 * right: what counts as overdue, what a missing document means, and — the one the owner
 * insisted on — that "no ratings" is never printed as 0.
 */

import { isTaskOverdue } from './taskOverdue';

// ── documents ────────────────────────────────────────────────────────────────

export type DocRequirement = 'always' | 'owner_personal' | 'optional';
export type DocStatus = 'missing' | 'uploaded' | 'under_review' | 'verified' | 'rejected';

export interface AgencyDoc {
  key: string;
  label: string;
  requirement: DocRequirement;
  status: DocStatus | string;
  fileName?: string | null;
  hasFile?: boolean;
  uploadedBy?: string;
  uploadedAt?: string | null;
  verifiedBy?: string;
  verifiedAt?: string | null;
  verifyNote?: string | null;
}

export const DOC_STATUS_LABEL: Record<string, string> = {
  missing: 'Not uploaded',
  uploaded: 'Uploaded',
  under_review: 'Being checked',
  verified: 'Verified',
  rejected: 'Sent back',
};

/** 'Sent back' is a warning, not a success — a rejected document still needs doing. */
export const DOC_STATUS_TONE: Record<string, 'default' | 'info' | 'warning' | 'success' | 'error'> = {
  missing: 'default',
  uploaded: 'info',
  under_review: 'info',
  verified: 'success',
  rejected: 'error',
};

export interface DocProgress {
  total: number;
  verified: number;
  waiting: number;
  missing: number;
  rejected: number;
  /** Required documents that are not verified yet, in the order the catalogue lists them. */
  outstanding: AgencyDoc[];
}

/** A document is only "done" when someone verified it — an upload is a claim, not a check. */
export function documentProgress(docs: AgencyDoc[]): DocProgress {
  const required = (d: AgencyDoc) => d.requirement !== 'optional';
  const count = (fn: (d: AgencyDoc) => boolean) => docs.filter(fn).length;
  return {
    total: docs.length,
    verified: count((d) => d.status === 'verified'),
    waiting: count((d) => d.status === 'uploaded' || d.status === 'under_review'),
    missing: count((d) => d.status === 'missing'),
    rejected: count((d) => d.status === 'rejected'),
    outstanding: docs.filter((d) => required(d) && d.status !== 'verified'),
  };
}

// ── tasks ────────────────────────────────────────────────────────────────────

export const TASK_OPEN_STATUSES = ['pending', 'in_progress', 'waiting', 'submitted'] as const;

export interface AgencyTask {
  id: string;
  title: string;
  status: string;
  dueDate?: string | null;
  doneAt?: string | null;
  assignedTo?: { name?: string } | null;
  // What the task is, who it is about and when it was raised. All of these were already on the
  // row the endpoint returns; the tab simply did not ask for them, so it could say when a task
  // was due and nothing about what it was.
  description?: string | null;
  priority?: string | null;
  tag?: string | null;
  customerName?: string | null;
  customerLeadId?: string | null;
  dealId?: string | null;
  createdAt?: string | null;
  /** Days of lateness the nightly roll-over carried (it moves a late task's due date onto today). */
  carryCount?: number | null;
}

export interface TaskBuckets {
  overdue: AgencyTask[];
  open: AgencyTask[];
  done: AgencyTask[];
  cancelled: AgencyTask[];
}

const dayOf = (v?: string | null) => (v ? String(v).slice(0, 10) : '');

/**
 * `today` is a YYYY-MM-DD day, and the comparison is on days, not instants: a task due
 * today is still open until the day ends. Comparing timestamps is how the last day of a
 * range goes missing elsewhere in this codebase.
 */
export function taskBuckets(rows: AgencyTask[], today: string): TaskBuckets {
  const out: TaskBuckets = { overdue: [], open: [], done: [], cancelled: [] };
  for (const t of rows) {
    if (t.status === 'done') { out.done.push(t); continue; }
    if (t.status === 'cancelled') { out.cancelled.push(t); continue; }
    // the one definition of overdue (utils/taskOverdue.ts): a rolled task is due today with a carry
    if (isTaskOverdue(t, today)) out.overdue.push(t);
    else out.open.push(t);
  }
  // soonest deadline first; a task with no deadline sorts after the dated ones
  const byDue = (a: AgencyTask, b: AgencyTask) => (dayOf(a.dueDate) || '9999').localeCompare(dayOf(b.dueDate) || '9999');
  out.overdue.sort(byDue);
  out.open.sort(byDue);
  out.done.sort((a, b) => dayOf(b.doneAt).localeCompare(dayOf(a.doneAt)));
  return out;
}

// ── expenses ─────────────────────────────────────────────────────────────────

export interface AgencyExpense {
  id: string;
  date?: string | null;
  category?: string | null;
  amount: number | string;
  currency?: string | null;
  status: string;
  description?: string | null;
  employee?: { name?: string } | null;
}

export interface ExpenseTotals {
  count: number;
  /** Only money that was actually approved. Pending claims are not spend yet. */
  approved: number;
  pending: number;
  total: number;
  currency: string;
}

const money = (v: number | string | null | undefined) => {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export function expenseTotals(rows: AgencyExpense[]): ExpenseTotals {
  const sum = (fn: (r: AgencyExpense) => boolean) =>
    rows.filter(fn).reduce((a, r) => a + money(r.amount), 0);
  return {
    count: rows.length,
    approved: sum((r) => r.status === 'approved' || r.status === 'paid'),
    pending: sum((r) => r.status === 'pending' || r.status === 'submitted'),
    total: sum(() => true),
    // mixed currencies would make one total a lie — say so rather than adding them up
    currency: [...new Set(rows.map((r) => r.currency || 'THB'))].length > 1 ? 'mixed' : (rows[0]?.currency || 'THB'),
  };
}

// ── ratings ──────────────────────────────────────────────────────────────────

/**
 * The owner's rule, enforced in one place: an average is never shown without the number
 * of ratings behind it, and nobody with no ratings is ever printed as 0 — 0 reads as a
 * bad score rather than no score.
 */
export function ratingText(average: number | null | undefined, count: number): string {
  if (average == null || !count) return 'No ratings yet';
  return `${average.toFixed(2)} · ${count} ${count === 1 ? 'rating' : 'ratings'}`;
}

/** A complaint is open until it is completed — a recorded finding does not close it. */
export function openComplaints<T extends { status?: string; completedAt?: string | null }>(rows: T[]): T[] {
  return rows.filter((r) => r.status !== 'completed' && r.status !== 'cancelled' && !r.completedAt);
}
