import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Agency Performance page (owner, 2026-11-30, from screenshots of /agencies?section=performance):
 *  1. "a search box next to the project dropdown, so we can search by agency name or key words
 *     name or unit number";
 *  2. clicking an agency name opens that agency's profile, and each row can "assign a task to the
 *     seller or manager to contact this agency".
 *
 * What was wrong: there was no search at all, the agency name was plain text (the only way to the
 * profile was through the deals dialog's title), and raising a follow-up meant leaving the report,
 * finding the agency and opening its Add task button by hand.
 *
 * What these prove - by reading the page, since the web app has no test runner of its own:
 *  - the search is SENT to the server (`?q=`), debounced, and never applied to the rows in the
 *    browser - so the Grand Total row is the server's total of the matching deals, never the
 *    unfiltered total sitting above a filtered table;
 *  - an empty result says "No agency matches" and keeps the box on screen;
 *  - the name links to the existing profile route, without also opening the deals dialog;
 *  - the task button reuses the agency profile's own AddTaskDialog and route, pre-filled with
 *    "Contact <agency>" and the row's seller as an EMPLOYEE id.
 */
const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8').replace(/\r\n/g, '\n');
const page = web('pages', 'AgencyPerformancePage.tsx');
const dialog = web('components', 'AddTaskDialog.tsx');
const detail = web('pages', 'AgencyDetailPage.tsx');

describe('the search box', () => {
  it('sits in the same row as the project picker, and outside the empty branch', () => {
    const row = page.slice(page.indexOf('PROJECT</Typography>') - 400, page.indexOf('PROJECT</Typography>') + 900);
    expect(row).toContain('<SearchField value={typed} onChange={setTyped}');
    // rendered before the loading / empty / table branch, so a search matching nothing can be changed
    expect(page.indexOf('<SearchField')).toBeLessThan(page.indexOf('<LoadError'));
    // NEGATIVE - no longer hidden when the project list has not loaded
    expect(page).not.toMatch(/\{allProjects\.length > 0 && \(\n\s*<Stack direction="row" gap=\{1\} alignItems="center" flexWrap="wrap" mb=\{1\.5\}>/);
  });

  it('is sent to the server as ?q=, after a pause, and reloads when it changes', () => {
    expect(page).toContain('if (search) params.q = search;');
    expect(page).toMatch(/setTimeout\(\(\) => setQ\(typed\.trim\(\)\), \d+\)/);
    // the "not sold" filter (2026-12-03) is one more thing that reloads the report, and so is the
    // Seller / Closer / Both switch (2026-12-15, #41)
    expect(page).toContain("useEffect(() => { load(picked, project, q, onlyUnsold, seller?.id ?? '', sellerRole); }, [load, picked, project, q, onlyUnsold, seller, sellerRole]);");
  });

  it('only the newest answer is shown - a slow "ann" cannot overwrite "anna"', () => {
    expect(page).toContain('const mine = ++seq.current;');
    expect(page).toContain('if (mine !== seq.current) return;');
  });

  it('NEVER filters the rows in the browser - the Grand Total stays the server total of what is shown', () => {
    expect(page).not.toMatch(/data\.agencies\.filter\(/);
    expect(page).not.toMatch(/agencies\.reduce\(/);
    expect(page).toContain('{data.grandTotal.total.toLocaleString(\'en-US\')}');
    expect(page).toContain('{data.agencies.map((a) => (');
  });

  it('says "No agency matches" when the search finds nothing, with a way back', () => {
    expect(page).toContain('title="No agency matches"');
    expect(page).toMatch(/!data\.agencies\.length && q \? \(/);
    expect(page).toContain("onClick={() => setTyped('')}>Clear search</Button>");
  });

  it('the deals dialog uses the row\'s search, so its list adds up to the number clicked', () => {
    expect(page).toContain("q={q} sellerId={seller?.id ?? ''} onClose={() => setOpened(null)}");
    expect(page).toContain('if (q) params.q = q;');
    // the Seller / Closer / Both switch too (2026-12-15, #41)
    expect(page).toContain('}, [agency.agencyId, years, project, q, sellerId, sellerRole]);');
  });

  it('the year chips are not rebuilt from a searched answer', () => {
    expect(page).toContain('if (r.data.availableYears?.length && !search && !sellerId) setAllYears(r.data.availableYears);');
  });
});

describe('agency name opens the profile', () => {
  it('links to the existing agency route - the one the deals dialog and RecordActions use', () => {
    expect(page).toMatch(/<MuiLink component=\{RouterLink\} to=\{`\/agencies\/\$\{a\.agencyId\}`\}/);
    expect(web('components', 'RecordActions.tsx')).toContain('navigate(`/agencies/${r.agencyId}`)');
  });

  it('without also opening the deals dialog under it', () => {
    const link = page.slice(page.indexOf('to={`/agencies/${a.agencyId}`}'), page.indexOf('to={`/agencies/${a.agencyId}`}') + 200);
    expect(link).toContain('e.stopPropagation()');
    // the rest of the row still opens the deals, as before
    expect(page).toMatch(/onClick=\{\(\) => setOpened\(a\)\}/);
  });

  it('the "No agency recorded" row has no profile, so it is plain text', () => {
    expect(page).toMatch(/\{a\.agencyId \? \(\n\s*<MuiLink[\s\S]{0,400}\) : a\.name\}/);
  });
});

describe('assign a task to contact the agency', () => {
  it('reuses the agency profile\'s AddTaskDialog - no second task system', () => {
    expect(page).toContain("import AddTaskDialog from '../components/AddTaskDialog';");
    expect(detail).toContain('<AddTaskDialog open={taskOpen}');
    // NEGATIVE - the page does not post tasks itself
    expect(page).not.toContain("'/tasks'");
  });

  it('pre-fills the agency, a "Contact <agency>" title and the row\'s seller', () => {
    const use = page.slice(page.indexOf('<AddTaskDialog open onClose={() => setTaskFor(null)}'));
    expect(use).toContain('agencyId={taskFor.agencyId}');
    expect(use).toContain('defaultTitle={`Contact ${taskFor.name}`}');
    expect(use).toContain('defaultAssignedToId={taskFor.sellerEmployees?.[0]?.id}');
  });

  it('the button is on rows with an agency only, and does not open the deals dialog', () => {
    expect(page).toMatch(/\{a\.agencyId && \(\n\s*<Tooltip title="Assign a task to contact this agency">/);
    expect(page).toContain('onClick={(e) => { e.stopPropagation(); setTaskFor(a); }}');
  });

  it('the dialog pre-selects the assignee only when it can name them', () => {
    // an employee id, applied only if the picker lists that employee (a resigned seller is not)
    expect(dialog).toContain('defaultAssignedToId?: string;');
    // 2026-12-05: the preset becomes the first (responsible) person of the people on the task
    expect(dialog).toContain('const pre = defaultAssignedToId ? list.find((e) => e.id === defaultAssignedToId) : undefined;');
    expect(dialog).toContain('if (pre) setPeople([pre]);');
    // it posts the agency to the same route the profile's button uses
    expect(dialog).toMatch(/api\.post\(postTo \?\? \(dealId \? `\/deals\/\$\{dealId\}\/tasks` : '\/tasks'/);
    expect(dialog).toContain('{ customerLeadId, depositId, onboardingId, customerName }');
    expect(dialog).toContain('agencyId: agencyId ?? agency?.id ?? undefined,');
  });

  it('NEGATIVE - a caller that passes no default keeps its old behaviour', () => {
    // the reset is guarded: the profile's own dialog (no default) does not lose a pick on reopen
    expect(dialog).toContain('if (defaultAssignedToId) setPeople([]);');
    expect(detail).not.toContain('defaultAssignedToId');
  });
});
