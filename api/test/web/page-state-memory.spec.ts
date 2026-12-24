import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ENTRY_PREFIX, MAX_ENTRIES, STACK_KEY, createNavStore, decodeValue, encodeValue, fitValue, fromParam,
  noteStep, pathOf, readStack, safeReturnPath, sameValue, stepBehind, toParam, withParams,
} from '../../../web/src/utils/pageState';

/**
 * Back, Forward and a reload keep a page as it was left (owner, 2026-12-24): its search, filters,
 * sort, page number, open sections and scroll position. The rules are web/src/utils/pageState.ts;
 * the hook every page uses is hooks/usePageState, the scroll is components/NavigationMemory.
 */
const WEB = join(__dirname, '..', '..', '..', 'web', 'src');
const read = (...p: string[]) => readFileSync(join(WEB, ...p), 'utf8');

const memory = (start: Record<string, string> = {}) => {
  const m = new Map(Object.entries(start));
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
    keys: () => [...m.keys()],
  };
};

describe('values', () => {
  it('a Set survives being written down, and so does everything JSON can hold', () => {
    const back = decodeValue(encodeValue({ open: new Set(['a', 'b']), q: 'x', n: 3, on: true, none: null })) as Record<string, unknown>;
    expect(back.open).toBeInstanceOf(Set);
    expect([...(back.open as Set<string>)]).toEqual(['a', 'b']);
    expect(back).toMatchObject({ q: 'x', n: 3, on: true, none: null });
  });

  it('a remembered value of another shape is not used', () => {
    expect(fitValue(['a'], [] as string[])).toEqual(['a']);
    expect(fitValue('a', [] as string[])).toBeUndefined();
    expect(fitValue(new Set(['a']), new Set<string>())).toEqual(new Set(['a']));
    expect(fitValue(['a'], new Set<string>())).toBeUndefined();
    expect(fitValue({ a: 1 }, 'x')).toBeUndefined();
    expect(fitValue(Infinity, 0)).toBeUndefined();
  });

  it('a pick whose default is "none yet" (null) comes back whatever it is', () => {
    expect(fitValue({ id: 'e1', name: 'Anan' }, null)).toEqual({ id: 'e1', name: 'Anan' });
    expect(fitValue(['a'], null)).toEqual(['a']);
    expect(fitValue('x', null)).toBe('x');
  });

  it('a page size of 20 or "all" both come back (number | "all")', () => {
    expect(fitValue('all', 20)).toBe('all');
    expect(fitValue(50, 20)).toBe(50);
  });

  it('an object takes any field it lacks from the default, so a page that grew a filter still works', () => {
    expect(fitValue({ from: '2026-12-01' }, { from: '', to: '' })).toEqual({ from: '2026-12-01', to: '' });
  });

  it('two values are the same when they write down the same', () => {
    expect(sameValue(new Set(['a']), new Set(['a']))).toBe(true);
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false);
  });
});

describe('the address', () => {
  it('text goes in as it is, anything else as JSON, and a default not at all', () => {
    expect(toParam('somchai', '')).toBe('somchai');
    expect(toParam('', '')).toBeNull();
    expect(toParam(3, 0)).toBe('3');
    expect(toParam(0, 0)).toBeNull();
    expect(toParam(['a', 'b'], [])).toBe('["a","b"]');
  });

  it('and comes back out the same way; a hand-edited value that does not fit is ignored', () => {
    expect(fromParam('somchai', '')).toBe('somchai');
    expect(fromParam('3', 0)).toBe(3);
    expect(fromParam('["a"]', [] as string[])).toEqual(['a']);
    expect(fromParam('{oops', [] as string[])).toBeUndefined();
    expect(fromParam('"x"', [] as string[])).toBeUndefined();
    expect(fromParam(null, '')).toBeUndefined();
  });

  it('writing a value keeps the page\'s own parameters', () => {
    expect(withParams('?tab=master&q=old', { q: 'new', status: 'active' })).toBe('?tab=master&q=new&status=active');
    expect(withParams('?tab=master&q=old', { q: null })).toBe('?tab=master');
    expect(withParams('?q=old', { q: null })).toBe('');
  });
});

describe('a record for each step of the history', () => {
  it('holds a value for its own step and page only', () => {
    const kv = memory();
    const store = createNavStore(kv);
    store.set('k1', '/agencies', 'agencies.q', 'somchai');
    expect(store.get('k1', '/agencies', 'agencies.q')).toEqual({ found: true, value: 'somchai' });
    expect(store.get('k2', '/agencies', 'agencies.q').found).toBe(false);
    // the same key read on another page is not this page's record
    expect(store.get('k1', '/deals', 'agencies.q').found).toBe(false);
  });

  it('keeps the scroll with the choices', () => {
    const store = createNavStore(memory());
    store.set('k1', '/agencies', 'agencies.q', 'x');
    store.setScroll('k1', '/agencies', 1800, [[0, 240]]);
    expect(store.read('k1', '/agencies')).toMatchObject({ y: 1800, b: [[0, 240]], s: { 'agencies.q': 'x' } });
  });

  it('moves to the new key when a page replaces its own address; what the new key holds wins', () => {
    const kv = memory();
    let t = 0;
    const store = createNavStore(kv, () => ++t);
    store.set('old', '/agencies', 'agencies.q', 'a');
    store.set('old', '/agencies', 'agencies.status', 'active');
    store.setScroll('old', '/agencies', 900, []);
    store.set('new', '/agencies', 'agencies.q', 'ab');
    store.move('old', 'new', '/agencies');
    expect(store.read('new', '/agencies')).toMatchObject({ s: { 'agencies.q': 'ab', 'agencies.status': 'active' }, y: 900 });
    expect(store.read('old', '/agencies')).toBeNull();
  });

  it('finds the last visit to a list, for an in-page "Back to …"', () => {
    let t = 0;
    const store = createNavStore(memory(), () => ++t);
    store.set('a', '/agencies', 'agencies.q', 'first');
    store.set('b', '/deals', 'deals.q', 'x');
    store.set('c', '/agencies', 'agencies.q', 'second');
    expect(store.latestFor('/agencies')).toBe('c');
    expect(store.latestFor('/agencies', 'c')).toBe('a');
    expect(store.latestFor('/nowhere')).toBeNull();
  });

  it('keeps only the most recent records, and clearing leaves everything else in the tab alone', () => {
    const kv = memory({ unrelated: 'keep me' });
    let t = 0;
    const store = createNavStore(kv, () => ++t);
    for (let i = 0; i < MAX_ENTRIES + 15; i++) store.set(`k${i}`, '/p', 'n', i);
    const ours = kv.keys().filter((k) => k.startsWith(ENTRY_PREFIX));
    expect(ours).toHaveLength(MAX_ENTRIES);
    expect(store.get(`k${MAX_ENTRIES + 14}`, '/p', 'n').found).toBe(true);
    expect(store.get('k0', '/p', 'n').found).toBe(false);
    store.clear();
    expect(kv.keys()).toEqual(['unrelated']);
  });

  it('a broken record is no record, and no storage at all is no error', () => {
    const kv = memory({ [`${ENTRY_PREFIX}bad`]: '{not json' });
    expect(createNavStore(kv).read('bad', '/p')).toBeNull();
    const none = createNavStore(null);
    expect(() => none.set('k', '/p', 'n', 1)).not.toThrow();
    expect(none.get('k', '/p', 'n').found).toBe(false);
  });
});

describe('the steps behind', () => {
  it('a new step throws away the ones that were ahead of it, as the browser does', () => {
    const kv = memory();
    noteStep(kv, 0, { k: 'a', p: '/home' }, 'POP');
    noteStep(kv, 1, { k: 'b', p: '/agencies' }, 'PUSH');
    noteStep(kv, 2, { k: 'c', p: '/agencies/1' }, 'PUSH');
    expect(stepBehind(kv, 2)).toEqual({ k: 'b', p: '/agencies' });
    // Back to the list, then open another agency: the first one is no longer ahead
    noteStep(kv, 1, { k: 'b', p: '/agencies' }, 'POP');
    expect(readStack(kv)['2']).toEqual({ k: 'c', p: '/agencies/1' });
    noteStep(kv, 2, { k: 'd', p: '/agencies/2' }, 'PUSH');
    expect(readStack(kv)['2']).toEqual({ k: 'd', p: '/agencies/2' });
    expect(Object.keys(readStack(kv))).toEqual(['0', '1', '2']);
    expect(stepBehind(kv, 0)).toBeNull();
    expect(kv.getItem(STACK_KEY)).toBeTruthy();
  });

  it('a path is the address without its query or a trailing slash', () => {
    expect(pathOf('/agencies?tab=master#x')).toBe('/agencies');
    expect(pathOf('/agencies/')).toBe('/agencies');
    expect(pathOf('/')).toBe('/');
  });
});

describe('back to the page after signing in again', () => {
  it('only an address inside the app, and never the sign-in page', () => {
    expect(safeReturnPath('/agencies?q=x')).toBe('/agencies?q=x');
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil', '/login', '/login?x=1', '/', '', null, undefined]) {
      expect(safeReturnPath(bad as string)).toBeNull();
    }
  });
});

describe('wired in once, for the whole app', () => {
  it('the memory starts before the router, and forgets other tabs\' pages on a fresh tab', () => {
    const main = read('main.tsx');
    expect(main.indexOf('startNavMemory();')).toBeGreaterThan(-1);
    expect(main.indexOf('startNavMemory();')).toBeLessThan(main.indexOf('ReactDOM.createRoot'));
    expect(read('utils', 'navMemory.ts')).toMatch(/typeof st\.idx !== 'number'\) \{\s*navStore\.clear\(\)/);
  });

  it('the scroll is kept by one component in the Layout', () => {
    expect(read('components', 'Layout.tsx')).toContain('<NavigationMemory />');
    const nm = read('components', 'NavigationMemory.tsx');
    expect(nm).toContain("scrollRestoration = 'manual'");
    expect(nm).toContain('navStore.move(was.key, now.key, now.path)');
  });

  it('every table pager remembers its page, and waits for the rows before correcting it', () => {
    const pg = read('hooks', 'usePagination.ts');
    expect(pg).toContain('usePageState<number>(`${tableId}.page`, 0)');
    expect(pg).toContain('if (count > 0 && page > lastPage)');
  });

  it('a link followed while its page is on screen still chooses what it names (/deals?agencyId=…)', () => {
    const h = read('hooks', 'usePageState.ts');
    expect(h).toContain("raw !== new URLSearchParams(was.search).get(param)");
    expect(h).toMatch(/if \(linked !== undefined && !sameValue\(linked, latest\.current\)\) \{/);
  });

  it('a value restored on mount is not reset by "page 1 when a filter changes"', () => {
    const h = read('hooks', 'useOnChange.ts');
    expect(h).toContain('if (prev === null) return;');
  });

  it('writing into the address replaces the step it is on and never adds one', () => {
    const nm = read('utils', 'navMemory.ts');
    expect(nm).toMatch(/navigateFn\(\{ pathname: job\.path, search, hash: window\.location\.hash \}, \{ replace: true/);
  });

  it('signing in again returns to the page the session ended on; signing out on purpose does not', () => {
    const app = read('App.tsx');
    expect(app).toContain('<Route path="*" element={<ToSignIn />} />');
    expect(app).toContain('<Route path="/login" element={<AfterSignIn />} />');
    expect(read('api', 'client.ts')).toMatch(/rememberReturnPath\([^)]*\);\s*window\.location\.href = '\/login';/);
    expect(read('auth', 'AuthContext.tsx')).toMatch(/const logout = \(\) => \{\s*\/\/[^\n]*\n\s*forgetReturnPath\(\);/);
  });
  // The owner's list (2026-12-24): "Dashboard, Agency Management, Agency Profiles, Sales Team, Tasks &
  // Follow-ups, Projects, Units, Sales Records, Commission Management, Reports and all modules".
  it.each([
    ['pages', 'AgenciesPage.tsx'], ['pages', 'DashboardPage.tsx'], ['pages', 'TeamPage.tsx'],
    ['pages', 'TasksPage.tsx'], ['pages', 'ProjectsPage.tsx'], ['pages', 'PriceListPage.tsx'],
    ['pages', 'DealsPage.tsx'], ['pages', 'CommissionsPage.tsx'], ['pages', 'ReportsPage.tsx'],
    ['pages', 'CallsPage.tsx'], ['pages', 'AppointmentPage.tsx'], ['pages', 'VisitsPage.tsx'],
    ['pages', 'PaymentsPage.tsx'], ['pages', 'CalendarPage.tsx'],
  ])('%s/%s keeps its list choices for Back, Forward and a reload', (dir, file) => {
    expect(read(dir, file)).toMatch(/usePageState(<[^>]*>)?\(\s*'[a-zA-Z]+\.[a-zA-Z]+'/);
  });

  it.each([
    ['pages', 'AgencyDetailPage.tsx', '/agencies'], ['pages', 'CustomerDetailPage.tsx', '/customers'],
    ['pages', 'DocDetailPage.tsx', '/docs'], ['pages', 'PrDetailPage.tsx', '/pr'],
    ['pages', 'EmployeeFilePage.tsx', '/employees'],
  ])('%s/%s goes Back to %s as the browser does', (dir, file, to) => {
    expect(read(dir, file)).toContain(`useBackTo('${to}')`);
  });

  it('a Back button that is a link still opens in a new tab on Ctrl-, Cmd-, Shift- or middle-click', () => {
    expect(read('hooks', 'useBackTo.ts')).toContain("if (e && onLink && ((e.button ?? 0) !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;");
    expect(read('pages', 'management', 'MeetingDetailPage.tsx')).toContain('component={RouterLink} to="/management/meetings" onClick={backToMeetings}');
  });
});
