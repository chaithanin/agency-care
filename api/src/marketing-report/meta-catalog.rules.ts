/**
 * Campaigns, ad sets and ads as Meta returns them → rows for `meta_ad_objects` (2026-11-26, Meta
 * Ads Management Center phase 1). Pure functions, so the mapping is tested without Meta.
 *
 * Budgets stay in Meta's own unit — minor units of the ad account's currency (satang for THB) —
 * and are converted only for display. A budget Meta leaves out (a campaign whose budget lives on
 * its ad sets) is null, not zero: zero would read as "this campaign may spend nothing".
 */

export type ObjectLevel = 'campaign' | 'adset' | 'ad';

export const CATALOG_FIELDS: Record<ObjectLevel, string[]> = {
  campaign: ['id', 'name', 'status', 'effective_status', 'objective', 'daily_budget', 'lifetime_budget', 'start_time', 'stop_time', 'created_time'],
  adset: ['id', 'name', 'campaign_id', 'status', 'effective_status', 'optimization_goal', 'daily_budget', 'lifetime_budget', 'start_time', 'end_time', 'created_time'],
  ad: ['id', 'name', 'campaign_id', 'adset_id', 'status', 'effective_status', 'created_time', 'creative{id,title,body,thumbnail_url}'],
};

export const EDGE: Record<ObjectLevel, 'campaigns' | 'adsets' | 'ads'> = { campaign: 'campaigns', adset: 'adsets', ad: 'ads' };

const s = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null);

/** A budget string of digits → the number; anything else → null. */
export function budgetOf(v: unknown): string | null {
  const t = s(v);
  return t && /^\d+$/.test(t) && t !== '0' ? t : null;
}

/** An ISO time Meta sends ("2026-11-01T10:00:00+0700") → a Date, or null when absent or unreadable. */
export function timeOf(v: unknown): Date | null {
  const t = s(v);
  if (!t) return null;
  // Meta writes the offset without a colon; Date.parse accepts it, but a missing one must not become "now"
  const d = new Date(t.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(d.getTime()) ? null : d;
}

export interface ObjectRow {
  level: ObjectLevel;
  metaId: string;
  account: string;
  accountId: string;
  campaignId: string | null;
  adsetId: string | null;
  name: string;
  status: string | null;
  effectiveStatus: string | null;
  objective: string | null;
  optimization: string | null;
  dailyBudget: string | null;
  lifetimeBudget: string | null;
  startTime: Date | null;
  stopTime: Date | null;
  createdTime: Date | null;
  creative: { id: string | null; title: string | null; body: string | null; thumbnailUrl: string | null } | null;
}

export function toObjectRow(level: ObjectLevel, account: { label: string; id: string }, r: Record<string, unknown>): ObjectRow | null {
  const metaId = s(r.id);
  if (!metaId || !/^\d+$/.test(metaId)) return null;
  const cr = r.creative as Record<string, unknown> | undefined;
  return {
    level,
    metaId,
    account: account.label,
    accountId: account.id,
    campaignId: level === 'campaign' ? metaId : s(r.campaign_id),
    adsetId: level === 'adset' ? metaId : level === 'ad' ? s(r.adset_id) : null,
    name: s(r.name) ?? metaId,
    status: s(r.status),
    effectiveStatus: s(r.effective_status),
    objective: level === 'campaign' ? s(r.objective) : null,
    optimization: level === 'adset' ? s(r.optimization_goal) : null,
    dailyBudget: level === 'ad' ? null : budgetOf(r.daily_budget),
    lifetimeBudget: level === 'ad' ? null : budgetOf(r.lifetime_budget),
    startTime: level === 'ad' ? null : timeOf(r.start_time),
    stopTime: level === 'campaign' ? timeOf(r.stop_time) : level === 'adset' ? timeOf(r.end_time) : null,
    createdTime: timeOf(r.created_time),
    creative: level === 'ad' && cr
      ? { id: s(cr.id), title: s(cr.title), body: s(cr.body), thumbnailUrl: s(cr.thumbnail_url) }
      : null,
  };
}

/** Minor units → major, for display: "150000" satang → 1500. Currencies without minor units are rare in this business. */
export const fromMinor = (v: unknown): number | null => (v == null ? null : Number(v) / 100);
