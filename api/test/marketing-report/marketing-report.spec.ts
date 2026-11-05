import * as fs from 'fs';
import * as path from 'path';
import {
  AdDayRow, AdInfo, AdLevelRow, LeadRow,
  adGroup, adInsight, adRows, alerts, byCampaign, byGoal, costPerFbRealLead, dayByDay, daysBetween,
  leadTotals, leadsByPlatform, leadsByProject, priorRange, rangeFor, resultBucket, summarySentence,
  totals,
} from '../../../web/src/utils/marketingReport';

/**
 * Marketing Report — the arithmetic (owner, 2026-10-27: "สร้างหัวข้อใหม่ ... marketing report").
 *
 * The page is a rebuild of an existing dashboard, so the first thing anybody will do is check a
 * number here against a number there. These assertions pin the rules that decide those numbers,
 * worked by hand, including the two that are odd on purpose: the carried-over `leads` double count
 * and periods that end on the day BEFORE the anchor.
 *
 * Importing the web util from an api spec follows `api/test/deals/budget-bands-web.spec.ts`: one
 * copy of a rule, tested where the suite runs.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);

const row = (over: Partial<AdDayRow> = {}): AdDayRow => ({
  account: 'GTG', campaign: 'C', campaignId: '1', date: '2026-10-01',
  status: 'ACTIVE', resultType: 'actions:leadgen.other',
  spend: 0, impressions: 0, reach: 0, clicks: 0, linkClicks: 0, results: 0, leads: 0,
  ...over,
});

describe('what a period means', () => {
  const anchor = '2026-10-23';

  it('rolling presets end the day BEFORE the anchor — a day still being spent is not a comparison', () => {
    expect(rangeFor('7', anchor)).toEqual({ from: '2026-10-16', to: '2026-10-22' });
    expect(rangeFor('30', anchor)).toEqual({ from: '2026-09-23', to: '2026-10-22' });
    expect(daysBetween('2026-10-16', '2026-10-22')).toBe(7);
  });

  it('today and yesterday are single days', () => {
    expect(rangeFor('today', anchor)).toEqual({ from: '2026-10-23', to: '2026-10-23' });
    expect(rangeFor('yesterday', anchor)).toEqual({ from: '2026-10-22', to: '2026-10-22' });
  });

  it('this month runs to the anchor; last month is the whole previous month', () => {
    expect(rangeFor('mtd', anchor)).toEqual({ from: '2026-10-01', to: '2026-10-23' });
    expect(rangeFor('lastm', anchor)).toEqual({ from: '2026-09-01', to: '2026-09-30' });
  });

  it('last month handles a January anchor without walking into the wrong year', () => {
    expect(rangeFor('lastm', '2027-01-09')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('all time is the span of the data it is given, not a guess', () => {
    expect(rangeFor('all', anchor, ['2026-08-02', '2026-06-26', '2026-10-23']))
      .toEqual({ from: '2026-06-26', to: '2026-10-23' });
  });

  it('the prior period is the same length, immediately before, and never overlaps', () => {
    const current = { from: '2026-10-16', to: '2026-10-22' };
    const prior = priorRange(current);
    expect(prior).toEqual({ from: '2026-10-09', to: '2026-10-15' });
    expect(daysBetween(prior.from, prior.to)).toBe(daysBetween(current.from, current.to));
    expect(prior.to < current.from).toBe(true);
  });
});

describe('result types fold into the five groups the report talks about', () => {
  it.each([
    ['actions:onsite_conversion.messaging_conversation_started_7d', 'rt_msg'],
    ['actions:leadgen.other', 'rt_lead'],
    ['actions:onsite_conversion.lead_grouped', 'rt_lead'],
    ['video_thruplay_watched_actions', 'rt_thru'],
    ['actions:post_engagement', 'rt_eng'],
    ['actions:post_interaction_gross', 'rt_eng'],
    ['reach', 'rt_other'],
    ['mixed', 'rt_other'],
    ['', 'rt_other'],
  ])('%s → %s', (input, expected) => {
    expect(resultBucket(input)).toBe(expected);
  });
});

describe('totals, worked by hand', () => {
  it('adds the plain columns and counts distinct days and campaigns', () => {
    const t = totals([
      row({ date: '2026-10-01', campaignId: '1', spend: 100, impressions: 1000, reach: 900, linkClicks: 20, results: 4 }),
      row({ date: '2026-10-01', campaignId: '2', spend: 50, impressions: 500, reach: 400, linkClicks: 5, results: 1 }),
      row({ date: '2026-10-02', campaignId: '1', spend: 50, impressions: 500, reach: 450, linkClicks: 5, results: 0 }),
    ]);
    expect(t.spend).toBe(200);
    expect(t.impressions).toBe(2000);
    expect(t.results).toBe(5);
    expect(t.days).toBe(2);
    expect(t.campaigns).toBe(2);
    expect(t.ctr).toBeCloseTo(1.5, 10);      // 30/2000
    expect(t.cpm).toBeCloseTo(100, 10);      // 1000*200/2000
    expect(t.cpr).toBeCloseTo(40, 10);       // 200/5
  });

  it('the same campaign id under two accounts counts as two campaigns', () => {
    expect(totals([
      row({ account: 'GTG', campaignId: '7' }),
      row({ account: 'Harmonia', campaignId: '7' }),
    ]).campaigns).toBe(2);
  });

  it('message goals feed msgs, lead goals feed leads, and primary is the two together', () => {
    const t = totals([
      row({ resultType: 'actions:onsite_conversion.messaging_conversation_started_7d', results: 6, spend: 600 }),
      row({ resultType: 'actions:leadgen.other', results: 4, spend: 400 }),
    ]);
    expect(t.msgs).toBe(6);
    expect(t.leads).toBe(4);
    expect(t.primary).toBe(10);
    expect(t.cpp).toBeCloseTo(100, 10);
  });

  it('REPRODUCES the source double count: a message row with its own leads column counts twice', () => {
    // Deliberate. The number on the wall has always meant this; see the note in totals().
    // If it should change it changes in both reports, together, on purpose.
    const t = totals([
      row({ resultType: 'actions:onsite_conversion.messaging_conversation_started_7d', results: 3, leads: 2, spend: 300 }),
    ]);
    expect(t.msgs).toBe(3);
    expect(t.leads).toBe(2);
    expect(t.primary).toBe(5);
  });

  /**
   * This used to assert `[0, 0, 0, 0, 0]`, and zero was the wrong answer.
   *
   * It satisfied the thing the test was named for — nothing here produces NaN or Infinity — while
   * telling the reader of the page that a period with no results cost ฿0.00 per result. The owner's
   * Command Center spec settles it (§7, §19): a zero denominator is N/A, and missing data does not
   * become zero. `null` is how that reaches the screen as a dash.
   */
  it('a zero denominator is null — not zero, which would read as free', () => {
    const t = totals([]);
    expect([t.ctr, t.cpm, t.cpc, t.cpr, t.cpp, t.cpl]).toEqual([null, null, null, null, null, null]);
  });

  it('and spend with nothing to show for it still has no cost per result', () => {
    const t = totals([row({ spend: 500, impressions: 0, linkClicks: 0, results: 0 })]);
    expect(t.spend).toBe(500);
    expect(t.cpr).toBeNull();
    expect(t.cpc).toBeNull();
    expect(t.cpm).toBeNull();
  });

  it('CPC is spend over LINK clicks, not over all clicks', () => {
    const t = totals([row({ spend: 300, clicks: 60, linkClicks: 20 })]);
    expect(t.cpc).toBe(15);
  });

  it('reach is the days added up, and says so unless the period is one day', () => {
    const oneDay = totals([row({ date: '2026-10-01', reach: 400 })]);
    expect([oneDay.reachSum, oneDay.reachIsUnique]).toEqual([400, true]);

    // Two days of 400 is NOT 800 people — it is at most 800 and at least 400. The field name and
    // this flag are what stop the page calling it "Reach" (spec §7).
    const twoDays = totals([row({ date: '2026-10-01', reach: 400 }), row({ date: '2026-10-02', reach: 400 })]);
    expect([twoDays.reachSum, twoDays.reachIsUnique]).toEqual([800, false]);
  });
});

describe('breakdowns', () => {
  it('day by day keeps empty days — a gap in the chart is a fact, not a missing row', () => {
    const points = dayByDay(
      [row({ date: '2026-10-01', spend: 100, results: 2 }), row({ date: '2026-10-03', spend: 50, results: 0 })],
      { from: '2026-10-01', to: '2026-10-03' },
      ['GTG'],
    );
    expect(points.map((p) => p.date)).toEqual(['2026-10-01', '2026-10-02', '2026-10-03']);
    expect(points[1].spend).toBe(0);
    expect(points[0].cpr).toBe(50);
    expect(points[1].cpr).toBeNull();   // null, not 0 — "no spend" is not "free"
    expect(points[2].cpr).toBeNull();   // spent, no results: no cost PER RESULT exists
  });

  it('a campaign takes its status and goal from its LAST day in the range, not its first', () => {
    const [c] = byCampaign([
      row({ date: '2026-10-01', status: 'ACTIVE', spend: 10 }),
      row({ date: '2026-10-05', status: 'PAUSED', spend: 10 }),
    ]);
    expect(c.status).toBe('PAUSED');
    expect(c.last).toBe('2026-10-05');
  });

  it('goals are ordered by spend and their shares add to 100', () => {
    const goals = byGoal([
      row({ resultType: 'actions:post_engagement', spend: 250, results: 500 }),
      row({ resultType: 'actions:leadgen.other', spend: 750, results: 5 }),
    ]);
    expect(goals.map((g) => g.key)).toEqual(['rt_lead', 'rt_eng']);
    expect(goals.reduce((s, g) => s + g.share, 0)).toBeCloseTo(100, 6);
  });
});

describe('which panel an ad lands in', () => {
  it.each([
    ['ACTIVE', 'on'],
    ['PENDING_REVIEW', 'warn'],
    ['WITH_ISSUES', 'warn'],
    ['DISAPPROVED', 'warn'],
    ['IN_PROCESS', 'warn'],
    ['PAUSED', 'off'],
    ['ADSET_PAUSED', 'off'],
    ['CAMPAIGN_PAUSED', 'off'],
    ['', 'off'],
  ])('%s → %s', (status, group) => {
    expect(adGroup(status)).toBe(group);
  });

  const adRow = (over: Partial<AdLevelRow> = {}): AdLevelRow => ({
    ...row(), adId: 'a1', ad: 'Ad One', adset: 'Set', ...over,
  });
  const info = (over: Partial<AdInfo> = {}): AdInfo => ({
    account: 'GTG', ad: 'Ad One', adset: 'Set', campaign: 'C',
    kind: 'PHOTO', resultType: 'actions:leadgen.other', status: 'ACTIVE',
    first: '2026-10-01', last: '2026-10-05', ...over,
  });

  it('an ad Meta still calls ACTIVE but which stopped spending days ago is shown as paused', () => {
    // Meta leaves an ad ACTIVE when its ad SET stops; believing the field puts dead ads in "running now"
    const [a] = adRows([adRow({ date: '2026-10-05', spend: 10 })], { a1: info() }, { from: '2026-10-01', to: '2026-10-23' }, '2026-10-23');
    expect(a.status).toBe('PAUSED');
    expect(a.group).toBe('off');
  });

  it('but one that spent yesterday stays in running now', () => {
    const [a] = adRows([adRow({ date: '2026-10-22', spend: 10 })], { a1: info() }, { from: '2026-10-01', to: '2026-10-23' }, '2026-10-23');
    expect(a.group).toBe('on');
  });

  it('an ad switched on inside the period with no spend at all is still listed, tagged as pending', () => {
    const rows = adRows([], { a9: info({ first: '2026-10-20', last: null }) }, { from: '2026-10-01', to: '2026-10-23' }, '2026-10-23');
    expect(rows).toHaveLength(1);
    expect(rows[0].pending).toBe(true);
    expect(rows[0].group).toBe('on');
    expect(adInsight(rows[0])[1]).toMatch(/no spend recorded yet/);
  });

  it('and an old never-run ad does not reappear in every period', () => {
    expect(adRows([], { a9: info({ first: '2026-07-01', last: null }) }, { from: '2026-10-01', to: '2026-10-23' }, '2026-10-23')).toHaveLength(0);
  });
});

describe('the sentence under an ad says what to do about it', () => {
  const base = { impressions: 10_000, ctr: 1, resultType: 'actions:leadgen.other', pending: false };

  it('spent real money and got nothing → pause it', () => {
    expect(adInsight({ ...base, spend: 500, results: 0, cpr: 0 })).toEqual(['bad', expect.stringContaining('no results')]);
  });

  it('spent almost nothing and got nothing → no verdict, just the figures', () => {
    expect(adInsight({ ...base, spend: 50, results: 0, cpr: 0 })[0]).toBe('');
  });

  it('clicks but no conversions → names the likely cause', () => {
    expect(adInsight({ ...base, ctr: 3, spend: 900, results: 3, cpr: 300 })).toEqual(['bad', expect.stringContaining('drop off')]);
  });

  it('comfortably under the guide → keep it running', () => {
    expect(adInsight({ ...base, spend: 200, results: 5, cpr: 40 })).toEqual(['good', expect.stringContaining('Keep it running')]);
  });

  it('over the guide → quotes the guide it is over', () => {
    expect(adInsight({ ...base, spend: 900, results: 3, cpr: 300 })).toEqual(['bad', expect.stringContaining('฿150 guide')]);
  });

  it('a video goal has no guide rail, so it is never called expensive', () => {
    expect(adInsight({ ...base, resultType: 'video_thruplay_watched_actions', spend: 900, results: 300, cpr: 3 })[0]).toBe('');
  });
});

describe('alerts', () => {
  const accounts = [{ key: 'GTG', label: 'GTG marketing 2021', color: '#1E3A8A' }];

  it('flags a campaign that spent real money for nothing', () => {
    const rows = [row({ spend: 400, results: 0 })];
    expect(alerts(rows, byCampaign(rows), accounts, '2026-10-01').map((a) => a.title))
      .toContain('Spending with no results');
  });

  it('flags results priced above the guide, and quotes both numbers', () => {
    const rows = [row({ spend: 900, results: 3, resultType: 'actions:leadgen.other' })];
    const found = alerts(rows, byCampaign(rows), accounts, '2026-10-01').find((a) => a.title === 'Expensive results');
    expect(found?.message).toMatch(/฿300\.00 per result/);
    expect(found?.message).toMatch(/฿150 guide/);
  });

  it('flags an account whose campaigns are Running but spent nothing on the last day of data', () => {
    const rows = [
      row({ date: '2026-10-01', status: 'ACTIVE', spend: 100 }),
      row({ date: '2026-10-04', status: 'ACTIVE', spend: 100 }),
    ];
    expect(alerts(rows, byCampaign(rows), accounts, '2026-10-06').map((a) => a.title))
      .toContain('GTG marketing 2021 went dark');
  });

  it('says so plainly when nothing is wrong', () => {
    const rows = [row({ spend: 100, results: 10, resultType: 'actions:leadgen.other' })];
    expect(alerts(rows, byCampaign(rows), accounts, '2026-10-01')).toEqual([
      { tone: 'good', title: 'All clear', message: expect.any(String) },
    ]);
  });

  it('says nothing at all when there is no data, rather than All clear', () => {
    expect(alerts([], [], accounts, '2026-10-01')).toEqual([]);
  });

  it('never floods the page', () => {
    const rows = Array.from({ length: 30 }, (_, i) => row({ campaignId: String(i), spend: 400, results: 0 }));
    expect(alerts(rows, byCampaign(rows), accounts, '2026-10-01').length).toBeLessThanOrEqual(5);
  });
});

describe('the leads register', () => {
  const lead = (over: Partial<LeadRow> = {}): LeadRow => ({
    date: '2026-10-01', platform: 'Facebook', project: 'Harmonia', lang: 'Thai', nat: 'Thai',
    type: 'Project information', status: '', closed: '', called: 'No', quality: 'real', ...over,
  });

  /**
   * These used to be driven by the register's pre-computed `quality` column. They are driven by
   * `type` and `status` now, because that is what the owner's spec classifies from (§8) and it is
   * the only thing a sheet import will have. `marketing-lead-rules.spec.ts` holds the rule itself,
   * including the check that it reproduces the old column exactly; these keep testing the counting.
   */
  it('splits real, spam, other and unclassified — four buckets, not three', () => {
    const t = leadTotals([
      lead({ type: 'Buy' }),                            // real
      lead({ type: 'No reply' }),                       // spam
      lead({ type: 'Job Application' }),                // other
      lead({ type: '' }),                               // unclassified
    ]);
    expect(t).toEqual({ all: 4, real: 1, spam: 1, other: 1, unknown: 1, fbReal: 1 });
  });

  it('Facebook real leads means both at once', () => {
    const t = leadTotals([
      lead({ platform: 'Facebook', type: 'Buy' }),
      lead({ platform: 'Facebook', type: 'No reply' }),
      lead({ platform: 'Line', type: 'Buy' }),
    ]);
    expect(t.real).toBe(2);
    expect(t.fbReal).toBe(1);
  });

  it('groups by project, busiest first, and names the blanks', () => {
    const rows = leadsByProject([lead({ project: 'A' }), lead({ project: 'B' }), lead({ project: 'B' }), lead({ project: '' })]);
    expect(rows.map((r) => r.project)).toEqual(['B', 'A', '(not stated)']);
    expect(rows[0].all).toBe(2);
  });

  it('platform shares add to 100', () => {
    const rows = leadsByPlatform([lead({ platform: 'Facebook' }), lead({ platform: 'Facebook' }), lead({ platform: 'Line' })]);
    expect(rows.reduce((s, r) => s + r.share, 0)).toBeCloseTo(100, 6);
  });

  it('cost per Facebook real lead is all spend over Facebook real leads, or nothing', () => {
    expect(costPerFbRealLead(1000, 4)).toBe(250);
    expect(costPerFbRealLead(1000, 0)).toBeNull();
  });
});

describe('the sentence at the top', () => {
  const t = (spend: number, results: number, cpp: number) => ({ ...totals([]), spend, campaigns: 2, primary: results, cpp });

  it('reads as a sentence and compares against the period before', () => {
    expect(summarySentence(t(10_000, 50, 200), t(8_000, 50, 160)))
      .toBe('In this period you spent ฿10,000 across 2 campaigns and got 50 enquiries (messages + form leads) at ฿200.00 each — 25% more expensive than the period before.');
  });

  it('calls a small move about the same rather than inventing a trend', () => {
    expect(summarySentence(t(10_000, 50, 202), t(10_000, 50, 200))).toMatch(/about the same cost/);
  });

  it('says nothing about a comparison when there is no prior period', () => {
    expect(summarySentence(t(10_000, 50, 200), totals([]))).toMatch(/each\.$/);
  });

  it('counts one campaign as a campaign', () => {
    expect(summarySentence({ ...totals([]), spend: 1, campaigns: 1, primary: 1, cpp: 1 }, totals([])))
      .toMatch(/across 1 campaign and/);
  });
});

describe('the committed snapshot', () => {
  const snapPath = repo('api', 'src', 'marketing-report', 'ads-snapshot.json');
  const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));

  it('is there, and says what it is and when it was taken', () => {
    expect(snap.source).toMatch(/snapshot/i);
    expect(snap.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(snap.currency).toBe('THB');
  });

  it('carries the rows the page needs, and the figure a reader would check first', () => {
    expect(snap.campaignDays).toHaveLength(535);
    expect(snap.adDays).toHaveLength(348);
    expect(snap.leads).toHaveLength(1575);
    expect(Object.keys(snap.ads)).toHaveLength(40);
    const spend = snap.campaignDays.reduce((s: number, r: AdDayRow) => s + r.spend, 0);
    expect(spend).toBeCloseTo(295_967.36, 2);
  });

  it('declares the span its rows actually cover', () => {
    const dates = snap.campaignDays.map((r: AdDayRow) => r.date).sort();
    expect(snap.dataFrom).toBe(dates[0]);
    expect(snap.dataThrough).toBe(dates[dates.length - 1]);
  });

  it('has a usable date and a finite spend on every row', () => {
    for (const r of [...snap.campaignDays, ...snap.adDays] as AdDayRow[]) {
      expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isFinite(r.spend)).toBe(true);
    }
    for (const l of snap.leads as LeadRow[]) expect(l.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('carries no creative image paths — they point into the source dashboard and would 404 here', () => {
    expect(JSON.stringify(snap)).not.toMatch(/_blob/);
  });
});

describe('the page is honest about where the figures come from', () => {
  const PAGE = fs.readFileSync(repo('web', 'src', 'pages', 'MarketingReportPage.tsx'), 'utf8');
  const SERVICE = fs.readFileSync(repo('api', 'src', 'marketing-report', 'marketing-report.service.ts'), 'utf8');
  const CONTROLLER = fs.readFileSync(repo('api', 'src', 'marketing-report', 'marketing-report.controller.ts'), 'utf8');

  it('the page says it is a snapshot, on the page and not only in a comment', () => {
    expect(PAGE).toMatch(/<AlertTitle>These figures are a snapshot<\/AlertTitle>/);
    expect(PAGE).toMatch(/capturedAt/);
  });

  it('and says which day the periods are counted back from', () => {
    expect(PAGE).toMatch(/the last day of data/);
  });

  it('the service records what making it live would take, where the next person will look', () => {
    expect(SERVICE).toMatch(/Meta Marketing API/);
    expect(SERVICE).toMatch(/snapshot\(\) is the seam|`snapshot\(\)` is the seam/);
  });

  it('spend figures are not open to every role, or to agency users at all', () => {
    // marketing was added on the owner's instruction (2026-10-30) — it is their report. The point
    // of this assertion is that the list is still a LIST, and that agency users are fenced out by
    // the guard whatever their role says.
    expect(CONTROLLER).toMatch(/@Roles\('admin', 'super_admin', 'manager', 'marketing'\)/);
    expect(CONTROLLER).not.toMatch(/'sales'|'staff'|'agency_user'|'read_only'/);
    expect(CONTROLLER).toMatch(/UseGuards\(JwtAuthGuard, InternalOnlyGuard\)/);
  });
});
