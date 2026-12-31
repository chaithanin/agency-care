import { api } from './client';

/**
 * Requests about an agency sent to staff - "New request" on Agency Approvals. A request is one task
 * per person; the server puts them back together and says where the whole request stands
 * (api/src/task/agency-team-request.rules.ts).
 */
export type TeamRequestStatus = 'pending' | 'in_progress' | 'done' | 'cancelled';

export interface TeamRequestPerson {
  taskId: string;
  name: string;
  status: string;
  doneAt?: string | null;
  /** Why they could not do it, for a cancelled task. */
  reason?: string | null;
  overdueDays: number;
  /** Whether you may open this person's task. */
  canOpen: boolean;
  /** Everybody on this task, by Employee id, for their faces (2026-12-28). `name` joins them. */
  staff?: { name: string; employeeId: string }[];
}

export interface TeamRequest {
  id: string;
  title: string;
  details?: string | null;
  tag?: string | null;
  priority?: string | null;
  agency?: { id: string; name: string; code?: string | null } | null;
  askedBy?: string | null;
  /** The Employee id of who asked, for their face (2026-12-28). */
  askedByEmployeeId?: string | null;
  createdAt: string;
  status: TeamRequestStatus;
  /** People who finished, of the people still on it. */
  done: number;
  total: number;
  dueDate?: string | null;
  overdueDays: number;
  fileCount: number;
  people: TeamRequestPerson[];
}

export interface TeamRequestInput {
  /** Made once per form, and sent again on a retry: nobody gets the same request twice. */
  requestId: string;
  agencyId: string;
  title: string;
  description?: string;
  tag?: string;
  priority?: string;
  dueDate?: string;
  assigneeIds: string[];
}

export interface TeamRequestSent {
  id: string;
  tasks: { id: string; employeeId: string }[];
  failed: { employeeId: string; error: string }[];
}

export const teamRequestsApi = {
  list: () => api.get<TeamRequest[]>('/tasks/team-requests').then((r) => r.data ?? []),
  send: (body: TeamRequestInput) => api.post<TeamRequestSent>('/tasks/team-requests', body).then((r) => r.data),
};
