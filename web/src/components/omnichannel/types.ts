// Omnichannel Overview — shapes returned by /api/omnichannel

/**
 * Series colours were checked with a colour-vision validator against the app's real
 * card background (#111827) in dark mode. Use them in this order — never cycle or
 * reorder, and never borrow a status colour for a series.
 * worst adjacent CVD ΔE 8.4 · normal vision ΔE 19.3
 */
import { businessDaysAgo, businessToday } from '../../utils/today';

export const SERIES = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181'] as const;

export const TONE: Record<string, string> = {
  good: '#0ca30c',
  warning: '#fab219',
  serious: '#ec835a',
  critical: '#d03b3b',
};

export interface Kpi {
  key: string;
  label: string;
  value: number | null;
  unit?: string;
  tone?: string;
}

export interface ChannelRow {
  key: string;
  label: string;
  connected: boolean;
  messagesIn: number;
  messagesOut: number;
  conversations: number;
  avgFirstResponseSec: number | null;
}

export interface TrendPoint {
  date: string;
  conversations: number;
  messagesIn: number;
  messagesOut: number;
  avgFirstResponseSec: number | null;
}

export interface SlaRow { key: string; label: string; value: number; pct: number | null; tone: string }

export interface OmniData {
  range: { from: string; to: string; channel?: string };
  meta: {
    lastSyncAt: string | null;
    lastSyncOk: boolean | null;
    lastGoodSyncAt: string | null;
    syncError: string | null;
    computedAt: string | null;
    messages: number;
    messagesWithTime: number;
    lineContacts: number;
  };
  kpis: Kpi[];
  closed: number;
  performance: {
    avgFirstResponseSec: number | null;
    avgResponseSec: number | null;
    firstResponseCount: number;
    awaitingReply: number;
    sla: SlaRow[];
    messagesIn: number;
    messagesOut: number;
    resolution: { available: boolean; reason: string };
  };
  channels: ChannelRow[];
  trend: TrendPoint[];
  audience: {
    available: boolean;
    reason: string | null;
    total: number;
    groups: { key: string; label: string; value: number }[];
  };
  funnel: {
    stages: { key: string; label: string; value: number }[];
    lost: { missed: number; cancelled: number };
    coverage: { contacts: number; linked: number; unlinked: number; unreachable: number };
    lifecycles: { value: string; count: number; counted: boolean }[];
  };
  projects: { project: string; value: number }[];
  broadcasts: { broadcasts: number; sent: number; delivered: number; failed: number; pending: number };
  team: { scope: 'full' | 'own'; rows: { assigneeId: number; name: string; contacts: number; open: number }[] };
  attention: { key: string; label: string; value: number; tone: string; hint: string; link: string }[];
}

/** seconds → "4m 12s". Keeps the unit visible so a bare number is never ambiguous. */
export function humanSeconds(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return '—';
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s`;
  return `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}m`;
}

export function agoText(iso: string | null): string {
  if (!iso) return 'never';
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h} hour${h > 1 ? 's' : ''} ago`;
  return `${Math.floor(h / 24)} day${Math.floor(h / 24) > 1 ? 's' : ''} ago`;
}

export const fmtDateTime = (v: string | null) =>
  v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

export const DATE_PRESETS: { key: string; label: string; days: number }[] = [
  { key: '7', label: 'Last 7 days', days: 7 },
  { key: '30', label: 'Last 30 days', days: 30 },
  { key: '90', label: 'Last 90 days', days: 90 },
];

export const isoDaysAgo = (n: number) => businessDaysAgo(n);
export const isoToday = () => businessToday();
