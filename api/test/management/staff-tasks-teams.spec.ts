import { readFileSync } from 'fs';
import { join } from 'path';
import { bangkokToday } from '../../src/common/day-range';
import { doneOnTime } from '../../src/management/staff-tasks.rules';
import { StaffTasksService } from '../../src/management/staff-tasks.service';

/**
 * #30 (owner, 2026-12-15): "a per-person task report; team graphs" and "a filter by department". The
 * Sellers' tasks page counts everybody as well, narrows to a department, says how many were finished
 * on time, and adds the teams up. Who may be seen is the same as before (staff-tasks.spec.ts).
 */
type Row = Record<string, any>;
const DAY = 86_400_000;
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const TODAY = bangkokToday();
const day = (n: number) => new Date(d(TODAY).getTime() + n * DAY);
const noon = (n: number) => new Date(day(n).getTime() + 5 * 3600_000);
const src = (p: string) => readFileSync(join(__dirname, '../../..', p), 'utf8');

describe('finished on time', () => {
  it('by the Bangkok day it was first due, though the nightly roll-over moved its date', () => {
    const t = (doneAt: Date, dueDate: Date | null, carryCount = 0) => doneOnTime({ status: 'done', doneAt, dueDate, carryCount } as never);
    expect(t(noon(0), day(0))).toBe(true);
    expect(t(noon(0), day(1))).toBe(true);
    expect(t(noon(0), day(-1))).toBe(false);
    // rolled three nights: first due three days ago, so finished late
    expect(t(noon(0), day(0), 3)).toBe(false);
    // 23:30 in Bangkok (16:30 UTC) on the due day - still on time
    expect(t(new Date(day(0).getTime() + 16 * 3600_000 + 30 * 60_000), day(0))).toBe(true);
    // not finished, or no due date: neither
    expect(doneOnTime({ status: 'pending', doneAt: null, dueDate: day(0), carryCount: 0 } as never)).toBeNull();
    expect(t(noon(0), null)).toBeNull();
  });
});

const PEOPLE = [
  { id: 'e-ann', name: 'Ann', teamId: 't-north', team: { name: 'North' }, departmentId: 'd-sales', department: { name: 'Sales' } },
  { id: 'e-ben', name: 'Ben', teamId: 't-north', team: { name: 'North' }, departmentId: 'd-sales', department: { name: 'Sales' } },
  { id: 'e-cat', name: 'Cat', teamId: 't-south', team: { name: 'South' }, departmentId: 'd-ops', department: { name: 'Operations' } },
  { id: 'e-dan', name: 'Dan', teamId: null, team: null, departmentId: null, department: null },
];
const task = (id: string, who: string[], t: Row = {}) => ({
  id, assignedToId: who[0], assigneeIds: who, status: 'pending', dueDate: day(0), carryCount: 0, doneAt: null, privateOwnerId: null, createdById: 'u-x', ...t,
});
const TASKS = [
  task('shared-north', ['e-ann', 'e-ben']),
  task('late-ann', ['e-ann'], { carryCount: 2 }),
  task('done-on-time', ['e-cat'], { status: 'done', doneAt: noon(0), dueDate: day(0) }),
  task('done-late', ['e-cat'], { status: 'done', doneAt: noon(0), dueDate: day(0), carryCount: 4 }),
  task('across', ['e-ben', 'e-cat']),
  task('dan', ['e-dan']),
];

function world(level = 'company') {
  const asked: Row[] = [];
  const prisma = {
    employee: {
      findFirst: async () => ({ id: 'e-me', directReports: [] }),
      findMany: async (a: Row) => {
        asked.push(a.where);
        return PEOPLE.filter((p) => (!a.where.id || a.where.id.in.includes(p.id)) && (!a.where.departmentId || p.departmentId === a.where.departmentId));
      },
    },
    task: { findMany: async (a: Row) => TASKS.filter((t) => [t.assignedToId, ...t.assigneeIds].some((x) => JSON.stringify(a.where).includes(x))) },
  };
  const visibility = { levelFor: async () => level, teamEmployeeIds: async () => ['e-ben'], employeeIdFor: async () => 'e-ann' };
  const svc = new StaffTasksService(prisma as never, visibility as never, { rowsById: async () => [] } as never, { add: async (r: Row[]) => r } as never);
  return { svc, asked };
}
const ME = { id: 'u-me', role: 'manager' } as never;

describe('GET /management/staff-tasks: everybody, a department, the teams', () => {
  it('"all" counts everybody active, whatever their position; the groups are as before', async () => {
    const { svc, asked } = world();
    await svc.summary(ME, { group: 'all' });
    await svc.summary(ME, {});
    await svc.summary(ME, { group: 'management' });
    expect(asked[0]).toEqual({ isActive: true });
    expect(asked[1]).toHaveProperty('position');
    expect(asked[2]).toHaveProperty('OR');
  });

  it('a department narrows the people counted, and their lists', async () => {
    const { svc, asked } = world();
    const s = await svc.summary(ME, { group: 'all', department: 'd-sales' });
    expect(asked[0]).toEqual({ isActive: true, departmentId: 'd-sales' });
    expect(s.people.map((p) => p.name)).toEqual(['Ann', 'Ben']);
    await svc.list(ME, { group: 'all', department: ' d-ops ' });
    expect(asked[1]).toMatchObject({ departmentId: 'd-ops' });
  });

  it('never widens who is seen: a team leader with a department still gets only their team', async () => {
    const { svc } = world('team');
    expect((await svc.summary(ME, { group: 'all', department: 'd-sales' })).people.map((p) => p.name)).toEqual(['Ben']);
  });

  it('each person: their team, department and how many they finished on time', async () => {
    const s = await world().svc.summary(ME, { group: 'all' });
    const cat = s.people.find((p) => p.name === 'Cat')!;
    expect(cat).toMatchObject({ team: 'South', department: 'Operations', completed: 2, onTime: 1, doneLate: 1 });
    expect(s.people.find((p) => p.name === 'Dan')).toMatchObject({ team: null, department: null, onTime: 0, doneLate: 0 });
    expect(s.punctuality).toEqual({ onTime: 1, late: 1 });
    // the figures every page already reads are the same four
    expect(Object.keys(s.all).sort()).toEqual(['completed', 'overdue', 'pending', 'total']);
  });

  it('the teams: a task shared inside one team is one task of it; across two, one of each; no team last', async () => {
    const s = await world().svc.summary(ME, { group: 'all' });
    expect(s.teams.map((t) => [t.name, t.people, t.total, t.pending, t.overdue, t.completed])).toEqual([
      ['North', 2, 3, 3, 1, 0],
      ['South', 1, 3, 1, 0, 2],
      ['No team', 1, 1, 1, 0, 0],
    ]);
    expect(s.all.total).toBe(6);
  });
});

describe('the Sellers\' tasks page', () => {
  const page = src('web/src/pages/management/StaffTasks.tsx');
  it('offers Everyone and a department, and passes both to the figures and the lists', () => {
    expect(page).toContain("['all', 'Everyone']");
    expect(page).toContain('<DepartmentSelect value={department}');
    expect(page.match(/\.\.\.\(department \? \{ department \} : \{\}\)/g)).toHaveLength(2);
  });
  it('shows On time per person, downloads the per-person report, and draws the teams with the shared chart motion', () => {
    expect(page).toContain('>On time</TableCell>');
    expect(page).toContain('exportCsv(');
    expect(page).toContain('<StaffTasksTeams teams={data.teams ?? []} days={days} />');
    const chart = src('web/src/pages/management/StaffTasksTeams.tsx');
    expect(chart).toContain("import { motionProps } from '../../components/ui/chartMotion';");
    expect(chart).toMatch(/stackId="t"/);
  });
});
