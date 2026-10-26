import { api } from './client';

/**
 * The agency approval workflow, which the server has had all along and no screen ever called.
 *
 * `PATCH :id/submit-approval` → `GET approval-queue` → `PATCH :id/approve` | `:id/reject-approval`
 * were all built, audited and wired to real consequences — approving an agency moves it to the
 * onboarding stage, creates four onboarding tasks, emails the agency and sends the seller a LINE
 * greeting — and not one of the four had a caller anywhere in `web/src`. Since `approvalStatus`
 * also defaults to `active`, nothing was ever `pending_approval`, so the queue was empty by
 * construction and the tasks were never created for anybody.
 */

export type ApprovalStatus = 'draft' | 'pending_approval' | 'approved' | 'active';

export interface ApprovalRow {
  id: string;
  code: string | null;
  name: string;
  zone: string | null;
  approvalStatus: ApprovalStatus;
  createdAt: string;
  addedBy: { name: string; code: string | null } | null;
}

export const agencyApproval = {
  /** The queue. `draft` is "sent back, waiting on the seller"; `pending_approval` is "waiting on us". */
  queue: (status: ApprovalStatus) =>
    api.get<ApprovalRow[]>('/agencies/approval-queue', { params: { status } }).then((r) => r.data),

  submit: (id: string) => api.patch(`/agencies/${id}/submit-approval`).then((r) => r.data),

  approve: (id: string) => api.patch(`/agencies/${id}/approve`).then((r) => r.data),

  reject: (id: string, reason?: string) =>
    api.patch(`/agencies/${id}/reject-approval`, { reason }).then((r) => r.data),
};
