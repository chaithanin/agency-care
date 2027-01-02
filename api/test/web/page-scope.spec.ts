import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import {
  NO_SCOPE, datesLabel, datesOk, matchPerson, readScope, samePerson, scopeKey, scopeOn,
} from '../../../web/src/components/pageBar/pageScope.rules';
import { presetRange } from '../../../web/src/components/dateRangePresets';

/**
 * Owner, 2026-12-30, a phone screenshot of the + Add sheet with two marks in its header: "Please add
 * here button to search from date to date that it will control the page you are at and add option to
 * search by user seller. And see data according to the details you search in the main page control".
 * Asked: "Same on every page" (one choice, every page, until cleared) and "Every page, in batches".
 */
const SRC = join(__dirname, '../../../web/src');
const web = (p: string) => readFileSync(join(SRC, p), 'utf8');

describe('the rules of the one choice of days and seller', () => {
  it('reads back only a whole choice: a bad shape, a half range, a backwards range or a nameless seller is dropped', () => {
    expect(readScope(null)).toEqual(NO_SCOPE);
    expect(readScope('not json')).toEqual(NO_SCOPE);
    expect(readScope('"a string"')).toEqual(NO_SCOPE);
    expect(readScope(JSON.stringify({ dates: { from: '2026-12-01' } }))).toEqual(NO_SCOPE);
    expect(readScope(JSON.stringify({ dates: { from: '2026-12-15', to: '2026-12-01' } }))).toEqual(NO_SCOPE);
    expect(readScope(JSON.stringify({ dates: { from: '2026-13-01', to: '2026-13-05' } }))).toEqual(NO_SCOPE);
    expect(readScope(JSON.stringify({ seller: { id: 'u1', name: '  ' } }))).toEqual(NO_SCOPE);
    expect(readScope(JSON.stringify({ seller: { id: '', name: 'Busaba' } }))).toEqual(NO_SCOPE);
    expect(readScope(JSON.stringify({ dates: { from: '2026-12-01', to: '2026-12-15' }, seller: { id: 'u1', name: ' Busaba ' } })))
      .toEqual({ dates: { from: '2026-12-01', to: '2026-12-15' }, seller: { id: 'u1', name: 'Busaba' } });
    // one part good, the other not: the good part stays
    expect(readScope(JSON.stringify({ dates: { from: '2026-12-01', to: '2026-12-01' }, seller: { id: 7 } })))
      .toEqual({ dates: { from: '2026-12-01', to: '2026-12-01' }, seller: null });
  });

  it('a range is two days, From not after To', () => {
    expect(datesOk({ from: '2026-12-01', to: '2026-12-01' })).toBe(true);
    expect(datesOk({ from: '2026-12-02', to: '2026-12-01' })).toBe(false);
    expect(datesOk({ from: '', to: '2026-12-01' })).toBe(false);
    expect(datesOk(null)).toBe(false);
  });

  it('is kept per account, so a shared phone never hands one person’s choice to another', () => {
    expect(scopeKey('u1')).toBe('agencyCare.pageScope.v1.u1');
    expect(scopeKey('u2')).not.toBe(scopeKey('u1'));
    expect(scopeKey(null)).toBeNull();
  });

  it('finds the page’s own person by id, else by a name only one person has; never a namesake', () => {
    const people = [{ id: 'e1', name: 'Busaba Test' }, { id: 'e2', name: 'Somchai' }, { id: 'e3', name: 'Nina' }, { id: 'e4', name: 'nina' }];
    expect(matchPerson(people, { id: 'e2', name: 'whoever' })?.id).toBe('e2');
    expect(matchPerson(people, { id: 'u9', name: '  busaba   test ' })?.id).toBe('e1');
    expect(matchPerson(people, { id: 'u9', name: 'Nina' })).toBeNull(); // two people are called Nina
    expect(matchPerson(people, { id: 'u9', name: 'Nobody' })).toBeNull();
    expect(matchPerson(people, null)).toBeNull();
    expect(matchPerson(undefined, { id: 'e1', name: 'Busaba Test' })).toBeNull();
  });

  it('the same person is the same id or the same name', () => {
    expect(samePerson({ id: 'u1', name: 'A' }, { id: 'u1', name: 'B' })).toBe(true);
    expect(samePerson({ id: 'u1', name: 'Busaba' }, { id: 'e1', name: 'busaba' })).toBe(true);
    expect(samePerson({ id: 'u1', name: 'A' }, { id: 'u2', name: 'B' })).toBe(false);
    expect(samePerson(null, null)).toBe(true);
    expect(samePerson(null, { id: 'u1', name: 'A' })).toBe(false);
  });

  it('says the days as short as they read, or the preset’s own name', () => {
    expect(datesLabel(presetRange('this_month'))).toBe('This Month');
    expect(datesLabel(presetRange('last_week'))).toBe('Last Week');
    expect(datesLabel({ from: '2025-12-05', to: '2025-12-05' }, '2026-12-30')).toBe('5 Dec 2025');
    expect(datesLabel({ from: '2025-11-01', to: '2025-11-15' }, '2025-12-30')).toBe('1–15 Nov');
    expect(datesLabel({ from: '2025-11-28', to: '2025-12-05' }, '2025-12-30')).toBe('28 Nov – 5 Dec');
    expect(datesLabel({ from: '2025-11-28', to: '2025-12-05' }, '2026-12-30')).toBe('28 Nov – 5 Dec 2025');
    expect(datesLabel({ from: '2025-12-28', to: '2026-01-03' }, '2026-12-30')).toBe('28 Dec 2025 – 3 Jan 2026');
  });

  it('is on when either part is chosen', () => {
    expect(scopeOn(NO_SCOPE)).toBe(false);
    expect(scopeOn({ dates: { from: '2026-12-01', to: '2026-12-02' }, seller: null })).toBe(true);
    expect(scopeOn({ dates: null, seller: { id: 'u1', name: 'A' } })).toBe(true);
  });
});

describe('where the choice is made and shown', () => {
  const bar = web('components/pageBar/PageBar.tsx');
  const add = web('components/pageBar/AddAnything.tsx');
  const scope = web('components/pageBar/PageScope.tsx');

  it('the + Add sheet’s header has Dates and Seller, where the owner marked them; they open in the sheet', () => {
    expect(add).toContain("{panel === 'menu' && <ScopeButtons />}");
    expect(scope).toContain('aria-label="Dates for every page"');
    expect(scope).toContain('aria-label="Seller for every page"');
    expect(add).toContain("{panel === 'dates' && <Box sx={{ overflowY: 'auto' }}><ScopeDatesPanel onDone={() => setSheet(false)} /></Box>}");
    expect(add).toContain("{panel === 'seller' && <Box sx={{ overflowY: 'auto' }}><ScopeSellerPanel onDone={() => setSheet(false)} /></Box>}");
    expect(add).toContain('aria-label="Back to Add"');
    // + Add itself is unchanged: a task, information, the requests
    expect(add).toContain("{open === 'task' && <AddTaskDialog open");
    expect(add).toContain('<ListItemText primary="Information"');
  });

  it('the bar shows the choice over its search while it is on, a press opens it, x clears it', () => {
    expect(bar).toContain('<PageScopeProvider>{children}</PageScopeProvider>');
    // the bar is at the bottom of the screen (2026-12-30): the line is its top row, nearest the page
    const toolbar = bar.slice(bar.indexOf('role="toolbar"'));
    expect(toolbar.indexOf('<ScopeLine />')).toBeGreaterThan(-1);
    expect(toolbar.indexOf('<ScopeLine />')).toBeLessThan(toolbar.indexOf('aria-label="Open navigation menu"'));
    expect(scope).toContain('if (!ctx || !scopeOn(ctx.scope)) return null;');
    expect(scope).toContain("onClick={() => setPanel('dates')}");
    expect(scope).toContain('onDelete={() => setScope((s) => ({ ...s, dates: null }))}');
    expect(scope).toContain('onDelete={() => setScope((s) => ({ ...s, seller: null }))}');
  });

  it('the sellers offered are the sellers and closers this person may see, each with their face', () => {
    expect(scope).toContain("api.get<ScopePerson[]>('/users/options', { params: { role: 'sales,closer', viewable: 'true' } })");
    expect(scope).toContain('<StaffName name={p.name} userId={p.id} size={28} />');
    expect(scope).toContain('avatar={<Avatar src={faceOf(photos, scope.seller)}>{initialsOf(scope.seller.name)}</Avatar>}');
    expect(scope).toContain('primary="All sellers"');
  });

  it('a page that has no dates or seller says so, and the choice still waits for the pages that do', () => {
    expect(scope).toContain('{!takes.dates && (');
    expect(scope).toContain('This page has no dates of its own.');
    expect(scope).toContain('{!takes.seller && (');
    expect(scope).toContain('This page has no seller filter.');
  });

  it('nothing applies off the phone: on a computer every page keeps its own filters', () => {
    expect(scope).toContain('const on = !!ctx && inBar;');
    expect(scope.match(/if \(!on \|\| /g)?.length).toBeGreaterThanOrEqual(3);
    expect(scope).toContain("if (!on || !ctx || !dv || !ctx.scope.dates || !datesOk(dv) || sameDates(dv, ctx.scope.dates)) return;");
    expect(scope).toContain('if (!on || !ctx || !s || !ctx.scope.seller) return;');
  });

  it('is kept on the phone per account, and an account change reads its own', () => {
    expect(scope).toContain('const key = scopeKey(user?.id);');
    expect(scope).toContain('safeWrite(key, scopeOn(v) ? JSON.stringify(v) : null)');
    expect(scope).toContain('setScopeState(readScope(key ? safeRead(key) : null));');
  });
});

/**
 * Batch 1: the most-used pages with days or a seller of their own. `seller` is what their filter is
 * keyed by - the choice is found among the page's own people by id, else by name.
 */
const PLACES: { file: string; dates: string; seller?: string }[] = [
  { file: 'pages/HomePage.tsx', dates: 'setFeedFrom(d.from); setFeedTo(d.to);', seller: 'set: (_id, who) => setFeedPerson(who)' },
  { file: 'pages/DashboardPage.tsx', dates: 'setFrom(d.from); setTo(d.to);', seller: "set: (id) => setSeller(id ?? '')" },
  { file: 'pages/ManagementDashboardPage.tsx', dates: 'set({ from: d.from, to: d.to })', seller: "set({ sellerId: id ?? '' })" },
  { file: 'pages/PaymentsPage.tsx', dates: 'dates: { value: dates, set: setDates }', seller: 'setSellers(id ? [id] : [])' },
  { file: 'pages/DepositTrackingPage.tsx', dates: 'dates: { value: dates, set: setDates }', seller: 'setReps(id ? [id] : [])' },
  { file: 'pages/LeadsRegistrationReportPage.tsx', dates: 'dates: { value: dates, set: setDates }', seller: 'setOwners(id ? [id] : [])' },
  { file: 'pages/SaleAssessmentPage.tsx', dates: 'dates: { value: dates, set: setDates }', seller: 'setSellers(id ? [id] : [])' },
  { file: 'pages/BookingPage.tsx', dates: 'setBkFrom(d.from); setBkTo(d.to);', seller: 'setBkSellers(id ? [id] : [])' },
  { file: 'pages/SalesDashboardTab.tsx', dates: 'setFrom(d.from); setTo(d.to);', seller: "set: (_id, who) => setFilterSeller(who?.name ?? '')" },
  { file: 'pages/OfficeVisitsPage.tsx', dates: 'setFrom(d.from); setTo(d.to);', seller: 'set: (_id, who) => setSaleId(who)' },
  { file: 'pages/VisitSummaryReportPage.tsx', dates: 'setFrom(d.from); setTo(d.to);', seller: "set: (id) => setEmployeeId(id ?? '')" },
  { file: 'pages/DealsPage.tsx', dates: 'setDateFrom(d.from); setDateTo(d.to);', seller: "set: (id) => setOwnerId(id ?? '')" },
  { file: 'pages/AppointmentPage.tsx', dates: 'setFilterFrom(d.from); setFilterTo(d.to);', seller: 'setFilterSellers(id ? [id] : [])' },
  { file: 'pages/PlansPage.tsx', dates: 'setDateFrom(d.from); setDateTo(d.to);', seller: 'setFilterEmployees(id ? [id] : [])' },
  { file: 'pages/AgencyScorePage.tsx', dates: "setPeriod({ kind: 'range', from: d.from, to: d.to })" },
  { file: 'pages/SalesHoldingPage.tsx', dates: 'setRange({ from: d.from, to: d.to })' },
];

/** What makes a page connected: the hook, called before any early return of the component it is in. */
function connected(src: string, place: { dates: string; seller?: string }): string[] {
  const wrong: string[] = [];
  const at = src.indexOf('usePageScope({');
  if (at < 0) return ['no usePageScope'];
  if (!src.includes("import { usePageScope } from '../components/pageBar/PageScope';")) wrong.push('not imported');
  const call = src.slice(at, src.indexOf('\n  });', at));
  if (!call.includes(place.dates)) wrong.push(`dates not set (${place.dates})`);
  if (place.seller && !src.slice(at).includes(place.seller)) wrong.push(`seller not set (${place.seller})`);
  // hooks run in the same order every render: none after a `return` of the component
  const before = src.slice(0, at);
  const comp = Math.max(before.lastIndexOf('\nexport default function '), before.lastIndexOf('\nfunction '));
  if (/\n {2}(if \([^\n]*\) )?return\b/.test(before.slice(comp))) wrong.push('after an early return');
  return wrong;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

describe('the pages that follow the choice (batch 1)', () => {
  it.each(PLACES)('$file puts the chosen days (and seller) into its own filters', (place) => {
    expect(connected(web(place.file), place)).toEqual([]);
  });

  it('every page calling usePageScope is in this list, so a new one is checked too', () => {
    const calling = walk(SRC).filter((f) => !f.includes(join('components', 'pageBar')) && readFileSync(f, 'utf8').includes('usePageScope({'))
      .map((f) => relative(SRC, f).split('\\').join('/')).sort();
    expect(calling).toEqual(PLACES.map((p) => p.file).sort());
  });

  it('NEGATIVE: the check catches a page that does not set its days, misses the seller, or calls the hook after a return', () => {
    const home = web('pages/HomePage.tsx');
    const place = PLACES[0];
    expect(connected(home.replace('setFeedFrom(d.from); setFeedTo(d.to);', 'void d;'), place)).toContain(`dates not set (${place.dates})`);
    expect(connected(home.replace('set: (_id, who) => setFeedPerson(who)', 'set: () => undefined'), place)).toContain(`seller not set (${place.seller})`);
    expect(connected(home.replace(/usePageScope\(\{/, 'if (!user) return null;\n  usePageScope({'), place)).toContain('after an early return');
    expect(connected(home.split('usePageScope({').join('noScope({'), place)).toEqual(['no usePageScope']);
  });

  it('a page shows its seller part only where it shows its own seller filter', () => {
    expect(web('pages/PaymentsPage.tsx')).toContain('seller: management ? {');
    expect(web('pages/SaleAssessmentPage.tsx')).toContain('seller: isReviewer ? {');
    expect(web('pages/BookingPage.tsx')).toContain('seller: manage ? {');
    expect(web('pages/OfficeVisitsPage.tsx')).toContain('seller: isAdmin ? {');
    expect(web('pages/PlansPage.tsx')).toContain('seller: isManager ? {');
  });
});
