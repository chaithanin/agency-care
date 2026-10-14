import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { buildCalendarDays, type CalendarDayRow } from '../../src/scheduling/scheduling.service';

/**
 * The three /calendar filters that were rendered and did nothing (2026-10-06).
 *
 * Type, Key Activity and Status were real controls: selectable, counted in the active-filter badge,
 * shown as removable chips — and the filter body was three empty `if` blocks with TODOs saying the
 * fields were missing from the data. A control that acknowledges a choice and changes nothing is
 * worse than a missing one, because the person believes the list in front of them is filtered.
 *
 * One of the three TODOs had gone stale: `status` was on the row all along. The other two needed
 * `kind` and `actionType`, which the server's merge knew and discarded.
 */

const PAGE = readFileSync(
  join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'CalendarPage.tsx'), 'utf8',
).replace(/\s+/g, ' ');

const plan = (date: string, over: Partial<{ status: string; actionType: string | null; agency: string; employee: string }> = {}) => ({
  planDate: new Date(`${date}T00:00:00Z`),
  status: over.status ?? 'pending',
  actionType: over.actionType === undefined ? 'visit_agency' : over.actionType,
  agency: { name: over.agency ?? 'Alpha Agency' },
  employee: { name: over.employee ?? 'Anna Chen' },
});

const task = (date: string | null, over: Partial<{ status: string; title: string; agency: string | null; employee: string }> = {}) => ({
  dueDate: date ? new Date(`${date}T00:00:00Z`) : null,
  status: over.status ?? 'in_progress',
  title: over.title ?? 'Call back',
  agency: over.agency === null ? null : { name: over.agency ?? 'Beta Agency' },
  assignedTo: { name: over.employee ?? 'Bob Jones' },
});

describe('what each calendar row carries', () => {
  it('marks a plan as a plan and keeps its action type', () => {
    const days = buildCalendarDays([plan('2026-10-06')], []);
    expect(days['2026-10-06'][0]).toMatchObject({
      kind: 'plan', actionType: 'visit_agency', status: 'pending', agencyName: 'Alpha Agency',
    });
  });

  it('marks a task as a task with NO action type, rather than a borrowed one', () => {
    // A task has no activity type. Reporting one would put it under a Key Activity it never had.
    const days = buildCalendarDays([], [task('2026-10-06')]);
    expect(days['2026-10-06'][0]).toMatchObject({ kind: 'task', actionType: null });
  });

  it('keeps a plan with no action type as null, not as a guess', () => {
    const days = buildCalendarDays([plan('2026-10-06', { actionType: null })], []);
    expect(days['2026-10-06'][0].actionType).toBeNull();
  });

  it('falls back to the task title when it has no agency', () => {
    const days = buildCalendarDays([], [task('2026-10-06', { agency: null, title: 'Prepare quote' })]);
    expect(days['2026-10-06'][0].agencyName).toBe('Prepare quote');
  });

  it('drops a task with no due date, which belongs to no day', () => {
    const days = buildCalendarDays([], [task(null)]);
    expect(Object.keys(days)).toEqual([]);
  });

  it('merges plans and tasks onto the same day', () => {
    const days = buildCalendarDays([plan('2026-10-06')], [task('2026-10-06')]);
    expect(days['2026-10-06']).toHaveLength(2);
    expect(days['2026-10-06'].map((r) => r.kind)).toEqual(['plan', 'task']);
  });

  it('groups by date', () => {
    const days = buildCalendarDays([plan('2026-10-06'), plan('2026-10-07')], []);
    expect(Object.keys(days).sort()).toEqual(['2026-10-06', '2026-10-07']);
  });
});

/**
 * The filtering itself lives in the page. Its rules are re-stated here as a function so the three
 * that mattered can be pinned, and the page's source is checked below so this cannot pass while the
 * page does something else.
 */
describe('the three filters that used to do nothing', () => {
  const keep = (v: CalendarDayRow, f: { type?: string[]; keyActivity?: string; status?: string }) => {
    if (f.type?.length) {
      const label = v.kind === 'task' ? 'Task' : 'Activity';
      if (!f.type.includes(label)) return false;
    }
    if (f.keyActivity && v.actionType !== f.keyActivity) return false;
    if (f.status && v.status !== f.status) return false;
    return true;
  };
  const rows = buildCalendarDays(
    [plan('2026-10-06', { status: 'done', actionType: 'visit_agency' }),
      plan('2026-10-06', { status: 'pending', actionType: 'training' })],
    [task('2026-10-06', { status: 'in_progress' })],
  )['2026-10-06'];

  it('Type keeps only the chosen kinds', () => {
    expect(rows.filter((r) => keep(r, { type: ['Task'] }))).toHaveLength(1);
    expect(rows.filter((r) => keep(r, { type: ['Activity'] }))).toHaveLength(2);
    expect(rows.filter((r) => keep(r, { type: ['Activity', 'Task'] }))).toHaveLength(3);
  });

  it('Status keeps only that status', () => {
    expect(rows.filter((r) => keep(r, { status: 'done' }))).toHaveLength(1);
    expect(rows.filter((r) => keep(r, { status: 'pending' }))).toHaveLength(1);
  });

  it('Key Activity EXCLUDES tasks, which have no activity type', () => {
    // The alternative — letting rows the filter cannot apply to pass through — is what made these
    // controls look like they were doing nothing even once they worked.
    const out = rows.filter((r) => keep(r, { keyActivity: 'visit_agency' }));
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe('plan');
  });

  it('no filter keeps everything', () => {
    expect(rows.filter((r) => keep(r, {}))).toHaveLength(3);
  });

  it('two filters narrow together rather than either alone', () => {
    expect(rows.filter((r) => keep(r, { type: ['Activity'], status: 'done' }))).toHaveLength(1);
    expect(rows.filter((r) => keep(r, { type: ['Task'], status: 'done' }))).toHaveLength(0);
  });
});

describe('the page really filters, and offers only options it can honour', () => {
  it('applies all three, with no empty TODO blocks left', () => {
    // The Type check moved to the shared `kindLabel` when appointments joined the merge
    // (FR11, 2026-10-14). Same control, three kinds instead of two.
    expect(PAGE).toContain('if (!filterType.includes(kindLabel(v.kind))) return false;');
    expect(PAGE).toContain('if (filterKeyActivity && v.actionType !== filterKeyActivity) return false;');
    expect(PAGE).toContain('if (filterStatus && v.status !== filterStatus) return false;');
    expect(PAGE).not.toContain('TODO: Need activityType field');
    expect(PAGE).not.toContain('TODO: Need keyActivity field');
    expect(PAGE).not.toContain('TODO: Use v.status when available');
  });

  it('derives every option list from the loaded rows', () => {
    // Hardcoded lists are how a filter comes to offer 25 choices the data cannot answer.
    expect(PAGE).toContain('const kinds = new Set(allVisits.map((v) => kindLabel(v.kind)));');
    expect(PAGE).toContain('const statuses = useMemo(');
    expect(PAGE).toContain('const keyActivities = useMemo(');
  });

  it('no longer carries the hardcoded lists it could not honour', () => {
    expect(PAGE).not.toContain("'Conversation', 'Task', 'Birthday'");
    expect(PAGE).not.toContain("'AG Bring Customer',");
  });
});
