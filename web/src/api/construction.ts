import { api } from './client';

export interface ConstructionSchedule {
  id: string;
  project: string;
  frequency: string;
  deadlineTime: string;
  responsibleId: string | null;
  approverId: string | null;
  remindBeforeDays: number;
  remindAfterDays: number;
  isActive: boolean;
  note: string | null;
  rounds?: number;
}

export interface ConstructionRoundItem { id: string; content: string; photos: { url: string; name?: string }[]; progressPct: number }

export interface ConstructionRound {
  id: string;
  scheduleId: string;
  dueDate: string;
  reviewStatus: string;
  status: 'upcoming' | 'due' | 'overdue' | 'submitted' | 'under_review' | 'approved';
  submittedAt: string | null;
  daysLate: number;
  note: string | null;
  items: ConstructionRoundItem[];
}

export const FREQUENCIES = [
  { key: 'weekly', label: 'Weekly' },
  { key: 'semi_monthly', label: 'Semi-monthly (twice a month)' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'custom', label: 'Custom' },
];

export const STATUS_META: Record<string, { label: string; color: 'default' | 'info' | 'warning' | 'error' | 'success' | 'secondary' }> = {
  upcoming: { label: 'Upcoming', color: 'default' },
  due: { label: 'Due', color: 'info' },
  overdue: { label: 'Overdue', color: 'error' },
  submitted: { label: 'Submitted', color: 'secondary' },
  under_review: { label: 'Under Review', color: 'warning' },
  approved: { label: 'Approved', color: 'success' },
};

export const construction = {
  schedules: () => api.get<ConstructionSchedule[]>('/construction/schedules').then((r) => r.data),
  createSchedule: (b: Record<string, unknown>) => api.post<ConstructionSchedule>('/construction/schedules', b).then((r) => r.data),
  rounds: (scheduleId: string) => api.get<{ schedule: ConstructionSchedule; rounds: ConstructionRound[] }>(`/construction/schedules/${scheduleId}/rounds`).then((r) => r.data),
  generateRound: (scheduleId: string, dueDate?: string) => api.post(`/construction/schedules/${scheduleId}/rounds`, { dueDate }).then((r) => r.data),
  setDueDate: (roundId: string, dueDate: string) => api.patch(`/construction/rounds/${roundId}/due-date`, { dueDate }).then((r) => r.data),
  addItem: (roundId: string, b: { content: string; progressPct?: number }) => api.post(`/construction/rounds/${roundId}/items`, b).then((r) => r.data),
  submit: (roundId: string) => api.post(`/construction/rounds/${roundId}/submit`, {}).then((r) => r.data),
  review: (roundId: string, to: string, note?: string) => api.post(`/construction/rounds/${roundId}/review`, { to, note }).then((r) => r.data),
};
