import { api } from './client';

/**
 * Agency Requests and Agency Approvals read as one (owner, 2026-12-10): who asked, who must answer,
 * how long it has waited, how urgent it is, and each request's activity. Read-only - the actions stay
 * on each kind's own routes. The rules are on the server: api/src/agency-requests/agency-requests.rules.ts.
 */
export type UnifiedKind = 'approval' | 'team' | 'advertising' | 'materials' | 'support';
export type StatusFilter = 'open' | 'closed' | 'all';
export type Urgency = 'urgent' | 'high' | 'normal' | 'low';
export type AgeLevel = 'fresh' | 'old' | 'very_old' | 'closed';

export interface PersonRef { name: string; userId?: string | null; employeeId?: string | null }

export interface UnifiedRequest {
  key: string;
  kind: UnifiedKind;
  id: string;
  requestNo: string;
  agencyId: string | null;
  agencyName: string;
  agencyCode: string;
  what: string;
  stage: string;
  stageLabel: string;
  open: boolean;
  /** False for a draft nobody has been sent yet. */
  asked: boolean;
  askedBy: PersonRef | null;
  /** Who must answer now; for a closed one, who answered. A group when nobody in particular holds it. */
  answer: { people: PersonRef[]; group: string | null };
  createdAt: string;
  openedAt: string;
  closedAt: string | null;
  ageMs: number;
  ageText: string;
  ageLevel: AgeLevel;
  urgency: Urgency | null;
  urgencyWhy: string;
  priority: string | null;
  dueAt: string | null;
  dueWhat: string | null;
  fileCount: number;
  /** Where it is worked on, and whether you may open it there. */
  path: string;
  canOpen: boolean;
  /** The search found it in its history rather than in its own fields. */
  historyMatch?: boolean;
}

export interface UnifiedList {
  status: StatusFilter;
  rows: UnifiedRequest[];
  /** Kinds that came back full: older ones of these may be missing. */
  capped: UnifiedKind[];
  /** Kinds that could not be loaded. */
  failed: { kind: UnifiedKind; error: string }[];
}

export interface ActivityEntry {
  at: string | null;
  actor: PersonRef | null;
  text: string;
  source: 'record' | 'log' | 'comment';
}

export interface RequestActivity { request: UnifiedRequest; entries: ActivityEntry[] }

export interface ListParams { status?: StatusFilter; q?: string; from?: string; to?: string; kind?: UnifiedKind }

export const agencyRequestsApi = {
  list: (params: ListParams) => api.get<UnifiedList>('/agency-requests', { params }).then((r) => r.data),
  activity: (kind: UnifiedKind, id: string) =>
    api.get<RequestActivity>(`/agency-requests/${kind}/${encodeURIComponent(id)}/activity`).then((r) => r.data),
};
