import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * My Day & Tasks: the Assigned by me tab, and the four tiles that count what is on screen (owner,
 * 2027-01-01 - "follow what's on screen"; "a new tab: Assigned by me"). The server side is
 * test/task/tasks-assigned-by-me.spec.ts; this keeps the page wired to it:
 *
 *   - the tab exists, is in the address (?tab=assigned) and comes back from it
 *   - the tiles are read with the SAME parameters as the view under them: the Tasks list's own
 *     filters, the Assigned by me tab's `assignedParams(...)`, Today's person and days as My Day
 *     reports them - never a bare /tasks/summary with no parameters
 *   - a slow answer for another view never shows under this one
 *   - each row offers Open, Remind, Update (TaskQuickUpdate) and, where allowed, Due day
 */
const WEB = join(__dirname, '..', '..', '..', 'web', 'src');
const read = (p: string) => readFileSync(join(WEB, p), 'utf8');
const PAGE = read('pages/TasksPage.tsx');
const TAB = read('components/task/AssignedByMe.tsx');
const DAY = read('pages/MyDayPage.tsx');
const I18N = read('i18n.tsx');
const CONTROLLER = readFileSync(join(__dirname, '..', '..', 'src', 'task', 'task.controller.ts'), 'utf8');

describe('the Assigned by me tab', () => {
  it('is the fourth tab, with its own label in both languages', () => {
    expect(PAGE).toContain("type TabKey = 'today' | 'tasks' | 'followups' | 'assigned';");
    expect(PAGE).toContain("const TAB_KEYS: TabKey[] = ['today', 'tasks', 'followups', 'assigned'];");
    expect(PAGE).toContain('<Tab value="assigned" label={t(\'tk.tabAssigned\')} />');
    expect(I18N.match(/'tk\.tabAssigned':/g)).toHaveLength(2);
    expect(PAGE).toMatch(/\{tab === 'assigned' && \(\s*<AssignedByMe choice=\{assignedChoice\} status=\{assignedStatus\}/);
  });

  it('is in the address: ?tab=assigned opens it, and choosing it writes it back', () => {
    // read: a known ?tab= is taken as it is - on first paint and when the address changes (Back)
    expect(PAGE).toMatch(/const q = sp\.get\('tab'\) as TabKey \| null;\s*return q && TAB_KEYS\.includes\(q\) \? q :/);
    expect(PAGE).toMatch(/if \(q && TAB_KEYS\.includes\(q\)\) setTabState\(q\);/);
    // written: every tab change, in place (replace), so Back leaves the page rather than walking tabs
    expect(PAGE).toMatch(/n\.set\('tab', v\); n\.delete\('status'\); setSp\(n, \{ replace: true \}\);/);
  });

  it('keeps whom, which days and which status like the rest of the page (Back comes back to it)', () => {
    expect(PAGE).toContain("usePageState<AssignedChoice>('tasks.assigned', { from: '', to: '', people: [] })");
    expect(PAGE).toContain("usePageState<AssignedStatus>('tasks.assignedStatus', '')");
  });
});

describe('the tiles count the view on screen', () => {
  const tiles = PAGE.slice(PAGE.indexOf('const tileFilters = useMemo'), PAGE.indexOf('const load = useCallback'));

  it('Assigned by me: the tab\'s own parameters, the object its list is read with', () => {
    expect(tiles).toContain("if (tab === 'assigned') return assignedParams(assignedChoice);");
    expect(TAB).toMatch(/const params = \{ \.\.\.assignedParams\(choice\), \.\.\.\(status \? \{ status \} : \{\}\) \};/);
    expect(TAB).toMatch(/api\.get<Answer>\('\/tasks\/assigned-by-me', \{ params: JSON\.parse\(key\)/);
    // and that object is createdBy=me plus the dates and people chosen, nothing else
    expect(TAB).toMatch(/const p: Record<string, string> = \{ createdBy: 'me' \};/);
    expect(TAB).toContain("if (q.people.length) p.people = q.people.join(',');");
  });

  it('Tasks (and Follow-ups): the list\'s own server filters - one object feeds both', () => {
    expect(tiles).toMatch(/return listFilters;\s*\}, \[tab, assignedChoice, todayScope, listFilters\]\);/);
    const load = PAGE.slice(PAGE.indexOf('const load = useCallback'), PAGE.indexOf('const loadFollowups'));
    expect(load).toContain('const params: Record<string, string> = { ...listFilters };');
    expect(load).toContain("api.get('/tasks', { params })");
    // the list-only boxes are said to be the list's only, not silently left out
    expect(PAGE).toContain('const listOnly = !!(filterCategory || filterWords || filterAgency || filterRequests);');
  });

  it('Today: the person and days My Day shows, as My Day reports them', () => {
    expect(tiles).toMatch(/if \(tab === 'today'\) \{\s*if \(!todayScope \|\| \(!todayScope\.all && !todayScope\.employeeId\)\) return null;/);
    expect(tiles).toContain('return { from: todayScope.from, to: todayScope.to, ...(!todayScope.all && todayScope.employeeId ? { assignedToId: todayScope.employeeId } : {}) };');
    expect(PAGE).toContain('<MyDayPage embedded refreshKey={todayKey} onScope={setTodayScope} />');
    // the day the server answered (a refused pick shows your own day), not the one asked for
    expect(DAY).toContain('const shownId = data ? (data.error ? null : data.employee?.id ?? null) : undefined;');
    expect(DAY).toContain('scopeRef.current?.({ from, to, employeeId: shownId, name: shownName, all: false });');
    expect(DAY).toContain('scopeRef.current?.({ from, to, employeeId: null, name: null, all: true });');
  });

  it('one read of /tasks/summary, with those parameters - never a bare one', () => {
    expect(PAGE.match(/'\/tasks\/summary'/g)).toHaveLength(1);
    expect(PAGE).toContain("api.get<Summary>('/tasks/summary', { params: tileFilters })");
    expect(PAGE).not.toMatch(/api\.get\('\/tasks\/summary'\)/);
  });

  it('an answer is shown only under the view it was asked for', () => {
    expect(PAGE).toContain('const summary = summaryOf && summaryOf.key === tileKey ? summaryOf.data : null;');
    expect(PAGE).toContain('setSummaryOf({ key: JSON.stringify(tileFilters), data: s.data });');
  });

  it('says what it counts, and Late is part of the open work', () => {
    expect(PAGE).toMatch(/\{tileCaption\}/);
    expect(PAGE).toContain("`${t('tk.overdue')} · of the ${summary.open} open`");
  });

  it('a tile on Assigned by me picks that tab\'s status; on Today it opens the list for the same person and days', () => {
    expect(PAGE).toContain("if (tab === 'assigned') { const s = ASSIGNED_OF_TILE[c.key]; setAssignedStatus((f) => (f === s ? '' : s)); return; }");
    expect(PAGE).toContain("setFilterEmployee(todayScope.all ? '' : todayScope.employeeId ?? '');");
    expect(PAGE).toContain('setFilterFrom(todayScope.from); setFilterTo(todayScope.to);');
    expect(TAB).toContain("export const ASSIGNED_OF_TILE: Record<string, AssignedStatus> = { pending: 'pending', in_progress: 'in_progress', done: 'done', overdue: 'late' };");
  });
});

describe('each task on the tab', () => {
  it('opens, reminds, updates and - where allowed - moves its due day', () => {
    expect(TAB).toContain('to={`/management/tasks/${tk.id}`}');
    expect(TAB).toContain('await api.post(`/management/tasks/${encodeURIComponent(remindFor.id)}/remind`, { note: note.trim() || undefined });');
    expect(TAB).toContain('<TaskQuickUpdate taskId={tk.id} title={tk.title} onChanged={changed} />');
    expect(TAB).toMatch(/\{tk\.canMoveDue && \(/);
    expect(TAB).toContain('await api.patch(`/tasks/${encodeURIComponent(dueFor.id)}`, { dueDate: dueDay });');
  });

  it('shows who it is for with their face, their last update and the report', () => {
    expect(TAB).toMatch(/<StaffName key=\{p\.employeeId\} name=\{p\.name\} employeeId=\{p\.employeeId\} photoUrl=\{p\.photoUrl\}/);
    expect(TAB).toContain('No update from them yet');
    expect(TAB).toMatch(/tk\.completion\?\.text \?\? tk\.workReport/);
  });

  it('the chips are big enough for a thumb and scroll sideways on a phone', () => {
    expect(TAB).toContain('const TAP = { minHeight: 40 } as const;');
    expect(TAB).toContain("flexWrap: { xs: 'nowrap', sm: 'wrap' }, overflowX: { xs: 'auto', sm: 'visible' }");
  });
});

describe('the routes', () => {
  it('/tasks/assigned-by-me is declared before /tasks/:id, which would otherwise swallow it', () => {
    expect(CONTROLLER.indexOf("@Get('assigned-by-me')")).toBeGreaterThan(-1);
    expect(CONTROLLER.indexOf("@Get('assigned-by-me')")).toBeLessThan(CONTROLLER.indexOf("@Get(':id')"));
    expect(CONTROLLER.indexOf("@Get('summary')")).toBeLessThan(CONTROLLER.indexOf("@Get(':id')"));
  });
});
