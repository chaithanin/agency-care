import type { TeamRequest, TeamRequestStatus } from '../api/teamRequests';

/** The words of a request about an agency sent to staff. Pure, so they can be tested. */

export type TeamRequestFilter = 'all' | TeamRequestStatus | 'overdue';

const STATUS_LABEL: Record<TeamRequestStatus, string> = {
  pending: 'Pending', in_progress: 'In progress', done: 'Done', cancelled: 'Cancelled',
};

/** "In progress · 1 of 3 done": with several people, how many have finished theirs. */
export function teamRequestStatusLabel(r: Pick<TeamRequest, 'status' | 'done' | 'total'>): string {
  const label = STATUS_LABEL[r.status] ?? r.status;
  return r.status === 'in_progress' && r.total > 1 ? `${label} · ${r.done} of ${r.total} done` : label;
}

/** One person's part. Waiting and submitted come from the task's own page. */
const PERSON_LABEL: Record<string, string> = {
  ...STATUS_LABEL, overdue: 'Pending', waiting: 'Waiting for information', submitted: 'Waiting for approval',
};
export const personStatusLabel = (status: string): string => PERSON_LABEL[status] ?? status;

export const matchesTeamFilter = (r: Pick<TeamRequest, 'status' | 'overdueDays'>, f: TeamRequestFilter): boolean =>
  f === 'all' || (f === 'overdue' ? r.overdueDays > 0 : r.status === f);

const FILTERS: { key: TeamRequestFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'done', label: 'Done' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'cancelled', label: 'Cancelled' },
];

/** The filter buttons with their numbers. Overdue and Cancelled are offered only when there are any. */
export function teamRequestFilters(rows: Pick<TeamRequest, 'status' | 'overdueDays'>[]): { key: TeamRequestFilter; label: string; count: number }[] {
  return FILTERS
    .map((f) => ({ ...f, count: rows.filter((r) => matchesTeamFilter(r, f.key)).length }))
    .filter((f) => f.count > 0 || (f.key !== 'overdue' && f.key !== 'cancelled'));
}

/** Requests somebody still has to finish: the number on the tab. */
export const openTeamRequests = (rows: Pick<TeamRequest, 'status'>[]): number =>
  rows.filter((r) => r.status === 'pending' || r.status === 'in_progress').length;
