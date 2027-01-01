import { readFileSync } from 'fs';
import { join } from 'path';
import { TASK_KINDS as API_KINDS } from '../../src/management/task-category.rules';
import { TASK_TOPICS as API_TOPICS, chipCounts } from '../../src/management/task-topic.rules';
import { MENU } from '../../../web/src/pages/management/mgmt';
import {
  PICK_ROWS, TASK_KINDS, TASK_TOPICS, answersPicks, carrySearch, pickCounts, picked, picksOn, picksParams, readSearch, searchOn, withParams,
} from '../../../web/src/pages/management/mgmtSearch';

/**
 * The two rows of chips above the Management task lists (owner, 2026-12-29: "we need to have option
 * to search by agency related things or for customer follow up or sales follow up with customer. So
 * we can view it by category filter also"; asked which categories, "Both"): Topic - what a task is
 * about - and Kind - the calendar's kinds. Kept in the address like the words and the dates, carried
 * from page to page, and on every page that lists tasks. The server's side: task-topic-filter.spec.ts.
 */
const web = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8').replace(/\r\n/g, '\n');
const page = (f: string) => web('pages', 'management', f);
const sp = (s: string) => new URLSearchParams(s);

describe('the chips', () => {
  it('are the words of the server, in its order: five topics and the seven kinds', () => {
    expect(TASK_TOPICS.map((o) => [o.key, o.label])).toEqual(Object.entries(API_TOPICS));
    expect(TASK_KINDS.map((o) => [o.key, o.label])).toEqual(Object.entries(API_KINDS));
    expect(PICK_ROWS.map((r) => [r.param, r.label])).toEqual([['topic', 'Topic'], ['kind', 'Kind']]);
  });

  it('each row is All and its options; the one picked is filled and pressed, pressed again it is All', () => {
    const bar = page('MgmtSearchBar.tsx');
    expect(bar).toContain("[{ key: '', label: 'All' }, ...options].map((o) => {");
    expect(bar).toContain("<Chip key={o.key || 'all'} clickable aria-pressed={picked} onClick={() => onPick(picked ? '' : o.key)}");
    expect(bar).toContain("color={picked ? 'primary' : 'default'} variant={picked ? 'filled' : 'outlined'}");
    // the number beside each, and said to a screen reader
    expect(bar).toContain("const n = counts?.[o.key || 'all'];");
    expect(bar).toContain("aria-label={n === undefined ? o.label : `${o.label}: ${n} task${n === 1 ? '' : 's'}`}");
  });

  it('tidy on a phone: each row one line to swipe, its name above it; wrapping on a wider screen', () => {
    const bar = page('MgmtSearchBar.tsx');
    expect(bar).toContain("<Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0.5, sm: 1.5 }} alignItems={{ sm: 'center' }}>");
    expect(bar).toContain("<Box ref={row} sx={{ flex: 1, minWidth: 0, overflowX: 'auto', pb: 0.5 }}>");
    expect(bar).toContain("sx={{ minWidth: { xs: 'max-content', md: 0 }, flexWrap: { xs: 'nowrap', md: 'wrap' } }}>");
  });

  it('on a phone the chip picked is slid into view, by the row alone, when picked or when the page opens', () => {
    const bar = page('MgmtSearchBar.tsx');
    const at = bar.indexOf('function PickRow(');
    const fn = bar.slice(at, bar.indexOf('\n}\n', at));
    expect(fn).toContain("box?.querySelector<HTMLElement>('[aria-pressed=\"true\"]')");
    expect(fn).toContain('if (c.right > b.right) box.scrollLeft += c.right - b.right + 16;');
    expect(fn).toContain('else if (c.left < b.left) box.scrollLeft -= b.left - c.left + 16;');
    expect(fn).toContain('}, [value, counted]);');
    expect(fn).not.toContain('scrollIntoView');
  });

  it('only on the pages that list tasks', () => {
    const bar = page('MgmtSearchBar.tsx');
    expect(bar).toContain('const chips = answersPicks(loc.pathname);');
    expect(bar).toContain('{chips && (');
    expect(MENU.filter((m) => answersPicks(m.to)).map((m) => m.label)).toEqual(['My task plan', 'Home', 'All tasks']);
    expect([answersPicks('/management/sales-tasks'), answersPicks('/management/tasks/'), answersPicks('/management/tasks/t1'), answersPicks('/management/team')])
      .toEqual([true, true, false, false]);
  });
});

describe('the picks in the address', () => {
  it('are read beside the words and the dates; a pick that is not a chip is no pick', () => {
    expect(readSearch(sp('q=lee&topic=agency&kind=visit'))).toEqual({ q: 'lee', from: '', to: '', topic: 'agency', kind: 'visit' });
    expect(readSearch(sp('topic=agencies&kind=all'))).toEqual({ q: '', from: '', to: '' });
    expect(readSearch(sp('kind=old_customer'))).toEqual({ q: '', from: '', to: '', kind: 'old_customer' });
  });

  it('are "on" for the bar, but are not a search of the whole of Management', () => {
    const s = readSearch(sp('topic=sales'));
    expect([picksOn(s), searchOn(s)]).toEqual([true, false]);
    const hook = page('MgmtSearchBar.tsx');
    expect(hook).toContain('on: searching || picksOn(search),');
    expect(hook).toContain("set, clear: () => set({ q: null, from: null, to: null, topic: null, kind: null }),");
    expect(hook).toContain("{on && filtered ? 'Clear the search and filters' : on ? 'Clear the search' : 'Clear the filters'}");
  });

  it('a pick changes the address in place, and starts the list again at its first page', () => {
    const bar = page('MgmtSearchBar.tsx');
    expect(bar).toContain('onPick={(v) => set({ [row.param]: v || null })} />');
    // the hook's `set`: replace, so a filter is not a step Back walks through, and Back to the page finds it
    expect(bar).toContain('const set = (change: Record<string, string | null | undefined>) => setSp(withParams(sp, change), { replace: true });');
    expect(withParams(sp('view=pipeline&page=3&topic=agency'), { topic: 'sales' }).toString()).toBe('view=pipeline&topic=sales');
    expect(withParams(sp('topic=agency&kind=call'), { topic: null }).toString()).toBe('kind=call');
  });

  it('go along to the other pages that list tasks, with the words; not to Team, Documents or Meetings', () => {
    const picks = { q: '', from: '', to: '', topic: 'agency', kind: 'call' };
    expect(MENU.filter((m) => carrySearch(m.to, picks) !== m.to).map((m) => m.label)).toEqual(['My task plan', 'Home', 'All tasks']);
    expect(carrySearch('/management/tasks?view=calendar', picks)).toBe('/management/tasks?view=calendar&topic=agency&kind=call');
    expect(carrySearch('/management/sales-tasks', { ...picks, kind: undefined })).toBe('/management/sales-tasks?topic=agency');
    // the words go where they always went; the chips only where there are tasks
    const both = { ...picks, q: 'lee' };
    expect(carrySearch('/management/documents', both)).toBe('/management/documents?q=lee');
    expect(carrySearch('/management/my-tasks', both)).toBe('/management/my-tasks?q=lee&topic=agency&kind=call');
    expect(carrySearch('/reports', both)).toBe('/reports');
  });

  it('are asked of the server only when picked', () => {
    expect([picksParams({}), picksParams({ topic: 'sales' }), picksParams({ topic: 'sales', kind: 'sold' })]).toEqual([{}, { topic: 'sales' }, { topic: 'sales', kind: 'sold' }]);
  });
});

describe('a list that is all here is filtered and counted in the page, as the server would', () => {
  const row = (topic: string, kind: string) => ({ topic: { key: topic }, category: { key: kind } });
  const ROWS = [row('agency', 'call'), row('agency', 'visit'), row('customer', 'call'), row('sales', 'customer'), row('internal', 'task'), {}];

  it('keeps the tasks of the topic and kind picked', () => {
    expect(picked(ROWS, {})).toBe(ROWS);
    expect(picked(ROWS, { topic: 'agency' })).toEqual([ROWS[0], ROWS[1]]);
    expect(picked(ROWS, { topic: 'agency', kind: 'call' })).toEqual([ROWS[0]]);
    expect(picked(ROWS, { kind: 'call' })).toEqual([ROWS[0], ROWS[2]]);
  });

  it("counts each chip as the server's chipCounts does", () => {
    const sorts = ROWS.map((r) => ('topic' in r ? { topic: r.topic!.key, kind: r.category!.key } : undefined)) as Parameters<typeof chipCounts>[0];
    for (const picks of [{}, { topic: 'agency' }, { kind: 'call' }, { topic: 'agency', kind: 'call' }, { topic: 'others' }]) {
      const server = chipCounts(sorts, { topic: (picks as { topic?: never }).topic ?? null, kind: (picks as { kind?: never }).kind ?? null });
      expect([picks, pickCounts(ROWS, picks)]).toEqual([picks, server]);
    }
  });
});

describe('every task list uses them', () => {
  it('My task plan: narrowed and counted in the page, after the words and the dates', () => {
    const src = page('MyTasksPage.tsx');
    expect(src).toContain('const found = picked(searched, search);');
    expect(src).toContain('const counts = rows ? pickCounts(searched, search) : null;');
    expect(src).toContain('<ChipCounts.Provider value={counts}><MgmtNav /></ChipCounts.Provider>');
    // the card and its buttons are as they were
    expect(src).toContain('<TaskQuick t={t} onChanged={load} />');
  });

  it("Home: the urgent tasks in the page, the search's tasks on the server; the views keep the chips", () => {
    const src = page('ManagementDashboard.tsx');
    expect(src).toContain('const urgent = d ? picked(d.urgent, search) : [];');
    expect(src).toContain('{urgent.map((t) => <TaskCard');
    expect(src).toContain('const chipCounts = searching ? foundChips : d ? pickCounts(d.urgent, search) : null;');
    expect(src).toContain('{searching ? <MgmtResults search={search} onCounts={setFoundChips} />');
    expect(src).toContain('nav(carrySearch(`/management/tasks${query}`, search))');
    const results = page('MgmtResults.tsx');
    expect(results).toContain('...picksParams({ topic, kind }) } })');
    expect(results).toContain('}, [q, from, to, topic, kind, again]);');
    expect(results).toContain('useEffect(() => { onCounts?.(found?.tasks.chips ?? null); }, [found, onCounts]);');
  });

  it('All tasks and Sales team tasks: the server narrows the whole search, the views bring back the counts', () => {
    for (const f of ['ManagementTasks.tsx', 'SalesTasksPage.tsx']) {
      const src = page(f);
      expect([f, src.includes('...picksParams(search)'), src.includes('onCounts: setChipCounts'), src.includes('topic: null, kind: null')]).toEqual([f, true, true, true]);
    }
    expect(page('ManagementTasks.tsx')).toContain('<ChipCounts.Provider value={chipCounts}><MgmtNav /></ChipCounts.Provider>');
    expect(page('SalesTasksPage.tsx')).toContain('<MgmtSearchBar onTyped={() => {}} counts={chipCounts} />');
    const views = page('TaskBoardViews.tsx');
    expect(views.match(/useCounts\(data, onCounts\);/g)).toHaveLength(3);
    expect(views).toContain('useEffect(() => { onCounts?.(data?.chips ?? null); }, [data, onCounts]);');
  });

  it("Sellers' tasks: the figures and the lists on the server, the counts of the list open or of every figure", () => {
    const src = page('StaffTasks.tsx');
    expect(src.match(/\.\.\.picksParams\(\{ topic, kind \}\)/g)).toHaveLength(2);
    expect(src).toContain('}, [group, department, f, t, topic, kind, reload]);');
    expect(src).toContain('}, [ready, show, listOf, group, department, f, t, topic, kind]);');
    expect(src).toContain('useEffect(() => { onCounts?.(list?.chips ?? data?.chips ?? null); }, [list, data, onCounts]);');
    expect(page('ManagementTasks.tsx')).toContain('<StaffTasks key={assigned} onCounts={setChipCounts} />');
  });

  it('each row of a list says its topic beside its kind', () => {
    expect(page('mgmt.ts')).toContain('topic?: { key: string; label: string };');
  });
});
