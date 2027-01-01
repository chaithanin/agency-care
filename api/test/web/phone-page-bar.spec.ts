import { readFileSync } from 'fs';
import { join } from 'path';
import { ADD_REQUESTS, addRequests, pathsOf } from '../../../web/src/components/pageBar/addItems';
import { PICK_ORDER, TAB_TOPICS, shortRange, tabTopics } from '../../../web/src/components/intelligence/intelModel';

/**
 * Owner, 2026-12-29, a phone screenshot of the Management Dashboard's tab bar: "Please make this menu
 * search in every page in the system for mobile version ... searches topics related to each page
 * section easily to find data correct when searching" (every page, in batches; per tab: yes), and
 * "Add an option to add any activity or task or request from the bar easily please".
 */
const web = (p: string) => readFileSync(join(__dirname, '../../../web/src', p), 'utf8');

describe('the page bar on a phone', () => {
  const bar = web('components/pageBar/PageBar.tsx');
  const layout = web('components/Layout.tsx');

  it('is first in every page, below md only, and stays at the top while the page scrolls', () => {
    expect(layout).toContain('<PageBar onSearch={() => setPaletteOpen(true)} onMenu={() => setMobileOpen(true)} menuPaths={menuPaths} />');
    expect(bar).toContain("export const BAR_BELOW = 'md' as const;");
    expect(bar).toContain('if (!inBar || !slot) return null;');
    expect(bar).toMatch(/position: 'sticky', top: 0/);
    expect(bar).toContain('role="toolbar" aria-label="Search, filters and add"');
  });

  it('the menu (☰) is first in it, so it stays at hand while the page scrolls; the top bar no longer has one (owner, 2026-12-29)', () => {
    const row = bar.slice(bar.indexOf('role="toolbar"'), bar.indexOf('<AddAnything'));
    expect(row.indexOf('aria-label="Open navigation menu" onClick={onMenu}')).toBeGreaterThan(-1);
    expect(row.indexOf('aria-label="Open navigation menu"')).toBeLessThan(row.indexOf('aria-label="Search the whole system"'));
    expect(row.indexOf('aria-label="Open navigation menu"')).toBeLessThan(row.indexOf('ref={slot.setRow}'));
    expect(row).not.toMatch(/\{!ownSearch && \(\s*<IconButton aria-label="Open navigation menu"/); // there with the page's own search too
    expect(layout.match(/Open navigation menu/g)).toBeNull();
    expect(layout).not.toContain('MenuRoundedIcon');
    // the drawer it opens is the one the top bar's ☰ opened, below md - where the bar is
    expect(layout).toContain("const mdUp = useMediaQuery(theme.breakpoints.up('md'));");
    expect(layout).toContain('onClose={() => setMobileOpen(false)}');
  });

  it('says its height, so whatever else a page keeps at the top sits under it, and 0px on a computer', () => {
    expect(bar).toContain("root.style.setProperty('--page-bar-h', `${Math.round(b.getBoundingClientRect().height)}px`)");
    expect(bar).toContain("root.style.setProperty('--page-bar-h', '0px')");
  });

  it('a page with no search of its own there has the search of the whole system', () => {
    expect(bar).toContain('{!ownSearch && (');
    expect(bar).toContain('aria-label="Search the whole system"');
    expect(bar).toMatch(/onClick=\{onSearch\}/);
  });

  it('a page puts its search and filters beside + Add and its tabs under them; nothing of it on a computer', () => {
    expect(bar).toContain("export function InPageBar({ children, below = false, search = false }");
    expect(bar).toContain('const el = below ? slot?.below : slot?.row;');
    expect(bar).toContain('return createPortal(children, el);');
  });

  it('+ Add is in it on every page: a task and an activity here, a request on its own page', () => {
    const add = web('components/pageBar/AddAnything.tsx');
    expect(bar).toContain('<AddAnything menuPaths={menuPaths} />');
    expect(add).toContain("{open === 'task' && <AddTaskDialog open");
    expect(add).toContain("{open === 'activity' && <AddVisitDialog open");
    expect(add).toContain('nav(r.to)');
  });
});

describe('Add information, the form of a call, a text, a visit... (Add Visit until 2026-12-29)', () => {
  // owner, 2026-12-29, its title circled: "edit this to be Add information instead of Add Visit, as it
  // makes more sense and link all data" - every button that opens it says the same.
  const dialog = web('components/AddVisitDialog.tsx');
  it('is called Add information, and asks what it was', () => {
    expect(dialog).toContain('>Add information</DialogTitle>');
    expect(dialog).toContain('role="radiogroup" aria-label="What was it?"');
    expect(dialog).not.toMatch(/>Add Visit<|'Save Visit'|'Visit saved'|kind of visit it was/);
  });
  it('every button that opens it says Add information', () => {
    expect(web('components/pageBar/AddAnything.tsx')).toContain('<ListItemText primary="Information"');
    for (const f of ['pages/VisitsPage.tsx', 'components/AgencyVisitsTab.tsx', 'components/AgencyLastVisitCard.tsx']) {
      const src = web(f);
      expect(src).toContain('AddVisitDialog');
      expect(src).toContain('Add information');
      expect(src).not.toContain('Add Visit');
    }
    expect(web('components/agency/AgencyQuickActions.tsx')).toContain('aria-label={`Add information about ${agency.name}`}');
  });
  it('what it saves, and where, is as before: an office visit when they came to us, else an activity', () => {
    // it reads the new visit's id too, so the search chat can open it (2027-01-01)
    expect(dialog).toMatch(/await api\.post(?:<\{ id: string \}>)?\('\/office-visits', \{/);
    expect(dialog).toContain('if (asActivity) { await saveActivity(); return; }');
  });
});

describe('+ Add offers only the requests a person may make', () => {
  it('help, leave and expense, each opening its page with its form open', () => {
    expect(ADD_REQUESTS.map((r) => [r.path, r.to])).toEqual([
      ['/help-requests', '/help-requests?new=1'],
      ['/leave', '/leave?new=1'],
      ['/expenses', '/expenses?new=1'],
    ]);
  });

  it('a request is offered only when its page is in the person\'s menu', () => {
    const menu = pathsOf([{ to: '/leave' }, { to: '/expenses?tab=mine' }, { to: '/agencies' }]);
    expect(addRequests(menu).map((r) => r.key)).toEqual(['leave', 'expense']);
    expect(addRequests(new Set())).toEqual([]);
  });

  it('the menu Layout builds, with its own rules for what a person sees', () => {
    const layout = web('components/Layout.tsx');
    // one list of the pages a person's menu shows: + Add and the pinned pages both go by it
    const at = layout.indexOf('const menuPages: NavEntry[] = isManager');
    expect(at).toBeGreaterThan(-1);
    const rule = layout.slice(at, layout.indexOf('visibleNavItems;', at));
    expect(rule).toContain("(g as { visible?: boolean }).visible !== false");
    expect(rule).toContain('!(it as { adminOnly?: boolean }).adminOnly || isAdmin');
    expect(rule).toContain('!(it as { hidden?: boolean }).hidden');
    expect(layout).toContain('const menuPaths = pathsOf(menuPages);');
  });

  it('Help requests and Leave open their form on ?new=1 and put the address back, as Expenses does', () => {
    for (const page of ['pages/HelpRequestsPage.tsx', 'pages/LeavePage.tsx']) {
      const src = web(page);
      expect(src).toMatch(/\.get\('new'\) !== '1'\) return;/);
      expect(src).toMatch(/rest\.delete\('new'\);/);
      expect(src).toMatch(/\{ replace: true \}\);/);
    }
    expect(web('pages/HelpRequestsPage.tsx')).toContain('setCreateOpen(true);\n    const rest');
    expect(web('pages/LeavePage.tsx')).toContain("setOpenAdd(true); setErr('');\n    const rest");
    expect(web('pages/ExpensePage.tsx')).toMatch(/get\('new'\) !== '1'\) return;/);
  });
});

describe('the Filters button of every page is in the bar on a phone', () => {
  const rf = web('components/ResponsiveFilters.tsx');

  it('ResponsiveFilters puts its button in the bar, with what is chosen on it; in the page without a bar', () => {
    expect(rf).toContain('const barred = inBar && hasBar;');
    expect(rf).toContain('{barred ? (\n        <InPageBar>');
    expect(rf).toContain('{summary || title}');
    expect(rf).toContain('badgeContent={activeCount}');
  });

  it('the Agencies page does not push the page sideways on a phone: its buttons wrap', () => {
    expect(web('pages/AgenciesPage.tsx')).toContain('<Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">');
  });
});

describe('the Management Dashboard on a phone', () => {
  const page = web('pages/ManagementDashboardPage.tsx');

  it('its search, its dates and filters and its tabs are in the bar, and not in the page a second time', () => {
    const inBar = page.slice(page.indexOf('{hasBar ? ('), page.indexOf(') : (', page.indexOf('{hasBar ? (')));
    expect(inBar).toContain('<InPageBar search>');
    expect(inBar).toContain('<SearchField value={filters.q ?? \'\'}');
    expect(inBar).toContain('inBar />');
    expect(inBar).toContain('<InPageBar below>');
    expect(inBar).toContain('aria-label="Dashboard sections"');
    expect(page).toContain('{!hasBar && <IntelFilterPanel');
    expect(page).toContain('withSearch={!inBar}');
  });

  it('the chosen tab stays in sight in the bar', () => {
    expect(page).toContain('const barTabs = useTabInView(section);');
    expect(page).toContain('<Box ref={barTabs}');
  });

  it('the search says what it searches: the tab on screen', () => {
    expect(page).toContain('placeholder={`Search ${sectionLabel.toLowerCase()}…`}');
  });

  it('the dates on the button are as short as they go', () => {
    expect(shortRange('2026-12-01', '2026-12-31')).toBe('1–31 Dec');
    expect(shortRange('2026-12-28', '2027-01-03')).toBe('28 Dec – 3 Jan');
    expect(shortRange('2026-12-05', '2026-12-05')).toBe('5 Dec');
    expect(shortRange('', '')).toBe('');
  });
});

describe('each dashboard tab is searched by its own topics first ("Yes, per tab")', () => {
  it('every tab of the dashboard has its topics, each a filter the sheet has', () => {
    const page = web('pages/ManagementDashboardPage.tsx');
    const keys = [...page.matchAll(/\{ key: '([a-z]+)', label: '[^']+'/g)].map((m) => m[1]);
    for (const k of ['overview', 'communication', 'visits', 'customers', 'projects', 'holdings', 'sales', 'agencies', 'sellers', 'journey', 'tasks']) {
      expect(keys).toContain(k);
      expect(TAB_TOPICS[k]?.length).toBeGreaterThan(0);
      for (const f of TAB_TOPICS[k]) expect(PICK_ORDER).toContain(f);
    }
  });

  it('a tab\'s own come first; every other filter is still there, once, under More filters', () => {
    const { first, rest } = tabTopics('sales');
    expect(first[0]).toBe('saleStatus');
    expect([...first, ...rest].sort()).toEqual([...PICK_ORDER].sort());
    expect(new Set([...first, ...rest]).size).toBe(PICK_ORDER.length);
    expect(tabTopics('communication').first[0]).toBe('channel');
    expect(tabTopics('visits').first[0]).toBe('activity');
    expect(tabTopics('holdings').first[0]).toBe('reservationStatus');
    expect(tabTopics('customers').first[0]).toBe('customerStatus');
  });

  it('no tab (the Agency Report charts) or one not listed: every filter, in the old order', () => {
    expect(tabTopics(null)).toEqual({ first: PICK_ORDER, rest: [] });
    expect(tabTopics('nope').rest).toEqual([]);
  });

  it('the sheet says which tab its first filters are for, and More filters opens by itself when one of them is on', () => {
    const panel = web('components/intelligence/IntelFilterPanel.tsx');
    expect(panel).toContain("For {sectionLabel ?? 'this tab'}");
    expect(panel).toContain('const [open, setOpen] = useState(on > 0);');
    expect(panel).toContain("const topics = tabTopics(inSheet ? section : null);");
  });

  it('every picker is drawn once, by the filter it sets', () => {
    const panel = web('components/intelligence/IntelFilterPanel.tsx');
    for (const k of PICK_ORDER) expect(panel).toContain(`    ${k}: `);
  });
});

describe('the records of a figure are cards up to a small tablet', () => {
  it('below md, where the seven-column table scrolled sideways', () => {
    const rec = web('components/intelligence/IntelRecords.tsx');
    expect(rec).toContain("const phone = useMediaQuery(theme.breakpoints.down('md'));\n  const q = useDebounced(search, 350);");
  });
});
