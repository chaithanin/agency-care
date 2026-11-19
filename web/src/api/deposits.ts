import { api } from './client';

export interface DepositLead {
  id: string;
  agencyName: string;
  contactPerson: string;
  phone?: string | null;
  status: string;
  assignedTo?: { id: string; name: string } | null;
}

export interface DepositTransaction {
  id: string;
  transactionType: string;
  amount: string | number;
  transactionDate: string;
  reference?: string | null;
  notes?: string | null;
}

export interface Deposit {
  id: string;
  leadId: string;
  depositAmount: string | number;
  depositCurrency: string;
  depositDate?: string | null;
  depositStatus: string;
  paymentMethod?: string | null;
  bankAccount?: string | null;
  transferReference?: string | null;
  aiRiskScore?: number | null;
  lastFollowupDate?: string | null;
  createdAt: string;
  daysPending?: number;
  lead?: DepositLead;
  transactions?: DepositTransaction[];
}

export interface DepositDashboard {
  totalDeposited: number;
  pending: number;
  atRisk: number;
  collected: number;
  total: number;
  collectionRate: number;
}

export interface RiskAnalysis {
  riskScore: number;
  factors: string[];
  recommendation: string;
  depositAmount: string | number;
  daysPending: number;
  lastFollowupDaysAgo: number;
}

export interface DepositAttachment { name: string; url: string; type?: string; size?: number }

export const depositsApi = {
  list: () => api.get<Deposit[]>('/deposits').then((r) => r.data),
  dashboard: () => api.get<DepositDashboard>('/deposits/dashboard').then((r) => r.data),
  getByLead: (leadId: string) =>
    api.get<Deposit | null>(`/deposits/leads/${leadId}`).then((r) => r.data),
  create: (leadId: string, dto: Partial<Deposit> & { attachments?: DepositAttachment[] }) =>
    api.post<Deposit>(`/deposits/leads/${leadId}`, dto).then((r) => r.data),
  uploadFile: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return api.post<DepositAttachment>('/deposits/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data);
  },
  update: (id: string, dto: Partial<Deposit>) =>
    api.patch<Deposit>(`/deposits/${id}`, dto).then((r) => r.data),
  addTransaction: (
    id: string,
    dto: { transactionType: string; amount: number; notes?: string; reference?: string; updateStatus?: string },
  ) => api.post(`/deposits/${id}/transaction`, dto).then((r) => r.data),
  risk: (id: string) => api.get<RiskAnalysis>(`/deposits/${id}/risk`).then((r) => r.data),
  followup: (id: string) =>
    api
      .post<{ sent: boolean; switchedOff?: boolean; riskScore: number; recommendation: string; lineTargeted: boolean; message: string }>(
        `/deposits/${id}/followup`,
      )
      .then((r) => r.data),
};

export const DEPOSIT_STATUSES = ['pending', 'partial', 'confirmed', 'completed', 'refunded'] as const;

export const statusColor: Record<string, 'default' | 'warning' | 'info' | 'success' | 'error'> = {
  pending: 'warning',
  partial: 'info',
  confirmed: 'success',
  completed: 'success',
  refunded: 'error',
};

export function riskLevel(score?: number | null): { label: string; color: 'success' | 'warning' | 'error' } {
  const s = score ?? 0;
  if (s >= 70) return { label: `High risk ${s}`, color: 'error' };
  if (s >= 40) return { label: `Medium ${s}`, color: 'warning' };
  return { label: `Low ${s}`, color: 'success' };
}
