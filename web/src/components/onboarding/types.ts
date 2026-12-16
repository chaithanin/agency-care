import { statusColor } from '../../utils/status';

// Agency Onboarding (7 phases) — shapes returned by /api/agency-onboarding
export type OnbStatus = 'new' | 'in_progress' | 'waiting_agency' | 'need_attention' | 'completed';

/** Filter order. Colors and labels come from the shared statusColor / statusLabel (UX-009). */
export const ONB_STATUSES: OnbStatus[] = ['new', 'in_progress', 'waiting_agency', 'need_attention', 'completed'];

/** statusColor for components that have no 'default' color (LinearProgress). */
export const statusBarColor = (s?: string | null) => {
  const c = statusColor(s);
  return c === 'default' ? 'inherit' : c;
};

/** statusColor as a palette text color (Typography color / sx). */
export const statusTextColor = (s?: string | null) => {
  const c = statusColor(s);
  return c === 'default' ? 'text.secondary' : `${c}.main`;
};

export interface OnbCaps {
  reassign: boolean;
  editProfile: boolean;
  uploadDocument: boolean;
  verifyDocument: boolean;
  editBank: boolean;
  verifyBank: boolean;
  editCommunication: boolean;
  editVenio: boolean;
  editReport: boolean;
  editMarketing: boolean;
  editAgreement: boolean;
  verifyAgreement: boolean;
  editMaterials: boolean;
  editVisit: boolean;
  editActivity: boolean;
  complete: boolean;
  /** Add, rename, reorder and retire the checklist topics (managers and admins, 2026-12-15). */
  editChecklist?: boolean;
}

/** A checklist topic as the editor lists it (GET /onboarding-checklist). */
export interface OnbTopic {
  id: string;
  key: string;
  label: string;
  phase: number;
  section: string | null;
  mandatory: boolean;
  sortOrder: number;
  retired: boolean;
}

export interface OnbTopicList {
  topics: OnbTopic[];
  phases: { no: number; name: string }[];
  can: { edit: boolean };
}

/** The agency's chats in the Inbox (GET /agency-onboarding/:agencyId/chats). */
export interface OnbInboxChat {
  id: string;
  channel: string;
  name: string | null;
  lastAt: string;
  group: boolean;
  space: 'agency' | 'online';
  path: string;
}

/** Someone as a card shows them: their login (for the face) and name. */
export interface OnbPerson { userId: string | null; name: string | null }

/** Who put the seller there, the last thing that happened, and questions waiting (2026-12-10). */
export interface OnbPeople {
  sellerUserId: string | null;
  /** via: the onboarding's Assign, the agency's assignment, or (neither recorded) who started it. */
  assignedBy: (OnbPerson & { via: 'onboarding' | 'assignment' | 'started' }) | null;
  lastEvent: { at: string; text: string; by: OnbPerson | null } | null;
  openQuestions: number;
}

export interface OnbListItem extends OnbPeople {
  id: string;
  agencyId: string;
  agencyName: string;
  agencyCode: string;
  employeeId: string | null;
  employeeName: string;
  /** FR13 — the others who took part. The row belongs to each of them too. */
  participantIds?: string[];
  participantNames?: string[];
  status: OnbStatus;
  phase: number;
  phaseName: string;
  done: number;
  total: number;
  pct: number;
  nextAction: string;
  lastActivityAt: string | null;
  completedAt: string | null;
}

export interface OnbListResponse {
  stats: Record<string, number>;
  items: OnbListItem[];
  can: OnbCaps;
}

export interface MandatoryItem {
  key: string;
  label: string;
  group: string;
  phase: number;
  required: boolean;
  done: boolean;
  conditional?: string;
}

export interface OnbChecklistItem {
  key: string;
  label: string;
  phase: number;
  mandatory: boolean;
  section?: string;
  done: boolean;
  doneAt: string | null;
}

export interface OnbDocument {
  key: string;
  label: string;
  requirement: 'always' | 'owner_personal' | 'optional';
  status: string;
  fileName: string | null;
  hasFile: boolean;
  uploadedBy: string;
  uploadedAt: string | null;
  verifiedBy: string;
  verifiedAt: string | null;
  verifyNote: string | null;
  canVerify: boolean;
}

export interface OnbParticipant {
  employeeId: string;
  role: string | null;
  employee: { id: string; name: string; code: string } | null;
}

export interface OnbDetail extends OnbPeople {
  agency: Record<string, unknown> & { id: string; code: string; name: string };
  started: boolean;
  status: OnbStatus;
  phase: number;
  phases: { no: number; name: string }[];
  lastActivityAt: string | null;
  completedAt: string | null;
  seller: { id: string; name: string } | null;
  /** FR13 — the other sellers who took part. One onboarding, several people. */
  participants: OnbParticipant[];
  data: Record<string, Record<string, unknown>>;
  checklist: OnbChecklistItem[];
  documents: OnbDocument[];
  bank: {
    accountType: string | null;
    bankName: string | null;
    accountName: string | null;
    accountNumber: string | null;
    verifiedAt: string | null;
  } | null;
  agreement: {
    stage: string;
    fileName: string | null;
    uploadedAt: string | null;
    verifiedAt: string | null;
  } | null;
  mandatory: { items: MandatoryItem[]; total: number; done: number; pct: number; outstanding: MandatoryItem[] };
  canComplete: boolean;
  can: OnbCaps;
  role: string;
  /** The seller's "Complete the onboarding plan" task. */
  planTask: { id: string; status: string } | null;
}

export interface OnbAuditRow {
  id: string;
  at: string;
  who: string;
  role: string;
  kind: string;
  field: string;
  before: unknown;
  after: unknown;
}

export interface OnbActivity {
  id: string;
  type: string;
  notes: string | null;
  customerName: string | null;
  value: number | null;
  nextFollowUp: string | null;
  createdAt: string;
  createdByName: string;
}

export const AGREEMENT_STAGES: { key: string; label: string }[] = [
  { key: 'not_started', label: 'Not Started' },
  { key: 'sent_support', label: 'Sent to Agency Support' },
  { key: 'preparing', label: 'Preparing Agreement' },
  { key: 'waiting_signature', label: 'Waiting Signature' },
  { key: 'signed', label: 'Signed' },
];

export const ACTIVITY_TYPES = [
  'Meeting', 'Call', 'Visit', 'Customer Feedback',
  'Opportunity', 'Agency Request', 'Issue', 'Closing Result',
];

export const daysSince = (v?: string | null) =>
  v ? Math.floor((Date.now() - new Date(v).getTime()) / 86_400_000) : null;
