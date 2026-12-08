import { readFileSync } from 'fs';
import { join } from 'path';
import { LATE, MENU, delayText, dueLine, isLate, statusOf, taskTexts, type TaskRow } from '../../../web/src/pages/management/mgmt';
import {
  REPORT_SECTIONS, answersSearch, carrySearch, inDates, pagesFound, readSearch, searchHelp, searchOn, searchPageFrom, staffRange, withParams,
} from '../../../web/src/pages/management/mgmtSearch';
import { contrastWithWhite, personColor } from '../../../web/src/pages/management/personColor';
import { textMatches } from '../../../web/src/utils/textMatch';

/**
 * The search above every Management page, the colour of each person on the calendar, and the delay on
 * a task (owner, 2026-12-08). What the search finds: mgmt-search.spec.ts and task-board.spec.ts.
 */
const read = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');
const sp = (s: string) => new URLSearchParams(s);

describe('the search in the address', () => {
  it('is read from it, and a date that is not one is no date', () => {
    expect(readSearch(sp('q=%20blue%20&from=2026-12-01&to=tomorrow'))).toEqual({ q: 'blue', from: '2026-12-01', to: '' });
    expect(['view=calendar', 'q=%20', 'to=2026-12-01'].map((a) => searchOn(readSearch(sp(a))))).toEqual([false, false, true]);
  });

  it('a change starts again at the first page and leaves the rest of the address', () => {
    expect(withParams(sp('view=pipeline&page=3&q=a'), { q: 'b' }).toString()).toBe('view=pipeline&q=b');
    expect(withParams(sp('q=a&from=2026-12-01'), { q: '', from: null }).toString()).toBe('');
  });

  it('goes along to the pages that answer it, and not to Reports and Settings', () => {
    const s = { q: 'blue', from: '2026-12-01', to: '' };
    expect(MENU.filter((m) => carrySearch(m.to, s) !== m.to).map((m) => m.label)).toEqual(['My task plan', 'Home', 'All tasks', 'Team', 'Documents', 'Meetings']);
    expect(carrySearch('/management/tasks?filter=done', s)).toBe('/management/tasks?filter=done&q=blue&from=2026-12-01');
    expect(carrySearch('/management', { q: '', from: '', to: '' })).toBe('/management');
    expect([answersSearch('/management/'), answersSearch('/management/tasks/t1')]).toEqual([true, false]);
  });

  it('from the page of one task it goes to Home, or to a page a salesperson has', () => {
    expect([searchPageFrom('/management/tasks/t1', true), searchPageFrom('/management/tasks/t1', false), searchPageFrom('/management/meetings/m1', false)])
      .toEqual(['/management', '/management/my-tasks', '/management/meetings']);
  });

  it('every page says what its dates mean', () => {
    for (const m of MENU.filter((x) => answersSearch(x.to))) {
      expect(searchHelp(m.to)).toEqual({ box: expect.stringMatching(/^Search /), dates: expect.stringMatching(/^Dates: /) });
    }
    expect(searchHelp('/management/tasks', true).box).toBe('Search a name');
  });

  it('is on every page of Management: the shared row of buttons holds it', () => {
    expect(read('pages', 'management', 'MgmtNav.tsx')).toContain('<MgmtSearchBar');
    for (const p of ['ManagementDashboard', 'ManagementTasks', 'TeamPage', 'DocumentsPage', 'MeetingsPage', 'MyTasksPage', 'TaskDetailPage', 'MeetingDetailPage']) {
      expect([p, read('pages', 'management', `${p}.tsx`).includes('<MgmtNav')]).toEqual([p, true]);
    }
  });

  it('a day is inside when it is either end; no day is in no range', () => {
    const s = { from: '2026-12-01', to: '2026-12-08' };
    expect(['2026-12-01', '2026-12-08T10:00:00Z', '2026-12-09', null].map((x) => inDates(x, s))).toEqual([true, true, false, false]);
    expect(inDates(null, { from: '', to: '' })).toBe(true);
  });

  it("Sellers' tasks: the dates win over the quick periods, and an open end is filled in", () => {
    const T = '2026-12-08';
    expect(staffRange(sp('from=2026-12-01&to=2026-12-03&period=week'), T)).toEqual({ period: 'custom', from: '2026-12-01', to: '2026-12-03' });
    expect(staffRange(sp('from=2026-12-01'), T)).toMatchObject({ from: '2026-12-01', to: T });
    expect(staffRange(sp('from=2026-12-20'), T)).toMatchObject({ from: '2026-12-20', to: '2026-12-20' });
    expect(staffRange(sp('to=2026-12-08'), T)).toMatchObject({ from: '2025-12-08', to: T });
    expect(staffRange(sp('period=month&month=2026-11'), T)).toEqual({ period: 'month', from: '2026-11-01', to: '2026-11-30' });
  });
});

describe('pages and reports by name', () => {
  const names = (q: string, role = 'manager', on = true) => pagesFound(q, role, () => on).map((p) => p.label);

  it('every word, over the name and where it is', () => {
    expect(names('marketing')).toEqual(['Marketing Report']);
    expect(names('calendar tasks')).toEqual(['Tasks on a calendar']);
    expect(names('reports kpi')).toEqual(['KPI']);
    expect(names('')).toEqual([]);
  });

  it('not the ones this person does not have', () => {
    expect([names('manager report'), names('manager report', 'sales')]).toEqual([['Manager Report'], []]);
    expect([names('omnichannel'), names('omnichannel', 'manager', false)]).toEqual([['Omnichannel Overview'], []]);
  });

  it('the list is the sections of the Reports page', () => {
    const hub = [...read('pages', 'ReportsHub.tsx').matchAll(/\{ key: '([^']+)', label: '([^']+)', render/g)].map((m) => `${m[1]}: ${m[2]}`);
    expect(hub.length).toBeGreaterThan(5);
    expect(REPORT_SECTIONS.map((r) => `${r.key}: ${r.label}`).sort()).toEqual(hub.sort());
  });
});

describe('a colour for each person', () => {
  const people = Array.from({ length: 2000 }, (_, i) => `c${(i * 7919).toString(36)}emp${i}`);

  it('is the same every time, and white reads on every one (4.5 to 1)', () => {
    const bad = people.filter((id) => personColor(id) !== personColor(id) || !/^#[0-9a-f]{6}$/.test(personColor(id)) || contrastWithWhite(personColor(id)) < 4.5);
    expect(bad).toEqual([]);
    // written down, so a change of the sum that gives everybody a new colour is noticed
    expect([personColor('e-ann'), personColor('e-ben')]).toEqual(['#397f57', '#d91239']);
  });

  it('differs from person to person, also for ids made one after the other', () => {
    const team = Array.from({ length: 30 }, (_, i) => `clx0000000000000000000${String(i).padStart(2, '0')}`);
    expect(new Set(team.map(personColor)).size).toBeGreaterThanOrEqual(28);
    expect(new Set(people.map(personColor)).size).toBeGreaterThan(500);
  });

  it('nobody has a grey that reads too, and so does the red of a delay', () => {
    expect([personColor(null), personColor('')]).toEqual(['#4B5563', '#4B5563']);
    expect([contrastWithWhite('#4B5563') > 4.5, contrastWithWhite(LATE) > 4.5]).toEqual([true, true]);
    expect([Math.round(contrastWithWhite('#000000')), contrastWithWhite('#ffffff')]).toEqual([21, 1]);
  });

  it('never stands alone: the calendar and the list of people show the face and the name', () => {
    for (const f of ['TaskCalendar.tsx', 'TaskPeople.tsx']) {
      const src = read('pages', 'management', f);
      expect([f, src.includes('personColor('), src.includes('<Face'), src.includes('.name')]).toEqual([f, true, true, true]);
    }
  });
});

describe('a task on the page', () => {
  const t = (x: Partial<TaskRow>): TaskRow => ({ id: 't', title: 'Visit', status: 'pending', overdueDays: 0, ...x });

  it('is delayed while it is open and past its day', () => {
    expect([isLate(t({ overdueDays: 2 })), isLate(t({ overdueDays: 2, status: 'done' })), isLate(t({ overdueDays: 2, status: 'cancelled' })), isLate(t({}))])
      .toEqual([true, false, false, false]);
    expect([delayText(1), delayText(12)]).toEqual(['Delayed 1 day', 'Delayed 12 days']);
  });

  it('tells the day it was first due, not the day the nightly job moved it to', () => {
    expect(dueLine(t({ dueDate: '2026-12-08T00:00:00.000Z', firstDue: '2026-12-05', overdueDays: 3 }))).toBe('Was due 5 December 2026');
    expect(dueLine(t({}))).toBe('No due date');
  });

  it('keeps its own status beside the delay', () => {
    expect([statusOf('in_progress').label, statusOf('overdue').label]).toEqual(['In progress', 'Not started']);
  });

  it('a list searched in the browser looks through everything on the card', () => {
    const row = t({
      overdueDays: 2, assignee: 'Ann', people: [{ id: '1', name: 'Ann', photoUrl: null }, { id: '2', name: 'Ben', photoUrl: null }], assignedBy: 'Boss',
      description: 'bring the plan', lastWritten: { kind: 'report', text: 'They liked it', at: null, byName: 'Ann', byPhoto: null },
      agencyName: 'Coral', unitNo: 'B12', priority: 'high',
    });
    for (const q of ['visit ben', 'BOSS plan', 'liked coral', 'b12 delayed', 'important', 'not started']) {
      expect([q, textMatches(taskTexts(row), q)]).toEqual([q, true]);
    }
    expect(textMatches(taskTexts(row), 'visit zebra')).toBe(false);
  });

  it('is moved along on its own page: a card of the pipeline opens it, and is not dragged', () => {
    const src = read('pages', 'management', 'TaskPipeline.tsx');
    expect(src).toContain('/management/tasks/${t.id}');
    expect(src).not.toMatch(/draggable|onDrop|api\.(patch|post|put)/);
  });
});
