// Agency Onboarding (7 phases) — shapes returned by /api/agency-onboarding
export type OnbStatus = 'new' | 'in_progress' | 'waiting_agency' | 'need_attention' | 'completed';

export const STATUS_LABEL: Record<OnbStatus, string> = {
  new: 'New',
  in_progress: 'In Progress',
  waiting_agency: 'Waiting Agency',
  need_attention: 'Need Attention',
  completed: 'Completed',
};

export const STATUS_COLOR: Record<OnbStatus, 'info' | 'primary' | 'secondary' | 'warning' | 'success'> = {
  new: 'info',
  in_progress: 'primary',
  waiting_agency: 'secondary',
  need_attention: 'warning',
  completed: 'success',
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
}

export interface OnbListItem {
  id: string;
  agencyId: string;
  agencyName: string;
  agencyCode: string;
  employeeId: string | null;
  employeeName: string;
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

export interface OnbDetail {
  agency: Record<string, unknown> & { id: string; code: string; name: string };
  started: boolean;
  status: OnbStatus;
  phase: number;
  phases: { no: number; name: string }[];
  lastActivityAt: string | null;
  completedAt: string | null;
  seller: { id: string; name: string } | null;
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

export const DOC_STATUS_COLOR: Record<string, 'default' | 'info' | 'warning' | 'success' | 'error'> = {
  missing: 'error',
  uploaded: 'info',
  under_review: 'warning',
  verified: 'success',
  rejected: 'error',
};

export const DOC_STATUS_LABEL: Record<string, string> = {
  missing: 'Missing',
  uploaded: 'Uploaded',
  under_review: 'Under Review',
  verified: 'Verified',
  rejected: 'Rejected',
};

export const ACTIVITY_TYPES = [
  'Meeting', 'Call', 'Visit', 'Customer Feedback',
  'Opportunity', 'Agency Request', 'Issue', 'Closing Result',
];

export const fmtDate = (v?: string | null) =>
  v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export const fmtDateTime = (v?: string | null) =>
  v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

export const daysSince = (v?: string | null) =>
  v ? Math.floor((Date.now() - new Date(v).getTime()) / 86_400_000) : null;
