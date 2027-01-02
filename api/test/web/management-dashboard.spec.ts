import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { FIGURES, FILTER_KEYS } from '../../src/intelligence/intelligence.contract';
import { drillFilters, isEmptyCell, isWideCell, leadColumn, monthDays, narrowBy, periodNarrow } from '../../../web/src/components/intelligence/intelModel';
import { COLUMNS } from '../../src/intelligence/intelligence.rows';

/**
 * The Management Dashboard (owner, 2026-12-24), read as source: what the owner asked of it that a
 * later change could quietly undo.
 *
 *   - every graph, statistic and number opens the records behind it, narrowed by what was pressed
 *     (a salesperson's bar adds the salesperson, a project's the project, a month's its days);
 *   - the filters, the section open and the records open over it are remembered, so Back from a
 *     record lands where it was left, with the same list open;
 *   - the page reads the API's contract, copied letter for letter, and declares none of it again;
 *   - the Top performers bars on Agency Report & Score open their records like its numbers do;
 *   - it is on both menus: Management Dashboard (Reports) and My Dashboard (sales).
 */

const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');
const INTEL_DIR = join(ROOT, 'web', 'src', 'components', 'intelligence');
const INTEL = readdirSync(INTEL_DIR).filter((f) => /\.tsx?$/.test(f)).map((f) => ({ name: f, src: read('web', 'src', 'components', 'intelligence', f) }));
const intel = (name: string) => INTEL.find((f) => f.name === name)!.src;
const PAGE = read('web', 'src', 'pages', 'ManagementDashboardPage.tsx');
const SECTIONS = [intel('sectionsActivity.tsx'), intel('sectionsBusiness.tsx'), intel('DayActivity.tsx')];
const ALL = [PAGE, ...INTEL.map((f) => f.src)];

/** Each `<Tag ...` up to the next `<`: the element's own props (arrow functions hold `>`, never `<`). */
const elements = (src: string, tag: string) => {
  const out: string[] = [];
  const re = new RegExp(`<${tag}\\b`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const rest = src.slice(m.index + 1);
    const end = rest.indexOf('<');
    out.push(rest.slice(0, end < 0 ? undefined : end));
  }
  return out;
};

describe('the contract is the API\'s, copied - never declared a second time', () => {
  const contract = read('api', 'src', 'intelligence', 'intelligence.contract.ts');
  const web = read('web', 'src', 'api', 'intelligence.ts');

  it('web/src/api/intelligence.ts starts with the exact text of the contract', () => {
    expect(web.startsWith(contract)).toBe(true);
  });

  it('the calls come after the copy: overview, records, the export', () => {
    const tail = web.slice(contract.length);
    expect(tail).toMatch(/export function getOverview\(/);
    expect(tail).toMatch(/export function getRecords\(/);
    expect(tail).toContain("'/intelligence/overview'");
    expect(tail).toContain("'/intelligence/records'");
    expect(tail).toContain("'/intelligence/export'");
    expect(tail).toContain('saveAuthedFile');
  });

  it.each([
    'CHANNELS', 'CUSTOMER_STATUSES', 'RESERVATION_STATUSES', 'SALE_STATUSES', 'TASK_STATES', 'FILTER_KEYS', 'FIGURES',
    'JOURNEY_STEPS', 'AGENCY_CLASSES', 'RECORDS_PAGE', 'EXPORT_LIMIT', 'CHANNEL_LABEL', 'JOURNEY_LABEL', 'AGENCY_CLASS_LABEL',
  ])('no page or component declares %s of its own', (name) => {
    for (const src of ALL) expect(src).not.toMatch(new RegExp(`(?:const|let|var)\\s+${name}\\b`));
  });

  it.each(['IntelFilters', 'OverviewAnswer', 'RecordsAnswer', 'IntelRow', 'IntelColumn', 'Bar', 'Stat', 'AgencyScoreRow', 'SellerScoreRow', 'ProjectRow'])(
    'no page or component declares the type %s of its own', (name) => {
      for (const src of ALL) expect(src).not.toMatch(new RegExp(`^\\s*(?:export\\s+)?(?:interface|type)\\s+${name}\\b`, 'm'));
    },
  );

  it('the components read the contract through web/src/api/intelligence', () => {
    for (const f of INTEL) {
      if (!/from '\.\.\/\.\.\/api\/intelligence'/.test(f.src)) continue;
      expect(f.src).not.toMatch(/from '[^']*intelligence\.contract'/);
    }
    expect(PAGE).toMatch(/from '\.\.\/api\/intelligence'/);
  });
});

describe('every figure opens the records behind it', () => {
  it('every headline tile and every measure opens its records; a zero does not', () => {
    const blocks = intel('IntelBlocks.tsx');
    expect(blocks).toMatch(/const go = count > 0 \? onClick \?\? \(drill \? \(\) => open\(drill\) : undefined\) : undefined;/);
    expect(blocks.match(/<DrillDown onClick=\{go\}/g)?.length).toBe(2);
    for (const src of SECTIONS) {
      for (const el of [...elements(src, 'HeadTile'), ...elements(src, 'Measure')]) expect(el).toMatch(/(drill|onClick)=\{/);
    }
    expect(SECTIONS.join('').match(/<HeadTile\b/g)?.length).toBeGreaterThanOrEqual(15);
  });

  it('every ranking, donut and funnel opens the records of the bar pressed', () => {
    for (const src of SECTIONS) {
      for (const el of elements(src, 'RankBars')) expect(el).toMatch(/(drill|onPick)=\{/);
      for (const el of elements(src, 'ShareDonut')) expect(el).toMatch(/onPick=\{/);
      for (const el of elements(src, 'JourneyFunnel')) expect(el).toMatch(/onPick=\{/);
    }
    // a zero row is not a button
    expect(intel('IntelBlocks.tsx')).toMatch(/filter\(\(r\) => r\.value > 0\)/);
  });

  it('every series of every chart has its records (one onPick per getter)', () => {
    for (const src of SECTIONS) {
      const getters = src.match(/\bget: /g)?.length ?? 0;
      const picks = src.match(/\bonPick: /g)?.length ?? 0;
      expect(getters).toBeGreaterThan(0);
      expect(picks).toBe(getters);
    }
  });

  it('a chart\'s bars open on a click, and from the keyboard through buttons of their own', () => {
    const charts = intel('IntelCharts.tsx');
    expect(charts).toMatch(/onClick=\{\(_, idx\) => pick\(s, idx\)\}/);
    expect(charts).toMatch(/if \(b && s\.get\(b\) > 0\) s\.onPick\(b\)/);
    expect(charts.match(/<ChartKeys\b/g)?.length).toBeGreaterThanOrEqual(1);
    expect(charts).toMatch(/aria-label=\{label\}/);
    expect(intel('IntelBlocks.tsx')).toMatch(/items\.filter\(\(i\) => i\.count > 0\)/);
  });

  it('every number in a table opens its records', () => {
    const cells = SECTIONS.flatMap((src) => elements(src, 'DrillCell'));
    expect(cells.length).toBeGreaterThanOrEqual(30);
    for (const el of cells) expect(el).toMatch(/drill=\{/);
    // the scorecards' numbers are all of this kind: none opens by hand
    for (const src of SECTIONS) expect(src).not.toMatch(/<CellNumber\b/);
  });

  it('a bar narrows by what it is: salesperson, agency, project, day or month', () => {
    for (const src of SECTIONS) {
      for (const el of elements(src, 'RankBars')) {
        if (/rows=\{[^}]*\.bySeller\}/.test(el)) expect(el).toContain('narrowBy.seller(b)');
        if (/rows=\{[^}]*\.byAgency\}/.test(el)) expect(el).toContain('narrowBy.agency(b)');
        if (/rows=\{[^}]*\.(?:byProject|visitedUsByProject)\}/.test(el)) expect(el).toContain('narrowBy.project(b)');
      }
      for (const el of elements(src, 'Columns')) {
        if (/rows=\{[^}]*\.(?:byDay|byMonth)\}/.test(el)) expect(el + src).toContain('narrowBy.period(b)');
      }
    }
  });

  it('every figure a section opens is one of the contract\'s figures', () => {
    const used = new Set<string>();
    for (const src of SECTIONS) for (const m of src.matchAll(/drillOf\('([a-z_]+)'/g)) used.add(m[1]);
    for (const src of SECTIONS) for (const m of src.matchAll(/go\('([a-z_]+)'/g)) used.add(m[1]);
    for (const src of SECTIONS) for (const m of src.matchAll(/pick\('([a-z_]+)'/g)) used.add(m[1]);
    expect(used.size).toBeGreaterThan(10);
    for (const f of used) expect(FIGURES as readonly string[]).toContain(f);
  });

  it('none of the dashboard\'s own components is a figure that opens nothing (dashboard-drilldown.spec.ts)', () => {
    const FAMILY = /^(?:export )?function ([A-Za-z]*(?:Card|Kpi|Metric|Tile|Figure|Stat)[A-Za-z]*)\(([\s\S]{0,600}?)\)\s*\{/gm;
    for (const src of ALL) {
      for (const m of src.matchAll(FAMILY)) expect({ name: m[1], opens: /\bto\??\s*[,:}]|onClick/.test(m[2]) }).toEqual({ name: m[1], opens: true });
    }
  });
});

describe('what a click narrows the filters to', () => {
  const base = { from: '2026-12-01', to: '2026-12-24', sellerId: 'e1', q: 'brochure' };

  it('a month at the edge of the period opens only the days the bar counted', () => {
    expect(drillFilters(base, periodNarrow('2026-12'))).toMatchObject({ from: '2026-12-01', to: '2026-12-24' });
    expect(drillFilters({ from: '2026-11-15', to: '2026-12-24' }, periodNarrow('2026-11'))).toMatchObject({ from: '2026-11-15', to: '2026-11-30' });
    expect(drillFilters(base, periodNarrow('2026-12-05'))).toMatchObject({ from: '2026-12-05', to: '2026-12-05' });
  });

  it('a month is its own first and last day, February too', () => {
    expect(monthDays('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthDays('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthDays('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('a bar replaces the page\'s choice of the same filter and keeps every other', () => {
    const b = { key: 'e7', label: 'Gun', value: 3 };
    expect(drillFilters(base, narrowBy.seller(b))).toMatchObject({ sellerId: 'e7', from: '2026-12-01', to: '2026-12-24', q: 'brochure' });
    expect(drillFilters(base, narrowBy.project({ key: 'Love It Wongamat', label: 'Love It Wongamat', value: 1 }))).toMatchObject({ project: 'Love It Wongamat', sellerId: 'e1' });
    expect(drillFilters(base, narrowBy.agency({ key: 'ag9', label: 'Agency 009', value: 1 }))).toMatchObject({ agencyId: 'ag9', sellerId: 'e1' });
  });

  it('words narrow the page\'s words; a figure with its own dates (calls this week) keeps them', () => {
    expect(drillFilters(base, { q: 'Training' }).q).toBe('brochure Training');
    expect(drillFilters(base, { from: '2026-12-21', to: '2026-12-27' }, 'own')).toMatchObject({ from: '2026-12-21', to: '2026-12-27' });
  });
});

describe('remembered: the filters, the section, the records open over it', () => {
  const filters = intel('useIntelFilters.ts');

  it.each([...FILTER_KEYS])('the filter %s is kept by usePageState, in the address too', (k) => {
    expect(filters).toMatch(new RegExp(`usePageState\\('mgmt\\.${k}', [^\\n]*\\{ url: '${k}' \\}\\)`));
  });

  it('the section is kept, in the address', () => {
    expect(PAGE).toMatch(/usePageState<SectionKey>\('mgmt\.section', 'overview', \{ url: 'section' \}\)/);
  });

  it('the records open, their search and the pages read are kept - Back from a record reopens the same list', () => {
    // since 2026-12-26 a step of the history too: Back closes it (back-forward-everywhere.spec.ts)
    expect(PAGE).toMatch(/usePageState<Drill \| null>\('mgmt\.drill', null, \{ step: true \}\)/);
    expect(PAGE).toMatch(/usePageState\('mgmt\.drillQ', ''\)/);
    expect(PAGE).toMatch(/usePageState\('mgmt\.drillPages', 1\)/);
    expect(PAGE).toMatch(/<RecordsDialog drill=\{drill\}/);
    expect(PAGE).not.toMatch(/useState<Drill/);
    // the records read again as many pages as were read before
    expect(intel('IntelRecords.tsx')).toMatch(/wanted\.current/);
  });

  it('a record opens by the router (a history entry Back returns from), never by setting the address', () => {
    const records = intel('IntelRecords.tsx');
    expect(records).toMatch(/onClick=\{r\.to \? \(\) => nav\(r\.to!\) : undefined\}/);
    for (const src of ALL) expect(src).not.toMatch(/window\.location\.href\s*=/);
  });
});

describe('the records behind a number', () => {
  const records = intel('IntelRecords.tsx');

  it('read a page at a time, with the totals of every money and number column', () => {
    // the next page; a chart box's list asks for its own records (drill.chart)
    expect(records).toMatch(/getRecords\(drill\.figure, drill\.key, filters, rows\.length, undefined, drill\.chart\)/);
    expect(records).toContain('RECORDS_PAGE');
    expect(records).toMatch(/isSummed\(c\.kind\)/);
    expect(records).toMatch(/answer\.totals\[c\.key\]/);
  });

  it('full screen on a phone, with its search and the counts sentence', () => {
    expect(records).toMatch(/fullScreen=\{phone\}/);
    expect(records).toContain('answer.counts');
    expect(records).toContain('<SearchField');
  });

  it('Excel and CSV from the server, PDF and Print of every row', () => {
    expect(records).toMatch(/downloadExport\(what, drill\.figure, drill\.key, filters/);
    expect(records).toContain('getAllRecords');
    expect(records).toContain('exportRecordsPdf');
    expect(records).toContain('printRecords');
  });

  it('the whole report: Excel (summary) from the server, a PDF and a printout', () => {
    expect(PAGE).toMatch(/downloadExport\('xlsx', 'summary', null, filters/);
    expect(PAGE).toContain('exportOverviewPdf');
    expect(PAGE).toContain('printOverview');
  });
});

describe('acting on a record from the report', () => {
  const actions = intel('RowActions.tsx');

  it('an agency row: quick actions, a showroom visit, a note, a follow-up for its salesperson, the history', () => {
    expect(actions).toMatch(/<AgencyQuickActions agency=\{agency\} onDone=\{onDone\}/);
    expect(actions).toMatch(/<OfficeVisitDialog open onClose=\{close\} onSaved=\{done\} presetAgencyId=\{agency\.id\}/);
    expect(actions).toContain('<AgencyNotesCard agencyId={agency.id}');
    expect(actions).toContain('<AgencyTimeline agencyId={agency.id}');
    expect(actions).toMatch(/<AddTaskDialog[\s\S]{0,200}defaultAssignedToId=\{row\.sellerId \?\? undefined\}/);
  });

  it('the follow-up hangs on the deal, else the customer, else the agency', () => {
    expect(actions).toMatch(/row\.dealId \? \{ dealId: row\.dealId \} : row\.leadId \? \{ customerLeadId: row\.leadId \} : row\.agencyId \? \{ agencyId: row\.agencyId \}/);
  });

  it('a task is opened, not completed here: completing asks for its report on the task', () => {
    expect(actions).not.toMatch(/CompleteTaskDialog|\/status'|status: 'completed'|'done'/);
    expect(actions).toContain('/management/tasks/');
  });

  it('what was saved reads the list and the page\'s figures again', () => {
    expect(intel('IntelRecords.tsx')).toMatch(/const changed = useCallback\(\(\) => \{ setNonce\(\(x\) => x \+ 1\); onChanged\(\); \}/);
    expect(intel('IntelRecords.tsx')).toContain('<RowActions row={r} onDone={changed} />');
    expect(PAGE).toMatch(/onChanged=\{reload\}/);
  });
});

describe('units sold: one count, Mango and the won deals Mango does not have (owner, 2026-12-27)', () => {
  it('the Sales tab says what it counts and splits it: in Mango, deal board only, no agency found', () => {
    const business = intel('sectionsBusiness.tsx');
    expect(business).toContain('the rooms Mango sold and the won deals Mango does not have, each once');
    expect(business).toContain('"Agency from" on each row says which');
    expect(business).toMatch(/drillOf\('sales', 'Units sold in Mango', 'mango'\)/);
    expect(business).toMatch(/'deal'\)/);
    expect(business).toMatch(/drillOf\('sales', 'Units sold with no agency found', 'no_agency'\)/);
    // no longer two counts side by side
    expect(business).not.toMatch(/will not agree/);
  });

  it('Holdings & Reservations has a Sold box, and Bought on Customers is the units sold', () => {
    expect(intel('sectionsBusiness.tsx')).toMatch(/<HeadTile label="Sold" value=\{num\(h\.sales\.value\)\}/);
    const activity = intel('sectionsActivity.tsx');
    expect(activity).toMatch(/b\.key === 'customer'[\s\S]{0,200}count=\{h\.sales\.value\}/);
    expect(activity).toMatch(/<HeadTile label="Units sold" value=\{num\(h\.sales\.value\)\}/);
  });

  it('sales by month is one stacked bar a month: in Mango and deal board only', () => {
    const business = intel('sectionsBusiness.tsx');
    expect(business).toMatch(/<Columns stacked label=\{`Sales by month/);
    expect(business).toMatch(/extraOf\(b, 'mango'\)/);
    expect(business).toMatch(/extraOf\(b, 'deal'\)/);
  });
});

describe('a number under the mouse opens a small box of its records (owner, 2026-12-27)', () => {
  const peek = intel('IntelPeek.tsx');
  it('reads the first few records with peek=1, after the mouse rests, only where there is a mouse', () => {
    expect(read('web', 'src', 'api', 'intelligence.ts')).toMatch(/peek: 1/);
    expect(peek).toMatch(/getPeek\(drill\.figure, drill\.key, filters\)/);
    expect(peek).toMatch(/const REST_MS = \d+;/);
    expect(peek).toMatch(/\(hover: hover\) and \(pointer: fine\)/);
    // the box never takes the pointer, and pressing the number opens the whole list instead
    expect(peek).toMatch(/pointerEvents: 'none'/);
    expect(peek).toMatch(/onClickCapture=\{leave\}/);
  });

  it('every tile, measure, ranking row and table number has it', () => {
    const blocks = intel('IntelBlocks.tsx');
    expect(blocks.match(/<Peek drill=\{peek\} base=\{filters\}/g)?.length).toBe(3);
    expect(blocks).toMatch(/<Peek key=\{b\.key \|\| i\} drill=\{can && drill \? drill\(b\) : null\} base=\{filters\}>/);
  });

  it('what was saved is read again in the boxes too', () => {
    expect(PAGE).toMatch(/const reload = useCallback\(\(\) => \{ forgetPeeks\(\); setNonce/);
  });
});

describe('the page says who the reader sees', () => {

  it('the page says who the reader sees', () => {
    expect(intel('intelModel.ts')).toMatch(/company: 'Whole company', team: 'Your team', self: 'Your own work'/);
    expect(PAGE).toContain('<SeesChip sees={data.sees} />');
    expect(PAGE).toContain('<NotesBox notes={data.notes} />');
  });
});

describe('Agency Report & Score: the Top performers bars open their records', () => {
  const score = read('web', 'src', 'pages', 'AgencyScorePage.tsx');

  it('a bar opens that agency\'s records, as the numbers in its table do', () => {
    expect(score).toMatch(/function TopChart\(\{ rows, measure, onOpen \}/);
    expect(score).toMatch(/onClick=\{\(_, i\) => \{ const t = top\[i\]; if \(t\) onOpen\(t\.row\); \}\}/);
    expect(score).toMatch(/onOpen=\{\(r\) => \(topBy === 'score' \? ctx\.openSheet\(r\) : ctx\.openRecords\(r, /);
    expect(score).toContain('<ChartKeys label="Top performers"');
  });

  it('and links to the Management Dashboard', () => {
    expect(score).toMatch(/to="\/management-dashboard"[^>]*>Open Management Dashboard</);
  });
});

describe('on both menus, one route', () => {
  const app = read('web', 'src', 'App.tsx');
  const layout = read('web', 'src', 'components', 'Layout.tsx');

  it('the route answers in the managers\' branch and in the sales branch', () => {
    expect(app).toMatch(/const ManagementDashboardPage = lazy\(\(\) => import\('\.\/pages\/ManagementDashboardPage'\)\)/);
    const routes = app.match(/<Route path="\/management-dashboard" element=\{<ManagementDashboardPage \/>\} \/>/g) ?? [];
    expect(routes).toHaveLength(2);
    const split = app.indexOf(') : (', app.indexOf('{isManager ? ('));
    expect(app.indexOf('path="/management-dashboard"')).toBeLessThan(split);
    expect(app.lastIndexOf('path="/management-dashboard"')).toBeGreaterThan(split);
  });

  it('Management Dashboard in the Overview group (managers and closers); My Dashboard in the sales menu', () => {
    // Overview has no `visible:` gate, so a closer - who has no Reports group - sees it too
    const overview = layout.slice(layout.indexOf("key: 'overview'"), layout.indexOf("key: 'online'"));
    expect(overview).toMatch(/^key: 'overview', label: 'Overview', items: \[/);
    expect(overview).toContain("{ to: '/management-dashboard', label: 'Management Dashboard', icon: <SpaceDashboardRoundedIcon /> },");
    expect(layout.match(/to: '\/management-dashboard', label: 'Management Dashboard'/g)).toHaveLength(1);
    const sales = layout.slice(layout.indexOf('const salesNav = ['), layout.indexOf('const staffNav = ['));
    expect(sales).toMatch(/\{ to: '\/management-dashboard', label: 'My Dashboard', [^\n]*hidden: !can\(user, \['sales'\]\)/);
  });

  it('a visit purpose bar opens its records by the purpose key, not by words', () => {
    const activity = read('web', 'src', 'components', 'intelligence', 'sectionsActivity.tsx');
    expect(activity).toContain("drillOf('visits', `Visits · ${b.label}`, `purpose:${b.key}`)");
    expect(activity).not.toContain('{ q: b.key }');
  });

  it('a report with Thai text is not written by jsPDF (no Thai font): the printout opens instead', () => {
    const ex = read('web', 'src', 'components', 'intelligence', 'intelExports.ts');
    expect(ex).toMatch(/const THAI = \/\[\\u0E00-\\u0E7F\]\//);
    expect(ex.match(/return 'thai';/g)).toHaveLength(2);
    expect(PAGE).toContain("exportOverviewPdf(data, meta(), file) === 'saved'");
    expect(PAGE).toContain('toast.info(THAI_PDF_NOTE)');
    const records = read('web', 'src', 'components', 'intelligence', 'IntelRecords.tsx');
    expect(records).toContain("exportRecordsPdf(all, range, file) === 'saved'");
    expect(records).toContain('toast.info(THAI_PDF_NOTE)');
  });

  it('both are in the manual', () => {
    const modules = read('docs', 'module-data.js');
    expect(modules).toContain("['Management Dashboard', '/management-dashboard',");
    expect(modules).toContain("['My Dashboard', '/management-dashboard',");
  });
});

describe('the latest report a salesperson keyed in, on every list that names a customer (owner, 2026-12-27)', () => {
  const records = intel('IntelRecords.tsx');
  const reports = intel('IntelReports.tsx');
  const peek = intel('IntelPeek.tsx');

  it('the records table shows it in its own cell, with the way to every report', () => {
    expect(records).toContain("{c.kind === 'report' ? <ReportCell row={r} onOpen={openReports} /> : <Cell v={r.cells[c.key]} c={c} />}");
    // on a deal that names no customer, what was written on the deal opens the deal (2026-12-30)
    expect(reports).toContain("{row.leadId ? (r.total > 1 ? `All ${num(r.total)} reports` : 'Open the report') : r.total > 1 ? `All ${num(r.total)} notes on the deal` : 'Open the deal'}");
    // pressing it opens the reports, not the row's own page
    expect(reports).toContain('onClick={(e) => { e.stopPropagation(); onOpen(row); }}');
    expect(reports).toContain('Nothing written yet');
  });

  it('every report is a box over the list, and a step Back closes (back-forward skill)', () => {
    expect(reports).toContain("usePageState<ReportsOpen | null>('intel.reportsOf', null, { step: true })");
    expect(records).toContain('<CustomerReportsDialog open={reportsOf?.from === from ? reportsOf : null} onClose={() => setReportsOf(null)} />');
    // read on the open value, so a box brought back by Back is read again
    expect(reports).toContain('getCustomerReports(id, ctl.signal)');
    expect(read('web', 'src', 'api', 'intelligence.ts')).toContain("api.get<CustomerReportsAnswer>('/intelligence/customer-reports', { params: { customerId }, signal })");
  });

  it('says so when the reports could not be read, instead of an empty column', () => {
    expect(records).toContain('{answer?.reportsError && (');
    expect(reports).toContain("if (r === undefined || (!r && !row.leadId)) return <Typography component=\"span\" color=\"text.disabled\">—</Typography>;");
  });

  it('the box under the mouse shows it for every customer figure, and is wider for it', () => {
    for (const f of ['visited_us', 'customers', 'enquiries', 'journey', 'reservations', 'holdings', 'sales', 'mango_sales', 'tasks']) {
      expect(peek).toMatch(new RegExp(`\\n  ${f}: \\[[^\\]]*'lastReport'`));
    }
    expect(peek).toContain("(c.kind === 'report' ? (");
    expect(peek).toContain("width: reports ? 'min(820px, calc(100vw - 16px))'");
  });

  it('the person who wrote it is shown with their face', () => {
    expect(reports).toContain('<StaffNames people={[{ name: r.by }]}');
  });
});

describe('the Tasks tab adds a task from where the figures are (owner, 2026-12-28)', () => {
  const tasks = (() => {
    const src = intel('sectionsActivity.tsx');
    return src.slice(src.indexOf('export function TasksSection'), src.indexOf('\n}\n', src.indexOf('export function TasksSection')));
  })();

  it('an Add task button sits in the row of figures', () => {
    const row = tasks.slice(tasks.indexOf('<HeadRow'), tasks.indexOf('</HeadRow>'));
    expect(row).toContain('Add task');
    expect(row).toContain('onClick={() => { setAdded(false); setAdding(true); }}');
  });

  it('opens the shared Add task form, and the figures are read again once it is saved', () => {
    expect(tasks).toContain('<AddTaskDialog open onClose={() => setAdding(false)} onCreated={() => { setAdded(true); reload(); }} />');
  });

  it('the form is plain state, not a step of the history (back-forward skill: forms in a box)', () => {
    expect(tasks).toMatch(/const \[adding, setAdding\] = useState\(false\)/);
    expect(tasks).not.toMatch(/usePageState[^;]*adding/);
  });
});

describe('the records read clearly on a phone (owner, 2026-12-28: "it is not clear what it is")', () => {
  const records = intel('IntelRecords.tsx');

  it('a phone gets one card per record instead of a table folded without its column names', () => {
    expect(records).toMatch(/\) : phone \? \(\s*<PhoneRecords /);
    expect(records).not.toContain('phoneCards(');
    // every value on a card carries its column's name
    expect(records).toMatch(/<Typography variant="caption" color="text.secondary" component="div"[^>]*>\{c\.label\}<\/Typography>/);
  });

  it('each card is headed by who or what it is about, with the rank as a badge', () => {
    const key = (set: keyof typeof COLUMNS) => leadColumn(COLUMNS[set])?.key;
    expect(key('agency')).toBe('agency'); // not Rank, which led the folded table
    expect(key('agencyContacted')).toBe('agency');
    expect(key('customer')).toBe('customer');
    expect(key('task')).toBe('title');
    expect(key('seller')).toBe('seller');
    expect(key('project')).toBe('project');
    expect(key('communication')).toBe('agency');
    expect(leadColumn([{ key: 'date', kind: 'date' }])?.key).toBe('date');
    expect(leadColumn([])).toBeUndefined();
    expect(records).toContain("`#${r.cells[rank.key]}`");
    expect(records).toContain('const fields = cols.filter((c) => c !== lead && c !== rank);');
  });

  it('numbers are always shown, even 0; empty text is left out; long text and reports take the whole width', () => {
    expect(isEmptyCell(0)).toBe(false);
    expect(isEmptyCell('')).toBe(true);
    expect(isEmptyCell(null)).toBe(true);
    expect(isEmptyCell(undefined)).toBe(true);
    expect(records).toMatch(/!isEmptyCell\(r\.cells\[c\.key\]\) \|\| isSummed\(c\.kind\) \|\| c\.kind === 'percent'/);
    expect(isWideCell({ kind: 'report' }, null)).toBe(true);
    expect(isWideCell({ kind: 'text' }, 'Top-performing, Bring the most customers')).toBe(true);
    expect(isWideCell({ kind: 'text' }, 'C001665')).toBe(false);
    expect(isWideCell({ kind: 'number' }, 2)).toBe(false);
  });

  it('nothing is wider than the screen, the card opens the record like a row, and the totals come last', () => {
    expect(records).toContain("gridTemplateColumns: 'repeat(auto-fill, minmax(132px, 1fr))'");
    expect(records).toContain("overflowWrap: 'anywhere'");
    expect(records).toContain('onClick={go ? () => onOpen(go) : undefined}');
    expect(records).toContain('<RowActions row={r} onDone={onChanged} />');
    expect(records).toContain('Total of {num(total)}');
    // the full-screen box is solid on a phone, so the page behind does not show through the cards
    expect(records).toContain("PaperProps={phone ? { sx: { bgcolor: 'background.paper', backdropFilter: 'none' } } : undefined}");
  });

  it('on a computer the text columns keep a readable width, so a name or its classes do not run to five lines', () => {
    expect(records).toContain("c === lead ? 200 : 150");
    expect(records).toContain('minWidth: textWidth(c), maxWidth: 360');
  });

  it('on a phone the long "how it is counted" waits behind a link; a computer keeps it in view', () => {
    expect(records).toContain("{howOpen ? 'Hide how these are counted' : 'How these are counted'}");
    expect(records).toMatch(/<Collapse in=\{howOpen\}>/);
    expect(records).toMatch(/: <Typography variant="body2" color="text.secondary" sx=\{\{ mb: 1 \}\}>\{answer\.counts\}<\/Typography>\)\}/);
    // the form of the toggle is the box's own state, not a step of the history
    expect(records).toContain('const [howOpen, setHowOpen] = useState(false);');
  });
});
