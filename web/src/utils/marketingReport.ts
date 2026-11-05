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
 *
 * ── Where that premise now has an exception (owner, 5 Nov 2026) ──────────────────────────────────
 *
 * The owner supplied a written specification for the GTG Command Center, and it states measurement
 * rules of its own. Where it does, **the specification wins over the source dashboard's behaviour**,
 * because the owner wrote it after seeing both. Four rules changed here, and each one changed a
 * figure a reader could act on:
 *
 *   1. **A zero denominator returns `null`, not `0`** (spec §7, §19: "Return N/A when the
 *      denominator is zero or required data is missing", "Missing data does not become zero").
 *      `cpp` of `฿0.00` reads as free and means unmeasurable. The rule used to live at the call
 *      sites — ten of them, six of which applied it and four of which forgot — so it moved into
 *      `totals()`, where forgetting it is no longer possible.
 *   2. **Daily reach is not summed into period reach** (spec §7: "Do not sum daily reach into
 *      period unique reach"). Meta reports reach per day as unique-per-day; adding the days counts
 *      a person once per day they were shown an ad. The field is now named `reachSum` and labelled
 *      as the added-up figure it is. Period-unique reach needs a period-level call to Meta, which
 *      is a credential away, so it is not offered rather than faked.
 *   3. **CPC exists** (spec §7). Spend ÷ link clicks was the one listed metric with no field.
 *   4. **A lead with no type is `unknown`, not `other`** (spec §3, §8). The register's own column
 *      already carried `unknown`; `leadQuality()` folded it into `other` on the way through, so
 *      the number the spec asks for by name could not be shown.
 *
 * `classifyLead()` implements the spec's precedence from the raw columns rather than trusting the
 * register's pre-computed `quality`. That is safe because it was checked: the rule reproduces that
 * column on **1,575 of 1,575** rows of the committed snapshot, and the test holds it to that.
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
  /*
   * A non-finite shift, or an unparseable date, leaves `d` invalid — and `toISOString()` on an
   * invalid Date does not return a sentinel, it THROWS `RangeError: Invalid time value`. Thrown
   * from inside a render that is exactly a blank page.
   *
   * It was reachable: see the guard in `rangeFor`, which used to hand `parseInt('custom')` straight
   * to this function. Returning the input unchanged keeps a bad argument from taking the page down
   * with it; the caller that passed it is the thing to fix, and it is fixed.
   */
  if (!Number.isFinite(n) || Number.isNaN(d.getTime())) return iso;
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

/** What the page opens on, and what an incomplete custom range falls back to. */
export const DEFAULT_PRESET: Preset = '30';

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
  /*
   * ── 'custom' crashed the page (found 5 Nov 2026, pre-existing) ─────────────────────────────────
   *
   * Everything below assumes the preset NAMES A NUMBER OF DAYS — '7', '14', '30'. 'custom' does
   * not, and it reached here: the page sets `preset` to 'custom' on the first keystroke in either
   * date field, then asks for a range while the other field is still empty, because its own
   * shortcut is `preset === 'custom' && custom.from && custom.to`. So `parseInt('custom', 10)` was
   * NaN, `addDays(end, NaN)` produced an invalid Date, and `toISOString()` threw inside the render.
   *
   * The whole report went blank on one click into the From field — the first click of picking a
   * custom period, which is the only reason those fields exist. Nothing logged it: a thrown render
   * leaves an empty root and a user with no error message.
   *
   * A half-finished custom range has no window of its own, so it falls back to the page's own
   * default rather than inventing one, and the fields keep working as the user fills them in.
   */
  const n = parseInt(preset, 10);
  if (!Number.isFinite(n)) return rangeFor(DEFAULT_PRESET, anchor, allDates);
  const end = addDays(anchor, -1);
  return { from: addDays(end, -(n - 1)), to: end };
}

/** The same number of days immediately before the range. The glossary calls this "Prior period". */
export function priorRange(range: DateRange): DateRange {
  const n = daysBetween(range.from, range.to);
  return { from: addDays(range.from, -n), to: addDays(range.from, -1) };
}

/**
 * The day inside this range that is not over yet, or null when the range is wholly in the past.
 *
 * The spec forbids two things that follow from not knowing this (§13, §19): presenting a current-day
 * figure without saying it is partial, and comparing a partial day against a whole one as though
 * they were equivalent. Both are easy to do by accident here, because the report's periods hang off
 * the last day of DATA rather than today — so the snapshot never touches today and the fault only
 * appears once the Meta sync is live and somebody picks "Today" or "This month".
 *
 * `today` is a parameter, not `new Date()`: this file does not read the clock (see the header), and
 * the caller already has `businessToday()`, which is Bangkok's day and not the laptop's.
 */
export const partialDay = (range: DateRange, today: string): string | null =>
  range.from <= today && today <= range.to ? today : null;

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

/**
 * Every metric the spec lists, with `null` meaning "not measurable from this data".
 *
 * The nullable fields are nullable for one reason only — a zero denominator. `null` is not
 * "missing"; it is "the question has no answer for this period", which is a different statement
 * from zero and the spec requires the page to make it (§19: "Division by zero returns N/A").
 */
export interface Totals {
  spend: number;
  impressions: number;
  /**
   * Each day's reach, added up — **not** the number of people reached in the period.
   *
   * Meta reports reach as unique viewers *per day*, so somebody shown an ad on Monday and Tuesday
   * is in both days' figures and is counted twice here. The name says `Sum` so that no caller can
   * quietly present it as unique period reach (spec §7). When the period is a single day the sum
   * and the unique figure are the same number; `reachIsUnique` says when that holds.
   */
  reachSum: number;
  /** True only when the rows cover one day, which is the one case where `reachSum` IS unique reach. */
  reachIsUnique: boolean;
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
  /** Link clicks ÷ impressions × 100, or null with no impressions. */
  ctr: number | null;
  /** Spend ÷ impressions × 1,000, or null with no impressions. */
  cpm: number | null;
  /** Spend ÷ link clicks, or null with no link clicks (spec §7). */
  cpc: number | null;
  /** Cost per enquiry: spend ÷ primary. The headline number. Null when there were no enquiries. */
  cpp: number | null;
  /** Cost per result of any kind, or null with no results. */
  cpr: number | null;
  /** Cost per form lead, or null with no form leads. */
  cpl: number | null;
}

/**
 * The spec's zero-denominator rule, in one expression.
 *
 * Everything nullable in `Totals` goes through this, so "a zero denominator means N/A" is a single
 * line of code rather than a convention each call site has to remember.
 */
export const ratio = (numerator: number, denominator: number): number | null =>
  denominator > 0 ? numerator / denominator : null;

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
    spend, impressions, clicks, linkClicks, results, msgs, leads, primary,
    reachSum: reach,
    reachIsUnique: days.size === 1,
    days: days.size,
    campaigns: campaigns.size,
    ctr: ratio(100 * linkClicks, impressions),
    cpm: ratio(1000 * spend, impressions),
    cpc: ratio(spend, linkClicks),
    cpp: ratio(spend, primary),
    cpr: ratio(spend, results),
    cpl: ratio(spend, leads),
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
        // `t.cpr` is already null when there were no results — the rule lives in `totals()` now.
        key, label, spend: t.spend, results: t.results,
        cpr: t.cpr, days: t.days,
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
      cpr: ratio(o.spend, o.results), days: 0,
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

/**
 * Sort rows by one column, with "no answer" always at the bottom.
 *
 * Extracted from the Campaigns table the day the cost metrics became nullable, because that change
 * broke the comparator silently and `tsc` had nothing to say about it. The old one took its numeric
 * branch only when BOTH values were numbers, so a single row with no cost per result sent that pair
 * through `String(a).localeCompare(String(b))` — where "10" precedes "9" and `''` precedes
 * everything. Worse than the wrong order: mixing a numeric and a lexical branch inside one sort
 * makes the comparator inconsistent, and an inconsistent comparator does not give a wrong order, it
 * gives an arbitrary one that can differ between browsers.
 *
 * A figure that cannot be worked out is not "lowest" — it is not on the scale at all — so it goes
 * last whichever way the column is pointing. Only the rows that HAVE a value reverse.
 */
export function sortRows<T>(rows: T[], key: keyof T, asc: boolean): T[] {
  const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
  return [...rows].sort((a, b) => {
    const av = a[key];
    const bv = b[key];
    const an = num(av);
    const bn = num(bv);
    if (an === null && bn === null) {
      const cmp = String(av ?? '').localeCompare(String(bv ?? ''));
      return asc ? cmp : -cmp;
    }
    if (an === null) return 1;
    if (bn === null) return -1;
    return asc ? an - bn : bn - an;
  });
}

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

/**
 * What a figure with no answer looks like (spec §2: "Use — / Data unavailable").
 *
 * One character, and one place that decides it. `money(null)` and `percent(null)` are the only way
 * a nullable metric should reach a screen: a call site that writes `thb2(x)` on a `number | null`
 * no longer compiles, which is the reason the nullable types are worth their cost.
 */
export const DASH = '—';
export const money = (v: number | null | undefined) => (v == null ? DASH : thb2(v));
export const percent = (v: number | null | undefined) => (v == null ? DASH : pct(v));

/** The sentence under an ad: what its numbers say, and what to do about it. */
export function adInsight(row: Pick<AdRow, 'results' | 'spend' | 'impressions' | 'ctr' | 'cpr' | 'resultType' | 'pending'> & { last?: string }): [Tone, string] {
  if (row.pending) {
    return ['', `Created ${row.last || 'recently'}. Approved and switched on — no spend recorded yet. Figures appear after the first delivery day.`];
  }
  const bucket = resultBucket(row.resultType);
  const guide = GUIDE[bucket];
  const goal = RESULT_LABELS[bucket].toLowerCase();
  // A null cpr or ctr cannot be above or below anything. Spelling that out keeps the comparisons
  // honest instead of leaning on `null > 250` evaluating to false by coercion.
  const { cpr, ctr } = row;
  if (row.results === 0 && row.spend >= 300) {
    return ['bad', `Spent ${thb(row.spend)} and ${int(row.impressions)} views, but no results. Pause it or change the creative.`];
  }
  if (guide && cpr != null && ctr != null && row.results > 0 && ctr >= 2 && cpr > guide) {
    return ['bad', `Many clicks (CTR ${pct(ctr)}, ${int(row.impressions)} views) but only ${int(row.results)} ${goal}. Possible cause — people drop off in the form or chat.`];
  }
  if (guide && cpr != null && row.results >= 3 && cpr < guide * 0.6) {
    return ['good', `Good value: ${int(row.results)} results at ${thb2(cpr)} each. Keep it running.`];
  }
  if (guide && cpr != null && row.results >= 3 && cpr > guide) {
    return ['bad', `Paying ${thb2(cpr)} per result, above the ${thb(guide)} guide. Review the audience or offer.`];
  }
  return ['', `${int(row.results)} results at ${money(cpr)} each · CTR ${percent(ctr)} · ${int(row.impressions)} views.`];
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
    if (guide && c.cpr != null && c.results >= 3 && c.cpr > guide) {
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

export type LeadQuality = 'real' | 'spam' | 'other' | 'unknown';

const norm = (v?: string | null) => String(v ?? '').trim().toLowerCase();

/**
 * Lead types that are a contact but not an enquiry about property (spec §8, OTHER).
 *
 * `contact after-sales sevice` is in the list twice, spelled both ways, because the register
 * contains the typo and the spec names both spellings. Normalising the typo away would be a
 * silent edit of somebody else's data; matching it is cheaper and it cannot be wrong.
 */
const OTHER_TYPES = new Set([
  'test',
  'juristic/hr office',
  'selling products and services',
  'job application',
  'contact after-sales sevice',
  'contact after-sales service',
]);

/** Lead types that are not a person wanting anything (spec §8, SPAM). */
const SPAM_TYPES = new Set(['spam and accidental registration', 'no reply']);

/** A status that makes a row spam whatever its type says (spec §8, SPAM). */
const SPAM_STATUS = 'closed (not a lead)';

/**
 * The owner's classification rule, in the owner's precedence: OTHER, then SPAM, then REAL, then
 * UNKNOWN (spec §8).
 *
 * **The order is the rule.** `Job Application` with status `Closed (not a lead)` is OTHER, because
 * OTHER is tested first; swap the first two tests and it becomes SPAM. Both are defensible and
 * only one is what the owner wrote, which is exactly why there is a test for the order itself.
 *
 * It reads the raw `type` and `status` columns rather than the register's pre-computed `quality`,
 * so the same rule will classify rows that arrive from a sheet import with no such column. That is
 * safe because it was measured, not assumed: it agrees with the register's own column on 1,575 of
 * 1,575 snapshot rows (`marketing-lead-rules.spec.ts`).
 *
 * "Real" means *classified real by this rule* — it is a business classification, not a verified
 * buyer, and the page says so where it shows the number.
 */
export function classifyLead(row: Pick<LeadRow, 'type' | 'status'>): LeadQuality {
  const type = norm(row.type);
  if (OTHER_TYPES.has(type)) return 'other';
  if (SPAM_TYPES.has(type) || norm(row.status) === SPAM_STATUS) return 'spam';
  if (type) return 'real';
  return 'unknown';
}

/** @deprecated kept as the name the page already calls; `classifyLead` is the rule. */
export const leadQuality = (row: LeadRow): LeadQuality => classifyLead(row);

/**
 * The spec's project aliases (§8). Anything not listed is kept as written — "Retain other projects
 * without inventing mappings", which is why there is no fuzzy matching here.
 *
 * Every alias is a no-op on today's snapshot: the register already spells all ten of its projects
 * canonically. They are here for the sheet import that has not happened yet, where `MGB` and
 * `LoveIt` are what people actually type, and a test pins the no-op so that a future change to
 * this table cannot quietly re-bucket history.
 */
const PROJECT_ALIASES = new Map<string, string>([
  ['love it', 'Love it'],
  ['loveit', 'Love it'],
  ['marina golden bay', 'Marina Golden Bay'],
  ['mgb', 'Marina Golden Bay'],
  ['harmonia', 'Harmonia'],
  ['harmonia city garden', 'Harmonia'],
  ['global top group', 'Global Top Group'],
  ['gtg', 'Global Top Group'],
]);

export function normalizeProject(project?: string | null): string {
  const raw = String(project ?? '').trim();
  return PROJECT_ALIASES.get(raw.toLowerCase()) ?? raw;
}

export interface LeadTotals {
  all: number;
  real: number;
  spam: number;
  other: number;
  /** Rows the register left with no lead type. The spec asks for this number by name (§3). */
  unknown: number;
  fbReal: number;
}

export function leadTotals(leads: LeadRow[]): LeadTotals {
  const t: LeadTotals = { all: 0, real: 0, spam: 0, other: 0, unknown: 0, fbReal: 0 };
  for (const l of leads) {
    t.all += 1;
    const q = classifyLead(l);
    t[q] += 1;
    if (q === 'real' && l.platform === 'Facebook') t.fbReal += 1;
  }
  return t;
}

export interface LeadProjectRow extends LeadTotals { project: string }

export function leadsByProject(leads: LeadRow[]): LeadProjectRow[] {
  const by = new Map<string, LeadRow[]>();
  for (const l of leads) {
    const key = normalizeProject(l.project) || '(not stated)';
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
      real: rows.filter((r) => classifyLead(r) === 'real').length,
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
    + `${money(current.cpp)} each${comparison}.`;
}

export const GLOSSARY: [string, string][] = [
  ['Spend', 'What Meta charged for the ads.'],
  ['Results', 'What the campaign was set to get: a message started, a form lead, a video watched or a post engagement.'],
  ['Cost per result', 'Spend ÷ results. The main number to watch; lower is better.'],
  ['Impressions', 'How many times the ads were shown (one person can count several times).'],
  ['Reach (daily total)', 'Each day\'s unique viewers added together. Somebody shown an ad on three '
    + 'days counts three times, so this is larger than the number of people reached. Meta can give '
    + 'the unique figure for a whole period, but only over its API — so it is not shown rather than '
    + 'guessed. On a single-day period the two are the same number.'],
  ['Link clicks', 'Clicks that left Facebook/Instagram to the page or chat.'],
  ['Link CTR', 'Link clicks ÷ impressions. Around 1% is typical for real estate.'],
  ['CPC', 'Spend ÷ link clicks — what one click out to the page or chat cost.'],
  ['CPM', 'Cost per 1,000 impressions — how expensive it is to be seen.'],
  ['Real / spam / other / unknown', 'A business classification of the leads register, by lead type '
    + 'and status, applied in that order: other (HR, vendors, job applications, after-sales), then '
    + 'spam (accidental registration, no reply, or closed as not a lead), then real, then unknown '
    + 'for a row with no lead type at all. "Real" means classified real by this rule — not a '
    + 'verified buyer.'],
  ['— (dash)', 'The figure cannot be worked out from this period\'s data: a cost with nothing to '
    + 'divide by, or a metric the source does not report. It does not mean zero.'],
  ['Prior period', 'The same number of days immediately before the selected period.'],
];
