import { readFileSync } from 'fs';
import { join } from 'path';
import { AGENCY_CHARTS } from '../../src/intelligence/intelligence.contract';
import { MAX_RANGE_DAYS } from '../../src/intelligence/intelligence.rules';
import { CHART_INFO, CHART_MAX_DAYS, NOT_YET, TOO_LONG, chartRangeOf } from '../../../web/src/utils/agencyCharts';

/**
 * The charts under Top performers on Agency Report & Score (owner, 2026-12-25), the page side. The
 * counting is the dashboard's (test/intelligence/intelligence-service.spec.ts); here: the dates the
 * charts count for the page's period, where they stand, what a bar opens, and the chat and the task
 * or reminder on a record.
 */
const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const TODAY = '2026-12-25';

describe('the dates the charts count, from the page\'s period', () => {
  it('one year: from its first day up to today', () => {
    expect(chartRangeOf({ kind: 'years', years: [2026] }, TODAY)).toEqual({ from: '2026-01-01', to: TODAY, problem: null });
    expect(chartRangeOf({ kind: 'years', years: [2025] }, TODAY)).toEqual({ from: '2025-01-01', to: '2025-12-31', problem: null });
  });

  it('a From - To as it is, ending today at the latest', () => {
    expect(chartRangeOf({ kind: 'range', from: '2026-12-01', to: '2026-12-20' }, TODAY)).toEqual({ from: '2026-12-01', to: '2026-12-20', problem: null });
    expect(chartRangeOf({ kind: 'range', from: '2026-12-21', to: '2026-12-27' }, TODAY)).toEqual({ from: '2026-12-21', to: TODAY, problem: null });
  });

  it('says so, rather than counting other dates, when the period is longer than the dashboard counts', () => {
    expect(chartRangeOf({ kind: 'all' }, TODAY)).toMatchObject({ from: null, problem: TOO_LONG });
    expect(chartRangeOf({ kind: 'years', years: [2025, 2026] }, TODAY)).toMatchObject({ from: null, problem: TOO_LONG });
    // two years with one skipped would count the skipped year too
    expect(chartRangeOf({ kind: 'years', years: [2024, 2026] }, TODAY)).toMatchObject({ from: null, problem: TOO_LONG });
    expect(chartRangeOf({ kind: 'range', from: '2025-10-01', to: '2026-12-05' }, TODAY)).toMatchObject({ problem: TOO_LONG });
    expect(TOO_LONG).toContain(`${CHART_MAX_DAYS} days`);
  });

  it('counts up to exactly the dashboard\'s longest range, and a period not started yet has nothing', () => {
    expect(CHART_MAX_DAYS).toBe(MAX_RANGE_DAYS);
    // 2025-11-21 to 2026-12-25 is 400 days, both ends included
    expect(chartRangeOf({ kind: 'range', from: '2025-11-21', to: TODAY }, TODAY)).toMatchObject({ problem: null });
    expect(chartRangeOf({ kind: 'range', from: '2025-11-20', to: TODAY }, TODAY)).toMatchObject({ problem: TOO_LONG });
    expect(chartRangeOf({ kind: 'years', years: [2027] }, TODAY)).toMatchObject({ problem: NOT_YET });
  });

  it('has words for every chart the API answers', () => {
    expect(Object.keys(CHART_INFO).sort()).toEqual([...AGENCY_CHARTS].sort());
  });
});

describe('on the page', () => {
  const page = web('pages', 'AgencyScorePage.tsx');
  const charts = web('components', 'agency', 'AgencyActivityCharts.tsx');

  it('stands under Top performers, above the table, on the page\'s period (owner\'s choice)', () => {
    const top = page.indexOf('<Section title="Top performers"');
    const here = page.indexOf('<AgencyActivityCharts period={ctx.period} periodText={ctx.periodText} />');
    const table = page.indexOf('<Toolbar count={list.length} total={rows.length} exportId="agency-report-table"');
    expect(top).toBeGreaterThan(-1);
    expect(here).toBeGreaterThan(top);
    expect(table).toBeGreaterThan(here);
    expect(charts).toContain('chartRangeOf(period, businessToday())');
  });

  it('asks the dashboard, with a keyword box that narrows every chart', () => {
    expect(charts).toContain('getAgencyCharts(base, ctl.signal)');
    expect(charts).toMatch(/q: q\.trim\(\)/);
    expect(charts).toContain('<SearchField value={search} onChange={setSearch}');
  });

  it('looks like Top performers: one colour a bar, sideways, ten bars, the sellers on hover', () => {
    expect(charts).toContain('layout="vertical"');
    expect(charts).toContain('fill={theme.palette.primary.main} radius={[0, 4, 4, 0]}');
    expect(charts).not.toMatch(/<Cell /);
    expect(charts).toContain('content={<BarTip chart={chart} />}');
    expect(charts).toContain('<PartList title="Sellers" parts={b.sellers}');
    expect(charts).toContain('<PartList title="Agencies" parts={b.agencies}');
  });

  it('a bar opens the dashboard\'s records of that agency or project; the missing reports open on their own', () => {
    expect(charts).toContain("c.by === 'agency' ? { agencyId: b.key } : { project: b.key }");
    expect(charts).toContain("drillOf(c.figure, `${CHART_INFO[c.key].title}: report not written`, 'no_report')");
    expect(charts).toContain('<RecordsDialog drill={drill} base={base}');
    expect(charts).toContain('<ChartKeys label={info.title}');
  });

  it('says the counts are the dashboard\'s and can differ a little from the table', () => {
    expect(charts).toContain('Counted like the Management Dashboard, so they can differ a little from the table below');
  });
});

describe('on a record: the chat, and a task or reminder for the seller', () => {
  const actions = web('components', 'intelligence', 'RowActions.tsx');
  const records = web('components', 'intelligence', 'IntelRecords.tsx');

  it('a record with a chat offers it, in a dialog over the list', () => {
    expect(actions).toContain("row.chat && { key: 'chat'");
    expect(actions).toContain('<RecordChat type={row.chat.type} id={row.chat.id}');
  });

  it('the follow-up is offered as a task or reminder for the salesperson', () => {
    expect(actions).toContain("'Send a task or reminder to the salesperson' : 'Send a task or reminder'");
  });

  it('the records show whether the report is written (the dashboard\'s Report column)', () => {
    const rows = readFileSync(join(__dirname, '..', '..', 'src', 'intelligence', 'intelligence.rows.ts'), 'utf8');
    expect(rows).toContain("c('report', 'Report', 'status')");
    expect(rows).toContain("written: 'Written', missing: 'Missing'");
    expect(records).toContain('<RowActions row={r} onDone={changed} />');
  });
});
