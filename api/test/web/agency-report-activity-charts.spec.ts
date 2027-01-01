import { readFileSync } from 'fs';
import { join } from 'path';
import { AGENCY_CHARTS } from '../../src/intelligence/intelligence.contract';
import { MAX_RANGE_DAYS } from '../../src/intelligence/intelligence.rules';
import {
  BACKWARDS, CHART_INFO, CHART_MAX_DAYS, VISITS_TOTAL_NOTE, NOT_YET, NO_DAYS, TOO_LONG, UNDATED_CHARTS, barsToDraw, chartRangeOf, datesRangeOf, findKind, findOptions,
  firstFound, sameDates,
} from '../../../web/src/utils/agencyCharts';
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
    const top = page.indexOf('<Section handle={handle} title="Top performers"');
    const here = page.indexOf('<AgencyActivityCharts period={ctx.period} periodText={ctx.periodText} handle={handle} />');
    const table = page.indexOf('<Toolbar handle={handle} count={list.length} total={rows.length} exportId="agency-report-table"');
    expect(top).toBeGreaterThan(-1);
    expect(here).toBeGreaterThan(top);
    expect(table).toBeGreaterThan(here);
    // and so they stand until the reader moves them
    expect(page).toMatch(/key: 'top', title: 'Top performers'[^\n]*\n\s*\{ key: 'charts', title: 'Activity and sales by agency'[^\n]*\n\s*\{ key: 'table'/);
    expect(charts).toContain('chartRangeOf(period, today)');
  });

  it('asks the dashboard, with its filters - a keyword among them - narrowing every chart', () => {
    expect(charts).toContain('getAgencyCharts(base, ctl.signal, { find })');
    expect(charts).toContain("const keyword = (settled.q ?? '').trim();");
    expect(charts).toContain('{ ...settled, from: range.from, to: range.to }');
    expect(charts).toContain('<IntelFilterPanel key=');
  });

  it('looks like Top performers: one colour a bar, sideways, ten bars, the sellers on hover', () => {
    expect(charts).toContain('layout="vertical"');
    expect(charts).toContain('fill={theme.palette.primary.main} radius={[0, 4, 4, 0]}');
    // one colour, but for the bar looked for (owner, 2026-12-26: find)
    expect(charts).toContain('<Cell key={b.key} fill={isFound(b) ? theme.palette.warning.main : theme.palette.primary.main} />');
    expect(charts.match(/<Cell /g)).toHaveLength(1);
    expect(charts).toContain('content={<BarTip chart={chart} />}');
    expect(charts).toContain('<PartList title="Sellers" parts={b.sellers}');
    expect(charts).toContain('<PartList title="Agencies" parts={b.agencies}');
  });

  it('a bar opens the dashboard\'s records of that agency or project; the missing reports open on their own', () => {
    expect(charts).toContain("c.by === 'agency' ? { agencyId: b.key } : { project: b.key }");
    expect(charts).toContain("drillOf(c.figure, `${CHART_INFO[c.key].title}: report not written`, 'no_report')");
    expect(charts).toContain('<RecordsDialog drill={drill} base={drillBase}');
    // a box on its own dates opens the records of its own dates
    expect(charts).toContain('const drillBase: IntelFilters | null = drillDates ? { ...settled, ...drillDates } : base;');
    expect(charts).toContain('onClick={(_, i) => { const b = rows[i]; if (b) onBar(chart, b, dates); }}');
    expect(charts).toContain('<ChartKeys label={info.title}');
  });

  it('says the counts are the dashboard\'s, without the old system\'s records the table counts', () => {
    expect(charts).toContain('Counted like the Management Dashboard, so they can read lower than Top performers and the table below: those also count the records imported from the old system (Venio and Excel), and more kinds of worked plan as visits we made.');
    // NEGATIVE - "a little" undersold it: 33 units against 251 at launch
    expect(charts).not.toContain('can differ a little');
  });

  it('says which keyword narrows the charts, with a button that clears it (owner, 2026-12-26: activity missing)', () => {
    expect(charts).toContain("const keyword = (settled.q ?? '').trim();");
    expect(charts).toMatch(/\{keyword && \(\s*\/\/[^\n]*\n\s*<Alert severity="info"/);
    expect(charts).toContain("action={<Button color=\"inherit\" size=\"small\" onClick={() => setFilters((f) => ({ ...f, q: '' }))}>Clear</Button>}");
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
  const handle = web('components', 'MoveHandle.tsx');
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
    expect(charts).toContain('data-drag-key={chartKey}');
    expect(charts).toContain('<MoveGrip label={info.title} place={place} count={count} dragging={dragging} onGrab={onGrab} onMove={onMove}');
    expect(handle).toContain('onPointerDown={onGrab} onKeyDown={onKey}');
    expect(handle).toContain("touchAction: 'none'");
    expect(handle).toContain('ArrowUp: place - 1, ArrowLeft: place - 1, ArrowDown: place + 1, ArrowRight: place + 1, Home: 0, End: last');
    expect(handle).toContain('aria-label={`Move ${label}: drag it, or press the arrow keys`}');
    // after a key moves it, the grip keeps the keyboard
    expect(handle).toContain('setTimeout(() => grip.current?.focus(), 0);');
  });

  it('and a Move menu: up, down, to the top, to the bottom, the impossible ones greyed', () => {
    for (const w of ['Move up', 'Move down', 'Move to the top', 'Move to the bottom']) expect(handle).toContain(`<ListItemText>${w}</ListItemText>`);
    expect(handle).toContain('<MenuItem disabled={place === 0} onClick={() => go(place - 1)}>');
    expect(handle).toContain('<MenuItem disabled={place === last} onClick={() => go(last)}>');
    expect(charts).toContain('<MoveMenu label={info.title} place={place} count={count} onMove={onMove}');
  });

  it('the drag follows the pointer anywhere on the page, scrolls near the edges, and saves once when let go', () => {
    expect(hook).toContain("window.addEventListener('pointermove', onMove);");
    expect(hook).toContain("window.addEventListener('pointercancel', onUp);");
    expect(hook).toContain("attr = 'data-drag-key'");
    expect(hook).toContain('const held = e.currentTarget.closest<HTMLElement>(selector);');
    expect(hook).toContain('if (autoScroll(scroller, y, Math.sign(Math.round((y - startY) / 8)))) update();');
    // only the way the box is carried: a grip near the top of a phone, pulled down, does not scroll up
    expect(hook).toContain('if (way < 0 && y < top + edge) by = -Math.ceil((top + edge - y) / 5);');
    expect(hook).toContain('else if (way > 0 && y > bottom - edge) by = Math.ceil((y - (bottom - edge)) / 5);');
    // the held box follows the pointer, and is put back under it as soon as the others have moved
    expect(hook).toContain('held.style.transform = `translate(${Math.round(shift.x)}px, ${Math.round(shift.y)}px)`;');
    expect(hook).toContain('useLayoutEffect(() => { follow.current?.(); }, [live]);');
    // the box under the pointer is found past the held one, which covers it
    expect(hook).toContain('document.elementsFromPoint(x, y).map((n) => n.closest<HTMLElement>(selector)).find((n) => n && n !== held)');
    expect(hook).toContain("if (save && current.join('|') !== first) onDone(current);");
    // a box held when the page goes away is let go without saving
    expect(hook).toContain('useEffect(() => () => stop.current?.(), []);');
    // past the middle of the other box, so different heights do not swap back and forth
    expect(hook).toContain('return later ? at > middle : at < middle;');
  });
});

describe('the dates of every box, or of one (owner, 2026-12-26: "from this date to this date for all the categories individually ... 1 total for all or for single category")', () => {
  const charts = web('components', 'agency', 'AgencyActivityCharts.tsx');

  it('a picked From - To is checked as the page\'s period is: both days, forwards, up to today, at most the dashboard\'s longest', () => {
    expect(datesRangeOf({ from: '2026-12-01', to: '2026-12-31' }, TODAY)).toEqual({ from: '2026-12-01', to: TODAY, problem: null });
    expect(datesRangeOf({ from: '2026-11-01', to: '2026-11-30' }, TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-30', problem: null });
    expect(datesRangeOf({ from: '', to: '2026-12-31' }, TODAY).problem).toBe(NO_DAYS);
    expect(datesRangeOf({ from: '2026-12-10', to: '2026-12-01' }, TODAY).problem).toBe(BACKWARDS);
    expect(datesRangeOf({ from: '2027-01-01', to: '2027-01-31' }, TODAY).problem).toBe(NOT_YET);
    expect(datesRangeOf({ from: '2025-01-01', to: '2026-12-25' }, TODAY).problem).toBe(TOO_LONG);
    expect(sameDates({ from: 'a', to: 'b' }, { from: 'a', to: 'b' })).toBe(true);
    expect(sameDates({ from: 'a', to: 'b' }, null)).toBe(false);
  });

  it('one From - To for every chart, the page\'s period until another is picked; This Month, said, when the page\'s cannot be counted', () => {
    expect(charts).toContain("const defaultDates = useMemo(() => pageDates ?? presetRange('this_month'), [pageDates]);");
    expect(charts).toContain('const allDates = picked ?? defaultDates;');
    expect(charts).toContain('setPicked(sameDates(r, defaultDates) ? null : r);');
    expect(charts).toContain("is longer than these charts count (${CHART_MAX_DAYS} days at a time), so they count ${datesText(defaultDates)}.");
  });

  it('a box counts its own dates when it has them, read alone with only=, and says so in its header', () => {
    expect(charts).toContain('getAgencyCharts(params, ctl.signal, { find, only: chartKey })');
    expect(charts).toContain('label={own ? `Own dates: ${datesText(own)}` : datesText(dates)}');
    expect(charts).toContain('For this box alone; the other boxes keep {datesText(allDates)}.');
    expect(charts).toContain('Same dates as the other boxes');
    expect(charts).toContain("onClick={() => setBoxDates({})}>Same dates in every box</Button>");
    // dates chosen like the box's own as the others' are the others' again
    expect(charts).toContain('if (!r || sameDates(r, allDates)) delete next[k]; else next[k] = r;');
  });

  it('NEGATIVE - the deals on hold are the board now: no dates to pick there', () => {
    expect([...UNDATED_CHARTS]).toEqual(['holdings', 'holdings_by_project']);
    expect(charts).toContain('<Chip size="small" variant="outlined" icon={<CalendarMonthRoundedIcon />} label="On the deal board now" />');
  });

  it('every box keeps its own total, for its dates', () => {
    expect(charts).toContain("{chart ? num(chart.total) : '—'}");
  });
});

describe('Find, and the filters (owner, 2026-12-26: "when we search it can find and bring us to where we was searching ... search by filter")', () => {
  const charts = web('components', 'agency', 'AgencyActivityCharts.tsx');
  const bar = (key: string, value: number) => ({ key, label: key.toUpperCase(), value, amount: null, reportsMissing: null, extra: {}, sellers: { parts: [], more: null }, agencies: null });

  it('offers every agency (with its code) and project of the answer, agencies first', () => {
    const o = findOptions({ agencies: [{ id: 'a1', name: 'Siam Homes', code: 'AG01' }, { id: 'a2', name: 'Nameless', code: null }], projects: ['Rich Park'] });
    expect(o).toEqual([
      { key: 'agency:a1', by: 'agency', label: 'Siam Homes (AG01)' },
      { key: 'agency:a2', by: 'agency', label: 'Nameless' },
      { key: 'project:Rich Park', by: 'project', label: 'Rich Park' },
    ]);
    expect(findOptions(null)).toEqual([]);
    expect([findKind('agency:a1'), findKind('project:Rich Park'), findKind('')]).toEqual(['agency', 'project', null]);
  });

  it('draws the ten, and the bar looked for after them with its place when it ranks lower', () => {
    const bars = Array.from({ length: 10 }, (_, i) => bar(`a${i + 1}`, 20 - i));
    const low = bar('a23', 1);
    const drawn = barsToDraw({ bars, found: { bar: low, rank: 23 } });
    expect(drawn.map((b) => [b.key, b.rank])).toEqual([...bars.map((b, i) => [b.key, i + 1]), ['a23', 23]]);
    // among the ten it is not drawn twice
    expect(barsToDraw({ bars, found: { bar: bars[2], rank: 3 } })).toHaveLength(10);
    expect(barsToDraw({ bars, found: null })).toHaveLength(10);
    expect(charts).toContain("name: b.rank > chart.bars.length ? `#${b.rank} ${b.label}` : b.label");
  });

  it('brings the reader to the first box it is in, in their own order of the boxes', () => {
    const shown = new Map<string, { found: { bar: ReturnType<typeof bar>; rank: number } | null } | null>([
      ['visits', { found: null }], ['sales', { found: { bar: bar('a1', 1), rank: 4 } }], ['communications', { found: { bar: bar('a1', 3), rank: 1 } }],
    ]);
    expect(firstFound(['visits', 'sales', 'communications'], shown)).toBe('sales');
    expect(firstFound(['communications', 'sales'], shown)).toBe('communications');
    expect(firstFound(['visits'], shown)).toBeNull();
    expect(charts).toContain('const k = firstFound(drag.order, shown);');
    expect(charts).toContain("?.scrollIntoView({ behavior: 'smooth', block: 'center' });");
  });

  it('says where it is, box by box, each taking the reader there; and where it has nothing', () => {
    expect(charts).toContain('<Chip key={k} size="small" color="warning" clickable onClick={() => onGo(k)}');
    expect(charts).toContain('· #${num(f.rank)} of ${num(c!.barsTotal)}');
    expect(charts).toContain('has nothing in this box for these dates.');
    expect(charts).toContain('<TextField {...p} label="Find an agency or project"');
  });

  it('the dashboard\'s filters, once for every chart, with what they are as chips', () => {
    expect(charts).toContain('filters={{ ...filters, from: allDates.from, to: allDates.to }} set={setPart} clear={clearAll} defaultRange={defaultDates} choices={choices} />');
    expect(charts).toContain("const settledAsk = useDebounced(JSON.stringify(filters), 400);");
  });
});

describe('every part of the report moves (owner, 2026-12-26, of the period box: "Make this also movable now we cannot drag it and move it")', () => {
  const page = web('pages', 'AgencyScorePage.tsx');
  const blocks = web('components', 'MovableBlocks.tsx');

  it('the period box, the totals, Top performers, the charts and the table, in the reader\'s order', () => {
    expect(page).toContain('<MovableBlocks pref="scoreReport.partsOrder" blocks={[');
    expect(page).toContain("{ key: 'period', title: 'Period', render: (h) => ctx.periodBox(h) },");
    expect(page).toContain("{ key: 'totals', title: 'Totals', render: (h) => ctx.totalsBox(h) },");
    expect(blocks).toContain('savedOrder<K>(keys, saved)');
    expect(blocks).toContain('<Button size="small" startIcon={<RestartAltRoundedIcon />} onClick={() => setSaved([])}>Reset order</Button>');
  });

  it('each with the chart boxes\' grip and Move menu, by an attribute of its own, so a part is never taken for a chart box', () => {
    expect(blocks).toContain("useDragOrder<K>({ order, onDone: setSaved, attr: 'data-block-key' })");
    expect(blocks).toContain('<Box key={k} data-block-key={k}');
    expect(blocks).toContain('<MoveGrip label={b.title} noun="part"');
    expect(blocks).toContain('<MoveMenu label={b.title}');
  });

  it('the grip sits in the part: before the period, the section titles and the table\'s toolbar', () => {
    expect(page).toMatch(/<Stack direction="row" alignItems="flex-start" gap=\{0\.5\}>\s*\{handle\}\s*<Box sx=\{\{ flex: 1, minWidth: 0 \}\}>\s*<PeriodPicker/);
    expect(web('components', 'reportBlocks.tsx')).toContain('{handle ? <Stack direction="row" alignItems="flex-start" gap={0.5} sx={{ minWidth: 0 }}>{handle}{heading}</Stack> : heading}');
  });

  it('NEGATIVE - the other two tabs keep the period and the totals on top, not moved', () => {
    expect(page).toContain("render: () => <>{periodBox()}{totalsBox()}<RankingTab ctx={ctx} /></>");
    expect(page).toContain("render: () => <>{periodBox()}{totalsBox()}<ListTab ctx={ctx} /></>");
  });
});

describe('See more on every box (owner, 2026-12-26: "add option in each report graph that we could click to see more and see the full list of all time date report")', () => {
  const charts = web('components', 'agency', 'AgencyActivityCharts.tsx');
  const records = web('components', 'intelligence', 'IntelRecords.tsx');
  const client = web('api', 'intelligence.ts');

  it('a box with more than ten offers every agency or project, and the ten again', () => {
    expect(charts).toContain('`All ${num(chart.barsTotal)} ${things}, largest first.`');
    // a long list scrolls inside its box, so the boxes under it stay in reach
    expect(charts).toContain("sx={all && rows.length > 16 ? { maxHeight: 560, overflowY: 'auto'");
  });

  it('the "10 largest of N" line opens every agency in the box, and closes it to the ten again (owner, 2026-12-29 and 12-30: "when you click here you can see more data all data or close it again")', () => {
    const line = charts.slice(charts.indexOf('{all || chart.barsTotal > chart.bars.length ? ('), charts.indexOf('Open all records\n'));
    // one place, both ways
    expect(line).toContain('<ButtonBase onClick={() => onAll(!all)} aria-expanded={all}');
    expect(line).toContain('aria-label={all ? `${info.title}: show the ten largest` : `${info.title}: see all ${num(chart.barsTotal)} ${things}`}');
    expect(line).toContain('`The ${num(chart.bars.length)} largest of ${num(chart.barsTotal)} ${things}');
    expect(line).toContain("{all ? 'Show the 10 largest' : `See all ${num(chart.barsTotal)}`}");
    expect(line).toContain('{all ? <UnfoldLessRoundedIcon fontSize="small" /> : <UnfoldMoreRoundedIcon fontSize="small" />}');
    // no second control for the same thing beside it
    expect(line.match(/onAll\(/g)).toHaveLength(1);
    // a finger can hit it on a phone
    expect(line).toContain('minHeight: 36');
    // while every bar is read, the line says so; once read, it says they are all there
    expect(line).toContain('`Reading all ${num(chart.barsTotal)} ${things}…`');
  });

  it('a See all that could not be read can go back to the ten', () => {
    expect(charts).toContain("action={all ? <Button size=\"small\" color=\"inherit\" onClick={() => onAll(false)}>Show the 10 largest</Button> : undefined}");
  });

  it('reads that one box again with every bar, on the dates it counts, its own or the charts\'', () => {
    expect(charts).toContain('getAgencyCharts(allParams, ctl.signal, { find, only: chartKey, all: true })');
    expect(charts).toContain('const allParams: IntelFilters | null = !p.all ? null : own ? params : { ...filters, from: p.allDates.from, to: p.allDates.to };');
    // every bar of one box, never of every box at once
    expect(client).toContain("if (opt.only && opt.all) params.all = '1';");
  });

  it('which boxes show every bar is kept with the page, so Back from a record finds them so', () => {
    expect(charts).toContain("usePageState<AgencyChartKey[]>('scoreReport.chartsAll', [])");
    expect(charts).toContain('all={seeAll.includes(k)} onAll={(on) => showAll(k, on)}');
  });

  it('Open all records, and the box\'s number, open every record the box counts', () => {
    expect(charts).toContain("{ ...drillOf(c.figure, `${CHART_INFO[c.key].title}: every record`, c.figureKey), chart: c.key }");
    expect(charts).toContain('onClick={() => onAllRecords(chart, dates)} aria-label={`Open all ${num(chart.total)} records of ${info.title}`}');
    expect(charts).toContain('Open all records');
  });

  it('every list a box opens holds only what the box counts: a bar, the missing reports, all of it', () => {
    expect(charts.match(/, chart: c\.key \}/g)).toHaveLength(3);
    // the list, each page after it, and the files all ask for the box's records
    expect(records).toContain('getRecords(drill.figure, drill.key, filters, 0, ac.signal, drill.chart)');
    expect(records).toContain('getRecords(drill.figure, drill.key, filters, all.length, ac.signal, drill.chart)');
    expect(records).toContain('getRecords(drill.figure, drill.key, filters, rows.length, undefined, drill.chart)');
    expect(records).toContain('downloadExport(what, drill.figure, drill.key, filters, `${file}`, drill.chart)');
    expect(records).toContain('getAllRecords(drill.figure, drill.key, filters, undefined, drill.chart)');
    expect(records).toContain('JSON.stringify([drill.figure, drill.key, filters, drill.chart ?? null])');
    expect(client).toContain('if (chart) params.chart = chart;');
  });

  it('the list pages on to the last record, and says how many there are', () => {
    expect(records).toContain('`Load ${num(Math.min(RECORDS_PAGE, total - rows.length))} more (${num(rows.length)} of ${num(total)})`');
    expect(records).toContain('`Showing ${num(rows.length)} of ${num(total)}`');
  });

  it('says what See all and Open all records do, under the boxes', () => {
    expect(charts).toContain('press the line under a box (See all) to add every agency or project to it, and Open all records lists every record it counts, with its date, time and report.');
    expect(AGENCY_CHARTS.every((k) => !!CHART_INFO[k])).toBe(true);
  });
});

describe('each "Visits we made" says what it counts (owner, 2026-12-30: "Add a short note to both")', () => {
  it('the chart box: office visits keyed in, and the appointments and Matrix ticks the work ledger also has', () => {
    expect(CHART_INFO.visits.hint).toBe('Office visits keyed in, plus finished visit appointments and Matrix visit ticks.');
  });

  it('the Totals: office visits keyed in by sellers, under its label', () => {
    expect(VISITS_TOTAL_NOTE).toBe('Office visits keyed in by sellers.');
    expect(web('pages', 'AgencyScorePage.tsx')).toContain('<Fig label="Visits we made" note={VISITS_TOTAL_NOTE} value={t.visits}');
    // a tile shows its note only when it has one: every other figure is as it was
    expect(web('components', 'reportBlocks.tsx')).toContain('{note && <Typography sx={{ fontSize: 12, color: \'text.secondary\', mt: 0.25, lineHeight: 1.35 }}>{note}</Typography>}');
  });

  it('neither is named for more than it counts: no "follow-ups" in a visit count', () => {
    expect(`${CHART_INFO.visits.title} ${CHART_INFO.visits.hint} ${VISITS_TOTAL_NOTE}`).not.toMatch(/follow-?up/i);
  });
});
