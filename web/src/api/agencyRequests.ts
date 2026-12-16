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
  // ── 2026-12-15 (owner: "more categories ... custom types; details; the contact person and phone") ──
  /** A General Request Support request's type, as a manager named it. */
  typeId?: string | null;
  typeName?: string | null;
  /** What the requester wrote about it. */
  details?: string | null;
  /** Who to contact: kept on the request, or the agency's own (`contactFrom: 'agency'`). */
  contactName?: string | null;
  contactPhone?: string | null;
  contactFrom?: 'request' | 'agency' | null;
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

/**
 * A type of agency request a manager added (2026-12-15) - a General Request Support request may
 * carry one. Retired ones are no longer offered but still name the requests made with them.
 * The rules: api/src/agency-requests/agency-request-types.rules.ts.
 */
export interface RequestType {
  id: string;
  name: string;
  active: boolean;
  createdAt: string;
  retiredAt: string | null;
}

export interface RequestTypeList {
  types: RequestType[];
  /** Whether this person may add and retire types (managers). */
  canManage: boolean;
}

export const agencyRequestsApi = {
  list: (params: ListParams) => api.get<UnifiedList>('/agency-requests', { params }).then((r) => r.data),
  activity: (kind: UnifiedKind, id: string) =>
    api.get<RequestActivity>(`/agency-requests/${kind}/${encodeURIComponent(id)}/activity`).then((r) => r.data),
  types: () => api.get<RequestTypeList>('/agency-requests/types').then((r) => r.data),
  addType: (name: string) => api.post<RequestType>('/agency-requests/types', { name }).then((r) => r.data),
  setTypeRetired: (id: string, retired: boolean) =>
    api.patch<RequestType>(`/agency-requests/types/${encodeURIComponent(id)}`, { retired }).then((r) => r.data),
};
