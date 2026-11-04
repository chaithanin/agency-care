/**
 * Marketing Report — every counting rule, in one place.
 *
 * The page that uses this is a rebuild of the GTG Ads Pulse dashboard inside Agency Care, and the
 * figures have to match it. So the rules here are **the source dashboard's rules**, copied
 * deliberately rather than improved: where one of them is odd, the oddity is reproduced and the
 * comment says so. A report that disagrees with the report it replaced is worse than no report,
 * because the first thing anybody does is check one number against the other.
 *
 * Nothing in this file touches React, the clock or the network, which is the point: `marketing-report.spec.ts`
 * pins the arithmetic against hand-worked figures.
 */

export interface AdDayRow {
  account: string;
  campaign: string;
  campaignId: string;
  date: string;
  status: string;
  resultType: string;
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  linkClicks: number;
  results: number;
  leads: number;
}

export interface AdLevelRow extends AdDayRow {
  adId: string;
  ad: string;
  adset: string;
}

export interface AdInfo {
  account: string;
  ad: string;
  adset: string;
  campaign: string;
  kind: string;
  resultType: string;
  status: string;
  first: string | null;
  last: string | null;
}

export interface LeadRow {
  date: string;
  platform: string;
  project: string;
  lang: string;
  nat: string;
  type: string;
  status: string;
  closed: string;
  called: string;
  quality: string;
}

export interface MarketingAccount {
  key: string;
  label: string;
  color: string;
}

/**
 * What `GET /marketing-report/connection` answers: whether the Meta connector can run at all.
 *
 * The page could already say "these figures are a snapshot"; it could not say WHY, so the only
 * answer to "the numbers look old" was to go and ask somebody. These four fields are that answer.
 * `tokenRejected` is the case worth separating: a token that EXISTS and that Meta refuses looks
 * identical from the outside to no token at all, and the fix is different.
 */
export interface Connection {
  connected: boolean;
  accounts: string[];
  tokenRejected: boolean;
  reason: string | null;
}

export interface AdsSnapshot {
  source: string;
  /** True once the Meta sync has written rows; false while the committed snapshot is in use. */
  live?: boolean;
  capturedAt: string;
  currency: string;
  dataFrom: string | null;
  dataThrough: string | null;
  leadsSheetUrl: string;
  accounts: MarketingAccount[];
  campaignDays: AdDayRow[];
  adDays: AdLevelRow[];
  ads: Record<string, AdInfo>;
  leads: LeadRow[];
}

// ─── dates ───────────────────────────────────────────────────────────────────────────────────────
// All dates are plain `YYYY-MM-DD` strings in Bangkok time, compared as strings. That is the source
// dashboard's choice and it is the right one here: string comparison on an ISO date cannot drift by
// a timezone, which is the bug class that `day-range.ts` exists for on the server.

export const addDays = (iso: string, n: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Inclusive, so a single day is 1 and not 0. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

export type Preset = 'today' | 'yesterday' | '7' | '14' | '30' | 'mtd' | 'lastm' | 'all' | 'custom';

export const PRESETS: { key: Preset; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7', label: 'Last 7 days' },
  { key: '14', label: 'Last 14 days' },
  { key: '30', label: 'Last 30 days' },
  { key: 'mtd', label: 'This month' },
  { key: 'lastm', label: 'Last month' },
  { key: 'all', label: 'All time' },
];

export interface DateRange { from: string; to: string }

/**
 * What a preset means.
 *
 * `anchor` is "today" as far as the presets are concerned — and here it is **the last day of data,
 * not the real today**. The source dashboard refreshes every morning, so for it the two are the
 * same thing. This report reads a committed snapshot, so they are not: anchoring to the real date
 * would make "Today" and "Yesterday" empty and "Last 30 days" a window with four blank days at the
 * end, which reads as a broken report rather than a stale one. The page says which day the
 * periods are relative to, in those words.
 *
 * Note that the rolling presets END on the anchor's previous day, exactly as the source does: a
 * day that is still being spent is not a day you compare against.
 */
export function rangeFor(preset: Preset, anchor: string, allDates: string[] = []): DateRange {
  if (preset === 'today') return { from: anchor, to: anchor };
  if (preset === 'yesterday') {
    const y = addDays(anchor, -1);
    return { from: y, to: y };
  }
  if (preset === 'mtd') return { from: `${anchor.slice(0, 8)}01`, to: anchor };
  if (preset === 'lastm') {
    const lastDayOfPrev = addDays(`${anchor.slice(0, 8)}01`, -1);
    return { from: `${lastDayOfPrev.slice(0, 8)}01`, to: lastDayOfPrev };
  }
  if (preset === 'all') {
    const sorted = [...allDates].sort();
    return { from: sorted[0] ?? anchor, to: sorted[sorted.length - 1] ?? anchor };
  }
  const n = parseInt(preset, 10);
  const end = addDays(anchor, -1);
  return { from: addDays(end, -(n - 1)), to: end };
}

/** The same number of days immediately before the range. The glossary calls this "Prior period". */
export function priorRange(range: DateRange): DateRange {
  const n = daysBetween(range.from, range.to);
  return { from: addDays(range.from, -n), to: addDays(range.from, -1) };
}

export const inRange = (row: { date: string }, range: DateRange): boolean =>
  row.date >= range.from && row.date <= range.to;

// ─── result types ────────────────────────────────────────────────────────────────────────────────

export type ResultBucket = 'rt_msg' | 'rt_lead' | 'rt_thru' | 'rt_eng' | 'rt_other';

export const RESULT_LABELS: Record<ResultBucket, string> = {
  rt_msg: 'Messages started',
  rt_lead: 'Form leads',
  rt_thru: 'Video ThruPlays',
  rt_eng: 'Post engagements',
  rt_other: 'Results',
};

/** Meta's `result_type` strings, folded into the five groups the report talks about. */
export function resultBucket(resultType?: string | null): ResultBucket {
  const x = resultType ?? '';
  if (x.includes('messaging')) return 'rt_msg';
  if (x.includes('leadgen') || x.includes('lead')) return 'rt_lead';
  if (x.includes('thruplay')) return 'rt_thru';
  if (x.includes('post_engagement') || x.includes('post_interaction')) return 'rt_eng';
  return 'rt_other';
}

/**
 * Cost-per-result guide rails, in THB — the lines that make a result "expensive".
 *
 * These two numbers are the marketing team's, carried over from the source dashboard. They are the
 * only judgement in this file, and they are only applied to the two goals that produce an enquiry:
 * a video view has no comparable price.
 */
export const GUIDE: Partial<Record<ResultBucket, number>> = { rt_msg: 250, rt_lead: 150 };

// ─── totals ──────────────────────────────────────────────────────────────────────────────────────

export interface Totals {
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  linkClicks: number;
  results: number;
  /** Results from message campaigns. */
  msgs: number;
  /** Form leads. See the note in `totals()` — this one is not what it looks like. */
  leads: number;
  /** msgs + leads: the enquiries the report leads with, as opposed to video views and likes. */
  primary: number;
  /** Distinct days with a row. */
  days: number;
  /** Distinct account|campaign pairs. */
  campaigns: number;
  ctr: number;
  cpm: number;
  /** Cost per enquiry: spend ÷ primary. The headline number. */
  cpp: number;
  /** Cost per result of any kind. */
  cpr: number;
  cpl: number;
}

/**
 * Add up a set of day-rows.
 *
 * **The `leads` rule is reproduced, not corrected.** In the source dashboard it reads:
 *
 *     if (k === 'rt_msg') msgs += results;
 *     if (k === 'rt_lead') leads += results; else leads += row.leads;
 *
 * — so a row whose goal is NOT form-leads still contributes its own `leads` column on top. A
 * message campaign that also captured a form lead therefore counts in both `msgs` and `leads`, and
 * `primary` counts it twice. That is arguably wrong, and it is what the number on the wall has
 * always meant; changing it here would make this report disagree with the one it replaces for
 * reasons no reader could see. If it should change, it should change in both, deliberately.
 */
export function totals(rows: AdDayRow[]): Totals {
  const days = new Set<string>();
  const campaigns = new Set<string>();
  let spend = 0, impressions = 0, reach = 0, clicks = 0, linkClicks = 0, results = 0, msgs = 0, leads = 0;

  for (const r of rows) {
    spend += r.spend;
    impressions += r.impressions;
    reach += r.reach;
    clicks += r.clicks;
    linkClicks += r.linkClicks;
    results += r.results;
    days.add(r.date);
    campaigns.add(`${r.account}|${r.campaignId}`);
    const k = resultBucket(r.resultType);
    if (k === 'rt_msg') msgs += r.results;
    if (k === 'rt_lead') leads += r.results;
    else leads += r.leads || 0;
  }

  const primary = msgs + leads;
  return {
    spend, impressions, reach, clicks, linkClicks, results, msgs, leads, primary,
    days: days.size,
    campaigns: campaigns.size,
    ctr: impressions ? (100 * linkClicks) / impressions : 0,
    cpm: impressions ? (1000 * spend) / impressions : 0,
    cpp: primary ? spend / primary : 0,
    cpr: results ? spend / results : 0,
    cpl: leads ? spend / leads : 0,
  };
}

/** A percentage change, or null when there is nothing to compare against. */
export function delta(current: number, prior: number): number | null {
  if (!prior) return null;
  return ((current - prior) / prior) * 100;
}

// ─── breakdowns ──────────────────────────────────────────────────────────────────────────────────

export interface DayPoint { date: string; spend: number; results: number; cpr: number | null; byAccount: Record<string, number> }

/** One point per day in the range, including days with no spend — a gap in a bar chart is a fact. */
export function dayByDay(rows: AdDayRow[], range: DateRange, accounts: string[]): DayPoint[] {
  const out: DayPoint[] = [];
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) {
    const day = rows.filter((r) => r.date === d);
    const spend = day.reduce((s, r) => s + r.spend, 0);
    const results = day.reduce((s, r) => s + r.results, 0);
    const byAccount: Record<string, number> = {};
    for (const a of accounts) byAccount[a] = day.filter((r) => r.account === a).reduce((s, r) => s + r.spend, 0);
    out.push({ date: d, spend, results, cpr: results ? spend / results : null, byAccount });
  }
  return out;
}

export interface ShareRow { key: string; label: string; spend: number; results: number; cpr: number | null; days: number; share: number }

export function byAccount(rows: AdDayRow[], accounts: MarketingAccount[]): ShareRow[] {
  const all = rows.reduce((s, r) => s + r.spend, 0);
  return accounts
    .map(({ key, label }) => {
      const t = totals(rows.filter((r) => r.account === key));
      return {
        key, label, spend: t.spend, results: t.results,
        cpr: t.results ? t.cpr : null, days: t.days,
        share: all ? (100 * t.spend) / all : 0,
      };
    })
    .filter((r) => r.spend > 0);
}

/** "What the money bought" — spend and results grouped by what the campaign was set to get. */
export function byGoal(rows: AdDayRow[]): ShareRow[] {
  const all = rows.reduce((s, r) => s + r.spend, 0);
  const mix = new Map<ResultBucket, { spend: number; results: number }>();
  for (const r of rows) {
    const k = resultBucket(r.resultType);
    const o = mix.get(k) ?? { spend: 0, results: 0 };
    o.spend += r.spend;
    o.results += r.results;
    mix.set(k, o);
  }
  return [...mix.entries()]
    .map(([key, o]) => ({
      key, label: RESULT_LABELS[key], spend: o.spend, results: o.results,
      cpr: o.results ? o.spend / o.results : null, days: 0,
      share: all ? (100 * o.spend) / all : 0,
    }))
    .sort((a, b) => b.spend - a.spend);
}

export interface CampaignRow extends Totals {
  campaign: string;
  account: string;
  campaignId: string;
  /** Status and goal are taken from the LAST day in the range, not the first. */
  status: string;
  resultType: string;
  last: string;
}

export function byCampaign(rows: AdDayRow[]): CampaignRow[] {
  const groups = new Map<string, { head: AdDayRow; rows: AdDayRow[]; last: string }>();
  for (const r of rows) {
    const key = `${r.account}|${r.campaignId}`;
    const g = groups.get(key);
    if (!g) groups.set(key, { head: r, rows: [r], last: r.date });
    else {
      g.rows.push(r);
      if (r.date > g.last) { g.last = r.date; g.head = r; }
    }
  }
  return [...groups.values()]
    .map(({ head, rows: rs, last }) => ({
      ...totals(rs),
      campaign: head.campaign, account: head.account, campaignId: head.campaignId,
      status: head.status, resultType: head.resultType, last,
    }))
    .sort((a, b) => b.spend - a.spend);
}

// ─── ads ─────────────────────────────────────────────────────────────────────────────────────────

export type AdGroup = 'on' | 'warn' | 'off';

/** Meta's statuses, folded into the three panels. */
export function adGroup(status?: string | null): AdGroup {
  if (status === 'ACTIVE') return 'on';
  return /WITH_ISSUES|PENDING|DISAPPROVED|BILLING|IN_PROCESS/.test(status ?? '') ? 'warn' : 'off';
}

export interface AdRow extends Totals {
  adId: string;
  ad: string;
  account: string;
  campaign: string;
  adset: string;
  status: string;
  resultType: string;
  kind: string;
  last: string;
  /** Set up and switched on, but no spend has been recorded for it at all yet. */
  pending: boolean;
  group: AdGroup;
}

/**
 * Ads in the range, grouped the way the panels show them.
 *
 * Two rules worth keeping, both the source's:
 *
 *  - An ad that Meta still calls ACTIVE but which has not spent for more than two days is shown as
 *    paused. Meta leaves ads ACTIVE when their ad set stops, so believing the field would put
 *    long-dead ads in "running now".
 *  - An ad with no spend rows at all, whose standing status is ACTIVE or awaiting review, is still
 *    listed — tagged as set up and not yet delivering. Leaving it out is how a switched-on ad that
 *    never ran stays invisible.
 */
export function adRows(
  rows: AdLevelRow[],
  ads: Record<string, AdInfo>,
  range: DateRange,
  lastDataDay: string,
): AdRow[] {
  const groups = new Map<string, { head: AdLevelRow; rows: AdLevelRow[]; last: string }>();
  for (const r of rows) {
    const g = groups.get(r.adId);
    if (!g) groups.set(r.adId, { head: r, rows: [r], last: r.date });
    else {
      g.rows.push(r);
      if (r.date > g.last) { g.last = r.date; g.head = r; }
    }
  }

  const out: AdRow[] = [...groups.entries()].map(([adId, { head, rows: rs, last }]) => {
    const info = ads[adId];
    let status = info?.status || head.status;
    // the ad set stopped and Meta never changed the ad's own field
    if (status === 'ACTIVE' && daysBetween(last, lastDataDay) > 3) status = 'PAUSED';
    return {
      ...totals(rs),
      adId, ad: info?.ad || head.ad, account: head.account,
      campaign: info?.campaign || head.campaign, adset: info?.adset || head.adset,
      status, resultType: info?.resultType || head.resultType, kind: info?.kind ?? '',
      last, pending: false, group: adGroup(status),
    };
  });

  const seen = new Set(out.map((o) => o.adId));
  for (const [adId, info] of Object.entries(ads)) {
    if (seen.has(adId)) continue;
    if (!/ACTIVE|PENDING|IN_PROCESS|PREAPPROVED/.test(info.status ?? '')) continue;
    // only if it was created inside the window being looked at — otherwise every old never-run ad
    // reappears in every period
    if (info.first && !(info.first >= range.from && info.first <= range.to)) continue;
    out.push({
      ...totals([]),
      adId, ad: info.ad, account: info.account, campaign: info.campaign, adset: info.adset,
      status: 'ACTIVE', resultType: info.resultType, kind: info.kind,
      last: info.first ?? '', pending: true, group: 'on',
    });
  }

  return out.sort((a, b) => b.spend - a.spend);
}

export type Tone = 'good' | 'warn' | 'bad' | '';

const nf0 = (v: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(v);
const nf2 = (v: number) => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
export const thb = (v: number) => `฿${nf0(Math.round(v))}`;
export const thb2 = (v: number) => `฿${nf2(v)}`;
export const pct = (v: number) => `${nf2(v)}%`;
export const int = nf0;

/** The sentence under an ad: what its numbers say, and what to do about it. */
export function adInsight(row: Pick<AdRow, 'results' | 'spend' | 'impressions' | 'ctr' | 'cpr' | 'resultType' | 'pending'> & { last?: string }): [Tone, string] {
  if (row.pending) {
    return ['', `Created ${row.last || 'recently'}. Approved and switched on — no spend recorded yet. Figures appear after the first delivery day.`];
  }
  const bucket = resultBucket(row.resultType);
  const guide = GUIDE[bucket];
  const goal = RESULT_LABELS[bucket].toLowerCase();
  if (row.results === 0 && row.spend >= 300) {
    return ['bad', `Spent ${thb(row.spend)} and ${int(row.impressions)} views, but no results. Pause it or change the creative.`];
  }
  if (guide && row.results > 0 && row.ctr >= 2 && row.cpr > guide) {
    return ['bad', `Many clicks (CTR ${pct(row.ctr)}, ${int(row.impressions)} views) but only ${int(row.results)} ${goal}. Possible cause — people drop off in the form or chat.`];
  }
  if (guide && row.results >= 3 && row.cpr < guide * 0.6) {
    return ['good', `Good value: ${int(row.results)} results at ${thb2(row.cpr)} each. Keep it running.`];
  }
  if (guide && row.results >= 3 && row.cpr > guide) {
    return ['bad', `Paying ${thb2(row.cpr)} per result, above the ${thb(guide)} guide. Review the audience or offer.`];
  }
  return ['', `${int(row.results)} results at ${row.results ? thb2(row.cpr) : '—'} each · CTR ${pct(row.ctr)} · ${int(row.impressions)} views.`];
}

// ─── alerts ──────────────────────────────────────────────────────────────────────────────────────

export interface Alert { tone: Exclude<Tone, ''>; title: string; message: string }

/**
 * What is worth saying before anybody reads a chart. At most five, in the source's own order:
 * an account that went dark, money with nothing to show, results priced above the guide, a spend
 * spike — and, when none of those is true, so.
 */
export function alerts(
  rows: AdDayRow[],
  campaigns: CampaignRow[],
  accounts: MarketingAccount[],
  lastDataDay: string,
): Alert[] {
  const out: Alert[] = [];

  for (const { key, label } of accounts) {
    const mine = rows.filter((r) => r.account === key);
    if (!mine.length) continue;
    const lastDay = [...mine.map((r) => r.date)].sort().pop()!;
    const anyActive = mine.filter((r) => r.date === lastDay).some((r) => r.status === 'ACTIVE');
    const spentOnLastDataDay = mine.filter((r) => r.date === lastDataDay).reduce((s, r) => s + r.spend, 0);
    if (anyActive && lastDay < lastDataDay && spentOnLastDataDay === 0 && daysBetween(lastDay, lastDataDay) <= 9) {
      out.push({
        tone: 'bad',
        title: `${label} went dark`,
        message: `Campaigns are set to Running but spent ฿0 on ${lastDataDay}. Check billing or delivery.`,
      });
    }
  }

  for (const c of campaigns) {
    if (c.spend >= 300 && c.results === 0) {
      out.push({
        tone: 'warn',
        title: 'Spending with no results',
        message: `"${c.campaign}" spent ${thb(c.spend)} in this period and got 0 results. Pause it or change the creative.`,
      });
    }
    const guide = GUIDE[resultBucket(c.resultType)];
    if (guide && c.results >= 3 && c.cpr > guide) {
      out.push({
        tone: 'warn',
        title: 'Expensive results',
        message: `"${c.campaign}" pays ${thb2(c.cpr)} per result — above the ${thb(guide)} guide. Review targeting.`,
      });
    }
  }

  const perDay = new Map<string, number>();
  for (const r of rows) perDay.set(r.date, (perDay.get(r.date) ?? 0) + r.spend);
  const values = [...perDay.values()];
  if (values.length >= 5) {
    const avg = values.reduce((s, v) => s + v, 0) / values.length;
    for (const [d, v] of perDay) {
      if (v > avg * 1.8 && v > 1000) {
        out.push({ tone: 'warn', title: 'Spend spike', message: `${d} spent ${thb(v)}, well above the ${thb(avg)} daily average.` });
        break;
      }
    }
  }

  if (!out.length && rows.length) {
    out.push({
      tone: 'good',
      title: 'All clear',
      message: 'No accounts dark, no spend spikes, no campaigns burning money without results.',
    });
  }
  return out.slice(0, 5);
}

// ─── leads register ──────────────────────────────────────────────────────────────────────────────

export type LeadQuality = 'real' | 'spam' | 'other';

/**
 * How the register's own `q` column is read. Anything that is neither real nor spam is "other" —
 * the register uses it for HR, vendors, tests and after-sales, which are contacts but not buyers.
 */
export const leadQuality = (row: LeadRow): LeadQuality =>
  row.quality === 'real' ? 'real' : row.quality === 'spam' ? 'spam' : 'other';

export interface LeadTotals { all: number; real: number; spam: number; other: number; fbReal: number }

export function leadTotals(leads: LeadRow[]): LeadTotals {
  const t: LeadTotals = { all: 0, real: 0, spam: 0, other: 0, fbReal: 0 };
  for (const l of leads) {
    t.all += 1;
    const q = leadQuality(l);
    t[q] += 1;
    if (q === 'real' && l.platform === 'Facebook') t.fbReal += 1;
  }
  return t;
}

export interface LeadProjectRow extends LeadTotals { project: string }

export function leadsByProject(leads: LeadRow[]): LeadProjectRow[] {
  const by = new Map<string, LeadRow[]>();
  for (const l of leads) {
    const key = l.project || '(not stated)';
    const arr = by.get(key);
    if (arr) arr.push(l); else by.set(key, [l]);
  }
  return [...by.entries()]
    .map(([project, rows]) => ({ project, ...leadTotals(rows) }))
    .sort((a, b) => b.all - a.all);
}

export interface LeadPlatformRow { platform: string; all: number; real: number; share: number }

export function leadsByPlatform(leads: LeadRow[]): LeadPlatformRow[] {
  const by = new Map<string, LeadRow[]>();
  for (const l of leads) {
    const key = l.platform || '(not stated)';
    const arr = by.get(key);
    if (arr) arr.push(l); else by.set(key, [l]);
  }
  return [...by.entries()]
    .map(([platform, rows]) => ({
      platform, all: rows.length,
      real: rows.filter((r) => leadQuality(r) === 'real').length,
      share: leads.length ? (100 * rows.length) / leads.length : 0,
    }))
    .sort((a, b) => b.all - a.all);
}

/**
 * Cost per Facebook real lead: **all ad spend in the period ÷ Facebook real leads**.
 *
 * The numerator is every baht of ad spend, not just the spend of lead-form campaigns, because the
 * register does not record which campaign a contact came from. So this is the honest version of the
 * question "what did a real enquiry cost us" and not a per-campaign cost. The page says so.
 */
export const costPerFbRealLead = (spend: number, fbReal: number): number | null =>
  fbReal ? spend / fbReal : null;

// ─── the sentence at the top ─────────────────────────────────────────────────────────────────────

export function summarySentence(current: Totals, prior: Totals): string {
  const plural = current.campaigns === 1 ? '' : 's';
  let comparison = '';
  if (prior.cpp && current.cpp) {
    const change = ((current.cpp - prior.cpp) / prior.cpp) * 100;
    comparison = Math.abs(change) < 3
      ? ' — about the same cost as the period before'
      : change < 0
        ? ` — ${int(-change)}% cheaper than the period before`
        : ` — ${int(change)}% more expensive than the period before`;
  }
  return `In this period you spent ${thb(current.spend)} across ${current.campaigns} campaign${plural}`
    + ` and got ${int(current.primary)} enquiries (messages + form leads) at `
    + `${current.primary ? thb2(current.cpp) : '—'} each${comparison}.`;
}

export const GLOSSARY: [string, string][] = [
  ['Spend', 'What Meta charged for the ads.'],
  ['Results', 'What the campaign was set to get: a message started, a form lead, a video watched or a post engagement.'],
  ['Cost per result', 'Spend ÷ results. The main number to watch; lower is better.'],
  ['Impressions', 'How many times the ads were shown (one person can count several times).'],
  ['Reach', 'How many Meta accounts saw the ads at least once.'],
  ['Link clicks', 'Clicks that left Facebook/Instagram to the page or chat.'],
  ['Link CTR', 'Link clicks ÷ impressions. Around 1% is typical for real estate.'],
  ['CPM', 'Cost per 1,000 impressions — how expensive it is to be seen.'],
  ['Prior period', 'The same number of days immediately before the selected period.'],
];
