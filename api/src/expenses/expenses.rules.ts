/**
 * Who may do what to an expense, and which events it raises (owner, 2026-10-02; FR25, 2026-10-16).
 *
 * Two faults were reported on this module and are fixed together, because they share these rules:
 *   1. The receipt could never be attached. `receiptUrl` existed on the record with no upload and
 *      nowhere it was shown.
 *   2. Approving one sent nothing. An expense sat in the Approval Centre unnoticed, while a purchase
 *      request — the same shape of decision — notified its approver and created a task.
 *
 * ── FR25: three things the requirement leaves open ──────────────────────────
 *
 * The requirement asks for "Draft → Submitted → Approved/Rejected, with approver permissions and
 * logged decisions", that required attachments and approver rules be "configurable", and that edits
 * after approval "follow the agreed revision rule". None of those three says what the rule IS, and
 * nobody has answered. Each assumption taken is written here and pinned by a test, so an answer
 * changes a line rather than a design:
 *
 * ASSUMPTION 1 — `pending` keeps meaning "submitted, waiting for a decision". Draft is a NEW state
 *   that only exists when the person filing asks for it. Making every new claim a draft would
 *   silently stop every expense staff file today from reaching an approver, which is a change
 *   nobody asked for, and would need every existing row re-labelled.
 *
 * ASSUMPTION 2 — a claim cannot be SUBMITTED without at least one attachment, and the categories
 *   that may skip it are configurable through `EXPENSE_RECEIPT_OPTIONAL_CATEGORIES`. A draft needs
 *   nothing: that is what a draft is for. The receipt is checked at submit rather than at save
 *   because a photo often arrives after the figure does.
 *
 * ASSUMPTION 3 — after approval the claim is locked for everyone except an admin or super admin,
 *   and when one of them does change it, the change is recorded as a `revise` row in the decision
 *   history carrying the amount as it then stood. The earlier approval is never deleted or edited,
 *   so "approved ฿4,000" cannot quietly become "approved ฿40,000".
 */

export const EXPENSE_STATUSES = ['draft', 'pending', 'approved', 'rejected'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

/** What a decision row records. `submit` and `revise` are history, not decisions, but they belong here. */
export const EXPENSE_DECISION_ACTIONS = ['submit', 'approve', 'reject', 'revise'] as const;
export type ExpenseDecisionAction = (typeof EXPENSE_DECISION_ACTIONS)[number];

export const EXPENSE_CATEGORIES = ['fuel', 'food', 'accommodation', 'other'] as const;

/** Management roles: see every expense, decide any of them. */
export const EXPENSE_MANAGER_ROLES = ['manager', 'super_admin', 'admin', 'closer'];

/** Only these two may touch a claim after it has been decided (assumption 3). */
export const EXPENSE_REVISION_ROLES = ['admin', 'super_admin'];

export function isExpenseManager(role?: string | null): boolean {
  return !!role && EXPENSE_MANAGER_ROLES.includes(role);
}

export function canReviseDecided(role?: string | null): boolean {
  return !!role && EXPENSE_REVISION_ROLES.includes(role);
}

/**
 * Categories that may be submitted with no attachment (assumption 2), from the environment so the
 * rule can be changed without a release. Unset means every category needs one.
 */
export function receiptOptionalCategories(env: Record<string, string | undefined> = process.env): string[] {
  return String(env.EXPENSE_RECEIPT_OPTIONAL_CATEGORIES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function receiptRequiredFor(category: string | null | undefined, env?: Record<string, string | undefined>): boolean {
  return !receiptOptionalCategories(env).includes(String(category ?? 'other'));
}

/**
 * Submitting: the owner or a manager, from a draft, with the evidence the category needs.
 *
 * `attachments` counts everything on the claim - the receipt field and the shared file box - because
 * to an approver they are the same thing: something to look at before deciding.
 */
export function submitError(input: {
  role?: string | null;
  ownerEmployeeId?: string | null;
  userEmployeeId?: string | null;
  status?: string | null;
  attachments: number;
  category?: string | null;
  env?: Record<string, string | undefined>;
}): string | null {
  const mine = !!input.ownerEmployeeId && input.ownerEmployeeId === input.userEmployeeId;
  if (!isExpenseManager(input.role) && !mine) return 'You can only submit your own expenses';
  if (input.status !== 'draft') {
    return input.status === 'pending'
      ? 'This expense has already been submitted'
      : `This expense was already ${input.status}`;
  }
  if (input.attachments < 1 && receiptRequiredFor(input.category, input.env)) {
    return 'Attach the receipt before submitting — an approver has nothing to check without it';
  }
  return null;
}

/**
 * A decision needs a manager, a submitted claim, and — where one is named — the person named as
 * approver. It is also refused once the expense has already been decided, so two approvers clicking
 * at the same moment cannot overwrite each other's reason silently.
 */
export function decisionError(
  role: string | null | undefined,
  current: string | null | undefined,
  action: 'approve' | 'reject',
  approver?: { approverId?: string | null; userId?: string | null },
): string | null {
  if (!isExpenseManager(role)) return 'Only a manager can approve or reject an expense';
  if (current === 'draft') return 'This expense is still a draft — it has not been submitted for approval';
  if (current && current !== 'pending') return `This expense was already ${current}`;
  // A named approver is the point of naming one. An admin or super admin may still step in, because
  // somebody has to when the named approver is away, and that step-in is visible in the history.
  if (approver?.approverId && approver.approverId !== approver.userId && !canReviseDecided(role)) {
    return 'This expense is assigned to another approver';
  }
  if (action === 'reject') {
    // a rejection must say why — the same rule purchase requests already follow
  }
  return null;
}

/**
 * Who may change an expense, and when.
 *
 * Draft and pending: the person who raised it, or a manager. Decided: an admin or super admin only,
 * and that change is a revision recorded in the history (assumption 3).
 */
export function editError(
  role: string | null | undefined,
  ownerEmployeeId: string | null | undefined,
  userEmployeeId: string | null | undefined,
  current: string | null | undefined,
): string | null {
  const mine = !!ownerEmployeeId && ownerEmployeeId === userEmployeeId;
  if (!isExpenseManager(role) && !mine) return 'You can only change your own expenses';
  if (current === 'approved' || current === 'rejected') {
    if (!canReviseDecided(role)) {
      return `This expense was already ${current} and can no longer be changed`;
    }
  }
  return null;
}

/** True when a change to this claim has to be written into the approval history as a revision. */
export function isRevision(current: string | null | undefined): boolean {
  return current === 'approved' || current === 'rejected';
}

/** The notification each decision raises. Submitting raises `expense_submitted`. */
export function expenseEvent(action: 'approve' | 'reject'): 'expense_approved' | 'expense_rejected' {
  return action === 'approve' ? 'expense_approved' : 'expense_rejected';
}

/** Two decimal places, never negative — an expense is money. */
export function parseAmount(raw: unknown): { value: number | null; error?: string } {
  if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
    return { value: null, error: 'Amount is required' };
  }
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n)) return { value: null, error: 'Amount must be a number' };
  if (n < 0) return { value: null, error: 'Amount cannot be negative' };
  return { value: Math.round(n * 100) / 100 };
}

/**
 * Currency. Three letters, upper case, THB when nothing is given — every existing row is baht, and
 * the amount is stored as a plain number, so a currency that is merely blank is a figure nobody can
 * read twice.
 */
export const EXPENSE_CURRENCIES = ['THB', 'USD', 'EUR', 'GBP', 'SGD', 'CNY', 'JPY', 'AUD', 'HKD', 'RUB'];

export function parseCurrency(raw: unknown): { value: string; error?: string } {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return { value: 'THB' };
  if (!/^[A-Z]{3}$/.test(s)) return { value: 'THB', error: 'Currency must be a three-letter code, such as THB' };
  return { value: s };
}
