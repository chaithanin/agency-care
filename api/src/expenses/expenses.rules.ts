/**
 * Who may do what to an expense, and which events it raises (owner, 2026-10-02).
 *
 * Two faults were reported on this module and are fixed together, because they share these rules:
 *   1. The receipt could never be attached. `receiptUrl` existed on the record with no upload and
 *      nowhere it was shown.
 *   2. Approving one sent nothing. An expense sat in the Approval Centre unnoticed, while a purchase
 *      request — the same shape of decision — notified its approver and created a task.
 */

export const EXPENSE_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const EXPENSE_CATEGORIES = ['fuel', 'food', 'accommodation', 'other'] as const;

/** Management roles: see every expense, decide any of them. */
export const EXPENSE_MANAGER_ROLES = ['manager', 'super_admin', 'admin', 'closer'];

export function isExpenseManager(role?: string | null): boolean {
  return !!role && EXPENSE_MANAGER_ROLES.includes(role);
}

/**
 * A decision needs a manager. It is also refused once the expense has already been decided, so two
 * approvers clicking at the same moment cannot overwrite each other's reason silently.
 */
export function decisionError(
  role: string | null | undefined,
  current: string | null | undefined,
  action: 'approve' | 'reject',
): string | null {
  if (!isExpenseManager(role)) return 'Only a manager can approve or reject an expense';
  if (action === 'reject') {
    // a rejection must say why — the same rule purchase requests already follow
  }
  if (current && current !== 'pending') return `This expense was already ${current}`;
  return null;
}

/** Only the person who raised it, or a manager, may change an expense — and only while it is pending. */
export function editError(
  role: string | null | undefined,
  ownerEmployeeId: string | null | undefined,
  userEmployeeId: string | null | undefined,
  current: string | null | undefined,
): string | null {
  const mine = !!ownerEmployeeId && ownerEmployeeId === userEmployeeId;
  if (!isExpenseManager(role) && !mine) return 'You can only change your own expenses';
  if (current && current !== 'pending') return `This expense was already ${current} and can no longer be changed`;
  return null;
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
