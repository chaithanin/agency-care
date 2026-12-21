/** Money and stage helpers shared by the requisition screens. Amounts arrive from the server as decimal strings and are never added up here. */
export const baht = (v: string | number | null | undefined): string => {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(v);
};

export type ChipColor = 'default' | 'primary' | 'secondary' | 'success' | 'warning' | 'error' | 'info';

export const stageColor = (stage: string): ChipColor => {
  switch (stage) {
    case 'pending_l1': case 'pending_l2': return 'warning';
    case 'revision_requested': return 'info';
    case 'approved': case 'preparing': case 'ready': case 'partially_issued': return 'primary';
    case 'issued': return 'secondary';
    case 'completed': return 'success';
    case 'rejected': return 'error';
    default: return 'default';
  }
};

export const dateTime = (v: string | null | undefined): string => (v ? new Date(v).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const dateOnly = (v: string | null | undefined): string => (v ? new Date(v).toLocaleDateString('th-TH', { dateStyle: 'medium' }) : '—');

/** A fresh key for one attempt; the server returns the first answer if the same attempt is sent twice. */
export const newKey = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** The stages an agency sees, in the order a request normally travels. */
export const FLOW: { stages: string[]; key: string }[] = [
  { key: 'draft', stages: ['draft', 'revision_requested'] },
  { key: 'pending_l1', stages: ['pending_l1'] },
  { key: 'pending_l2', stages: ['pending_l2'] },
  { key: 'approved', stages: ['approved', 'preparing', 'ready'] },
  { key: 'issued', stages: ['partially_issued', 'issued'] },
  { key: 'completed', stages: ['completed'] },
];
export const flowIndex = (stage: string): number => FLOW.findIndex((f) => f.stages.includes(stage));
