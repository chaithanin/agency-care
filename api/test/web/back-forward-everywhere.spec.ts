import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { backGoesBack, isFormPath } from '../../../web/src/utils/pageState';

/**
 * Back and Forward go to where you were, on every page (owner, 2026-12-26, with the Management
 * Dashboard's records open: "fix in this page and in every page in agency care ... the back and front
 * action its now not working ... its not save the place where we been and take us to the new place ...
 * if we click click and than want to go back send us to the back page we been"; asked to make it a
 * skill: .claude/skills/back-forward/SKILL.md).
 *
 * What was wrong, seen on a stand-in: an agency opened from the dashboard's records had a "Back to
 * agencies" arrow that opened the Agencies list - a new place; with a list of records open, Back left
 * the whole page instead of closing the list; the agency profile forgot its tab. Three rules now:
 *
 *   1. an in-page "Back to …" is Back whenever this tab has a page of ours behind (useBackTo,
 *      `backGoesBack`); only a page opened afresh, or one with a form behind it, opens the list;
 *   2. a box you read and may leave (records, a history, an activity, a feed card) is a step of the
 *      history: `usePageState(name, closed, { step: true })` - Back closes it, Forward opens it, Back
 *      from a page opened out of it finds it open, searched and scrolled as it was;
 *   3. a page's tab is remembered (usePageState), and a form gives way to what it saved
 *      (`navigate(record, { replace: true })`).
 *
 * The parts that cannot be read from source (the history itself) were clicked through on a stand-in
 * API; the sweep is held by the counts at the bottom, which may only go down.
 */
const ROOT = join(__dirname, '..', '..', '..');
const WEB = join(ROOT, 'web', 'src');
const read = (...p: string[]) => readFileSync(join(WEB, ...p), 'utf8');

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsxFiles(p));
    else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) out.push(p);
  }
  return out;
}
const rel = (f: string) => relative(WEB, f).replace(/\\/g, '/');

describe('an in-page "Back to …" goes where you came from', () => {
  it('Back whenever a page of ours is behind: a list, a report, a dashboard, a box of records', () => {
    expect(backGoesBack({ k: 'a', p: '/agencies' })).toBe(true);
    expect(backGoesBack({ k: 'a', p: '/management-dashboard' })).toBe(true);
    expect(backGoesBack({ k: 'a', p: '/agency-score' })).toBe(true);
    expect(backGoesBack({ k: 'a', p: '/home' })).toBe(true);
  });
  it('the list only when nothing of ours is behind (a LINE link, a new tab)', () => {
    expect(backGoesBack(null)).toBe(false);
    expect(backGoesBack({ k: 'a', p: '' })).toBe(false);
  });
  it('never Back into the form that made the record', () => {
    for (const p of ['/docs/new', '/pr/create', '/pr/12/edit', '/agency-care/promotions/create', '/agency-care/promotions/9/edit', '/docs/7/edit/', '/agencies/12/form']) {
      expect(isFormPath(p)).toBe(true);
      expect(backGoesBack({ k: 'a', p })).toBe(false);
    }
    for (const p of ['/news', '/agencies/new-acquisition', '/editors', '/agencies/12']) expect(isFormPath(p)).toBe(false);
  });
  it('useBackTo asks the rule, and still opens a new tab on Ctrl-, Cmd-, Shift- or middle-click', () => {
    const src = read('hooks', 'useBackTo.ts');
    expect(src).toContain('if (backGoesBack(historyStepBehind())) {\n      navigate(-1);');
    expect(src).not.toContain('behind.p === target');
    expect(src).toContain("if (e && onLink && ((e.button ?? 0) !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;");
  });
  it('no Back arrow opens a fixed page by itself: they all go through useBackTo', () => {
    const fixed: string[] = [];
    for (const f of tsxFiles(WEB)) {
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/ArrowBack/.test(line) && /\b(navigate|nav)\(\s*[`'"]\//.test(line)) fixed.push(`${rel(f)}:${i + 1}`);
      });
    }
    expect(fixed).toEqual([]);
    expect(tsxFiles(WEB).filter((f) => readFileSync(f, 'utf8').includes('useBackTo(')).length).toBeGreaterThanOrEqual(19);
  });
});

describe('a box you read is a step of the history', () => {
  const hook = read('hooks', 'usePageState.ts');
  const nav = readFileSync(join(WEB, 'utils', 'navMemory.ts'), 'utf8');
  it('usePageState takes `step: true` and gives a third setter that adds no step', () => {
    expect(hook).toContain('options: { url?: string | boolean; remember?: boolean; step?: boolean } = {}');
    expect(hook).toContain('): [T, Dispatch<SetStateAction<T>>, Dispatch<SetStateAction<T>>] {');
    expect(hook).toContain('return [value, stepped ? setStepped : setValue, setValue];');
  });
  it('opening adds a step for the same address; closing on the page steps back over it', () => {
    expect(hook).toMatch(/if \(opens && !wasOpen\) \{\s*openStep\(nav\.current, name\);/);
    expect(hook).toContain('} else if (!opens && wasOpen && closeStep(nav.current, name, () => setValue(v))) {');
    expect(nav).toContain("export const STEP_MARK = 'acStep';");
    expect(nav).toMatch(/navigate\(\{ pathname, search, hash \}, \{ state \}\);/);
    expect(nav).toMatch(/if \(!usr \|\| typeof usr !== 'object' \|\| usr\[STEP_MARK\] !== name\) return false;/);
    expect(nav).toContain('if (!behind || behind.p !== window.location.pathname) return false;');
  });
  it('a box shown once per row shares one name, and the rows not clicked take its value (Forward reopens it)', () => {
    // Seen on the stand-in: records → a row's "Communication history" → Back → Forward found it closed,
    // because every other row wrote its own "closed" over the step the clicked row had just added.
    expect(hook).toContain("if (stepped && navigationType === 'PUSH' && was.path === location.pathname) {");
    expect(hook).toMatch(/const own = navStore\.get\(location\.key, location\.pathname, name\);\s*const v = own\.found \? fitValue\(own\.value, base\) : undefined;/);
    const rows = read('components', 'intelligence', 'RowActions.tsx');
    expect(rows).toContain("const open: Open = opened && opened.id === row.id ? opened.what : null;");
  });
  it('a link in a box that closes it and opens its page lands on that page, and Back finds the box', () => {
    // A Back sent at once would land after the page the link opened, and bring the box back.
    expect(nav).toMatch(/setTimeout\(\(\) => \{\s*if \(historyIndex\(\) === at\) \{ navigate\(-1\); return; \}\s*if \(closing && closing\.from === from\) closing = null;\s*inPlace\(\);/);
    expect(nav).not.toMatch(/closingTimer = setTimeout\(\(\) => \{ closing = null; \}, 1500\);\s*navigate\(-1\);/);
  });
  it('what the closing click also changes lands on the step Back returns to', () => {
    expect(nav).toMatch(/const from = historyKey\(\);[\s\S]{0,120}closing = \{ from, to: behind\.k \};/);
    expect(hook).toContain('const key = stepTarget(where.current.key);');
    expect(nav).toMatch(/export function queueParam\([^)]*\): void \{\s*navigateFn = navigate;\s*key = stepTarget\(key\);/);
    expect(read('components', 'NavigationMemory.tsx')).toMatch(/here\.current = now;\s*stepSettled\(\);/);
  });
  it('an open box keeps its scroll, apart from the page\'s own tables', () => {
    const mem = read('components', 'NavigationMemory.tsx');
    expect(mem).toContain("'.MuiDialog-root .MuiDialogContent-root'");
    expect(mem).toContain('const OPEN_BASE = 1000;');
    expect(mem).toContain('const el = els.get(i);');
  });

  // The owner's four places first (AskUserQuestion, 2026-12-26), then the rest of the app.
  it.each([
    ['pages/ManagementDashboardPage.tsx', "usePageState<Drill | null>('mgmt.drill', null, { step: true })"],
    ['components/intelligence/RowActions.tsx', "'rowActions.open', null, { step: true }"],
    ['components/agency/AgencyActivityCharts.tsx', "usePageState<Drill | null>('scoreReport.chartsDrill', null, { step: true })"],
    ['pages/AgencyScorePage.tsx', "usePageState<RecordsOf | null>('score.records', null, { step: true })"],
    ['pages/AgencyScorePage.tsx', "'score.agencies', null, { step: true }"],
    ['pages/AgencyScorePage.tsx', "'score.sheet', null, { step: true }"],
    ['components/AgencyScoreRecords.tsx', "usePageState<RecordRow | null>('scoreRecords.history', null, { step: true })"],
    ['components/AgencyScoreRecords.tsx', "usePageState('scoreRecords.q', '')"],
    ['pages/AgencyDetailPage.tsx', "usePageState<string | null>('agency.figure', null, { step: true })"],
    ['pages/AgencyDetailPage.tsx', "usePageState<TabName>('agency.tab', () => {"],
    ['pages/AgencyMatrixPage.tsx', "usePageState('matrix.historyOpen', false, { step: true })"],
    ['pages/AgencyMatrixPage.tsx', "usePageState<string | null>('matrixHistory.agency', null, { step: true })"],
    ['pages/HomePage.tsx', "usePageState<string | null>('home.feedOpen', null, { step: true })"],
  ])('%s: %s', (file, text) => {
    expect(read(...file.split('/'))).toContain(text);
  });

  it('a box a link opened (?feed=<id>) opens where it is, adding no step', () => {
    expect(read('pages', 'HomePage.tsx')).toContain('useEffect(() => { if (feedParam) setFeedDetailHere(feedParam); }, [feedParam, setFeedDetailHere]);');
  });
  it('a list that comes back with Back keeps its own search; another number pressed starts unsearched', () => {
    const src = read('components', 'AgencyScoreRecords.tsx');
    expect(src).toContain("const [forKey, setForKey] = usePageState('scoreRecords.for', '');");
    expect(src).toContain('if (!openKey || openKey === forKey) return;');
    expect(src).not.toContain("useEffect(() => { setQuery(''); setDates(NO_DATES); setHistory(null); }, [open]);");
  });
});

describe('a form gives way to what it saved', () => {
  it.each([
    ['pages/DocCreatePage.tsx', 'navigate(`/docs/${newId}`, { replace: true });'],
    ['pages/PrFormPage.tsx', 'navigate(`/pr/${res.data.id}`, { replace: true });'],
    ['pages/PrFormPage.tsx', 'navigate(`/pr/${id}`, { replace: true });'],
    ['pages/AgencyPromotionFormPage.tsx', 'navigate(`/agency-care/promotions/${data.id}`, { replace: true });'],
    ['materials/PortalPages.tsx', 'nav(`/agency-portal/requests/${id}`, { replace: true })'],
  ])('%s', (file, text) => {
    expect(read(...file.split('/'))).toContain(text);
  });
});

/*
 * The sweep, held by counts that may only go down (lower them when you convert one).
 *
 * TAB_STATE: a page's tab or view in plain `useState` - forgotten on Back.
 * READ_BOX_STATE: a box whose name says it is read (a view, details, history, records, a drill, a
 * preview), opened from plain `useState` - Back leaves the page under it, and a page opened out of it
 * comes Back to it closed. Forms (edit, create, add, delete, cancel, confirm) are not counted.
 */
const TAB_STATE = /const \[(tab|activeTab|view|section)\w*, set\w+\] = useState\b/;
const STATE_VAR = /const \[(\w+), set\w+\] = useState(?:<[^>]*>)?\((null|false)\)/;
const READ_NAME = /(view|detail|history|record|drill|opened|preview|timeline|viewing|shown|log)/i;
const FORM_NAME = /(edit|create|new|add|delet|cancel|confirm|form|upload|import|assign|reject|approve)/i;

function tabSites(): string[] {
  const out: string[] = [];
  for (const f of tsxFiles(join(WEB, 'pages'))) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => { if (TAB_STATE.test(line)) out.push(`${rel(f)}:${i + 1}`); });
  }
  return out;
}
function readBoxSites(): string[] {
  const out: string[] = [];
  for (const f of tsxFiles(WEB)) {
    const src = readFileSync(f, 'utf8');
    src.split('\n').forEach((line, i) => {
      const m = STATE_VAR.exec(line);
      if (!m || !READ_NAME.test(m[1]) || FORM_NAME.test(m[1])) return;
      const opens = new RegExp(`\\bopen=\\{(!!)?${m[1]}\\b|\\{${m[1]} && \\(?\\s*<\\w*(Dialog|Drawer)`).test(src);
      if (opens) out.push(`${rel(f)}:${i + 1} ${m[1]}`);
    });
  }
  return out;
}

describe('the sweep holds', () => {
  it('detects what it should (controls)', () => {
    expect(TAB_STATE.test("  const [tab, setTab] = useState(0);")).toBe(true);
    expect(TAB_STATE.test("  const [tab, setTab] = usePageState('x.tab', 0);")).toBe(false);
    const m = STATE_VAR.exec('  const [viewing, setViewing] = useState<VisitRecord | null>(null);');
    expect(m?.[1]).toBe('viewing');
    expect(READ_NAME.test('viewing') && !FORM_NAME.test('viewing')).toBe(true);
    expect(FORM_NAME.test('editTask')).toBe(true);
  });
  it('tabs kept in plain state do not grow', () => {
    expect(tabSites().length).toBeLessThanOrEqual(TAB_CEILING);
  });
  it('read boxes kept in plain state do not grow', () => {
    expect(readBoxSites().length).toBeLessThanOrEqual(READ_BOX_CEILING);
  });
});

/**
 * After the sweep of 2026-12-26: 13 -> 7 tabs and 51 -> 30 read boxes. What is left is on purpose -
 * a tab already in the address, a demo page, a box that holds a form, an upload preview, a box whose
 * content is read in its click - and the skill says which stay.
 */
const TAB_CEILING = 7;
const READ_BOX_CEILING = 30;

describe('the skill', () => {
  it('is in the project, with a name and a description that says when to use it', () => {
    const skill = readFileSync(join(ROOT, '.claude', 'skills', 'back-forward', 'SKILL.md'), 'utf8');
    expect(skill).toMatch(/^---\nname: back-forward\ndescription: .+\n---\n/);
    for (const t of ['useBackTo', "{ step: true }", 'usePageState', 'replace: true', 'back-forward-everywhere.spec.ts']) expect(skill).toContain(t);
  });
});
