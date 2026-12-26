import { readFileSync } from 'fs';
import { join } from 'path';
import { AGENCY_CHARTS } from '../../src/intelligence/intelligence.contract';
import { MAX_RANGE_DAYS } from '../../src/intelligence/intelligence.rules';
import { CHART_INFO, CHART_MAX_DAYS, NOT_YET, TOO_LONG, chartRangeOf } from '../../../web/src/utils/agencyCharts';
import { isMoved, moveOnto, moveTo, savedOrder } from '../../../web/src/utils/boxOrder';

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
    expect(charts).toContain('const keyword = q.trim();');
    expect(charts).toContain('{ from: range.from, to: range.to, q: keyword }');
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

  it('says the counts are the dashboard\'s, without the old system\'s records the table counts', () => {
    expect(charts).toContain('Counted like the Management Dashboard, so they can read lower than Top performers and the table below: those also count the records imported from the old system (Venio and Excel), and more kinds of worked plan as visits we made.');
    // NEGATIVE - "a little" undersold it: 33 units against 251 at launch
    expect(charts).not.toContain('can differ a little');
  });

  it('says which keyword narrows the charts, with a button that clears it (owner, 2026-12-26: activity missing)', () => {
    expect(charts).toContain('const keyword = q.trim();');
    expect(charts).toMatch(/\{keyword && \(\s*\/\/[^\n]*\n\s*<Alert severity="info"/);
    expect(charts).toContain("action={<Button color=\"inherit\" size=\"small\" onClick={() => setSearch('')}>Clear</Button>}");
    expect(charts).toContain('Only the records that mention &ldquo;{keyword}&rdquo; are counted in these charts.');
    expect(charts).toContain("{keyword ? ` that mentions \u201c${keyword}\u201d` : ''}");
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

describe('the boxes in the reader\'s order (owner, 2026-12-26: "drag them ... to rearrange the graph")', () => {
  const KEYS = ['communications', 'visits', 'visited_us', 'customers'] as const;
  type K = (typeof KEYS)[number];

  it('nothing saved: the order the API answers', () => {
    expect(savedOrder(KEYS, [])).toEqual([...KEYS]);
    expect(savedOrder(KEYS, null)).toEqual([...KEYS]);
    expect(savedOrder(KEYS, 'junk' as never)).toEqual([...KEYS]);
  });

  it('a saved order is kept; a chart added later comes after it, and a chart that is gone is dropped', () => {
    expect(savedOrder(KEYS, ['customers', 'visits'])).toEqual(['customers', 'visits', 'communications', 'visited_us']);
    expect(savedOrder(KEYS, ['gone', 'visited_us', 'visited_us', 'communications'])).toEqual(['visited_us', 'communications', 'visits', 'customers']);
  });

  it('moves a box up, down, to the top and to the bottom', () => {
    const o: K[] = [...KEYS];
    expect(moveTo(o, 'visited_us', 1)).toEqual(['communications', 'visited_us', 'visits', 'customers']);
    expect(moveTo(o, 'communications', 1)).toEqual(['visits', 'communications', 'visited_us', 'customers']);
    expect(moveTo(o, 'customers', 0)).toEqual(['customers', 'communications', 'visits', 'visited_us']);
    expect(moveTo(o, 'communications', 3)).toEqual(['visits', 'visited_us', 'customers', 'communications']);
    // past either end is that end; a key that is not there changes nothing
    expect(moveTo(o, 'visits', -5)).toEqual(['visits', 'communications', 'visited_us', 'customers']);
    expect(moveTo(o, 'visits', 99)).toEqual(['communications', 'visited_us', 'customers', 'visits']);
    expect(moveTo(o, 'nope' as K, 0)).toEqual(o);
    expect(o).toEqual([...KEYS]);
  });

  it('a box dragged onto another takes its place, down or up', () => {
    expect(moveOnto([...KEYS], 'communications', 'visited_us')).toEqual(['visits', 'visited_us', 'communications', 'customers']);
    expect(moveOnto([...KEYS], 'customers', 'visits')).toEqual(['communications', 'customers', 'visits', 'visited_us']);
    expect(moveOnto([...KEYS], 'visits', 'visits')).toEqual([...KEYS]);
  });

  it('Reset order is offered only when the boxes were moved', () => {
    expect(isMoved(KEYS, [...KEYS])).toBe(false);
    expect(isMoved(KEYS, moveTo([...KEYS], 'customers', 0))).toBe(true);
  });
});

describe('on the page: moving the boxes', () => {
  const charts = web('components', 'agency', 'AgencyActivityCharts.tsx');
  const hook = web('hooks', 'useDragOrder.ts');

  it('the order is the reader\'s own, kept in this browser like a table\'s columns, and every chart is shown', () => {
    expect(charts).toContain("usePref<string[]>('scoreReport.chartsOrder', [])");
    expect(charts).toContain('savedOrder<AgencyChartKey>(keys, saved)');
    expect(charts).toContain('{drag.order.map((k, i) => {');
    expect(charts).toContain('<Button size="small" startIcon={<RestartAltRoundedIcon />} onClick={() => setSaved([])}>Reset order</Button>');
    // NEGATIVE - the boxes are no longer drawn straight from the answer's order
    expect(charts).not.toContain('{data.charts.map((c) => <ChartCard');
  });

  it('each box has a grip to drag by - mouse, pen or finger - and the arrow keys move it too', () => {
    expect(charts).toContain('data-drag-key={chart.key}');
    expect(charts).toContain('onPointerDown={onGrab} onKeyDown={onKey}');
    expect(charts).toContain("touchAction: 'none'");
    expect(charts).toContain('ArrowUp: place - 1, ArrowLeft: place - 1, ArrowDown: place + 1, ArrowRight: place + 1, Home: 0, End: last');
    expect(charts).toContain('aria-label={`Move ${info.title}: drag it, or press the arrow keys`}');
    // after a key moves it, the grip keeps the keyboard
    expect(charts).toContain('setTimeout(() => grip.current?.focus(), 0);');
  });

  it('and a Move menu: up, down, to the top, to the bottom, the impossible ones greyed', () => {
    for (const w of ['Move up', 'Move down', 'Move to the top', 'Move to the bottom']) expect(charts).toContain(`<ListItemText>${w}</ListItemText>`);
    expect(charts).toContain('<MenuItem disabled={place === 0} onClick={() => go(place - 1)}>');
    expect(charts).toContain('<MenuItem disabled={place === last} onClick={() => go(last)}>');
  });

  it('the drag follows the pointer anywhere on the page, scrolls near the edges, and saves once when let go', () => {
    expect(hook).toContain("window.addEventListener('pointermove', onMove);");
    expect(hook).toContain("window.addEventListener('pointercancel', onUp);");
    expect(hook).toContain("closest<HTMLElement>('[data-drag-key]')");
    expect(hook).toContain('if (autoScroll(scroller, y, Math.sign(Math.round((y - startY) / 8)))) update();');
    // only the way the box is carried: a grip near the top of a phone, pulled down, does not scroll up
    expect(hook).toContain('if (way < 0 && y < top + edge) by = -Math.ceil((top + edge - y) / 5);');
    expect(hook).toContain('else if (way > 0 && y > bottom - edge) by = Math.ceil((y - (bottom - edge)) / 5);');
    // the held box follows the pointer, and is put back under it as soon as the others have moved
    expect(hook).toContain('held.style.transform = `translate(${Math.round(shift.x)}px, ${Math.round(shift.y)}px)`;');
    expect(hook).toContain('useLayoutEffect(() => { follow.current?.(); }, [live]);');
    // the box under the pointer is found past the held one, which covers it
    expect(hook).toContain("document.elementsFromPoint(x, y).map((n) => n.closest<HTMLElement>('[data-drag-key]')).find((n) => n && n !== held)");
    expect(hook).toContain("if (save && current.join('|') !== first) onDone(current);");
    // a box held when the page goes away is let go without saving
    expect(hook).toContain('useEffect(() => () => stop.current?.(), []);');
    // past the middle of the other box, so different heights do not swap back and forth
    expect(hook).toContain('return later ? at > middle : at < middle;');
  });
});
