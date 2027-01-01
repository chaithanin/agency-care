import { seenTaskWhere } from '../../src/task/task-private.rules';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MGMT_TASKS, ManagementService } from '../../src/management/management.service';
import { LinkedTaskService } from '../../src/task-link/linked-task.service';
import {
  AGENCY_TEAM_REQUEST_SOURCE, TEAM_REQUEST_WHERE, UNMARKED_FROM, UNMARKED_UNTIL, groupTeamRequests, isTeamRequestTask,
  teamRequestProgress, teamRequestSource, teamRequestStatus,
} from '../../src/task/agency-team-request.rules';
import { allowedStatuses, managedIn } from '../../src/task/task-edit.rules';
import { TaskService } from '../../src/task/task.service';
import { pathForRequest, pathForTab, tabForPath } from '../../../web/src/utils/agencyRequests';
import { matchesTeamFilter, openTeamRequests, personStatusLabel, teamRequestFilters, teamRequestStatusLabel } from '../../../web/src/utils/teamRequests';

/**
 * "New request" on Agency Approvals (owner, 2026-12-08): "when we add new request the request
 * disappears ... we need to be able to see all the list of the request and see the status if it is
 * done or pending, need to show the request in tasks, and also in agency request".
 */
type Row = Record<string, any>;
const RID = '11111111-1111-4111-8111-111111111111';
const who = (id: string, role: string) => ({ id, role, activeRole: role }) as never;
const MIA = who('u-mia', 'manager');
const LEE = who('u-lee', 'closer');
const SAM = who('u-sam', 'sales');
const TOM = who('u-tom', 'sales');
const EMPS: Row[] = [
  { id: 'e-mia', userId: 'u-mia', name: 'Mia', teamId: null, isActive: true },
  { id: 'e-lee', userId: 'u-lee', name: 'Lee', teamId: 'team-a', isActive: true },
  { id: 'e-sam', userId: 'u-sam', name: 'Sam', teamId: 'team-a', isActive: true },
  { id: 'e-tom', userId: 'u-tom', name: 'Tom', teamId: 'team-b', isActive: true },
  { id: 'e-old', userId: 'u-old', name: 'Old', teamId: null, isActive: false },
];
const emp = (id: string) => EMPS.find((e) => e.id === id)!;

function world(rows: Row[] = [], files: Record<string, number> = {}) {
  const tasks = rows.map((t) => ({ assigneeIds: [t.assignedToId], ...t }));
  const full = (t: Row) => ({ ...t, assignedTo: emp(t.assignedToId), agency: t.agencyId ? { id: t.agencyId, name: 'Siam Agency', code: 'AG1' } : null });
  const prisma: any = {
    agency: { findUnique: jest.fn(async ({ where }: any) => (where.id === 'ag1' ? { id: 'ag1' } : null)) },
    employee: {
      findUnique: jest.fn(async ({ where }: any) => EMPS.find((e) => e.userId === where.userId) ?? null),
      findFirst: jest.fn(async ({ where }: any) => EMPS.find((e) => e.userId === where.userId) ?? null),
      findMany: jest.fn(async ({ where }: any) => (where.OR
        ? EMPS.filter((e) => where.OR[0].id.in.includes(e.id) || where.OR[1].userId.in.includes(e.userId))
        : where.teamId // the members of a team somebody leads (common/customer-sight.ts)
          ? EMPS.filter((e) => where.teamId.in.includes(e.teamId) && e.isActive)
          : EMPS.filter((e) => where.id.in.includes(e.id) && (where.isActive === undefined || e.isActive === where.isActive)))),
    },
    // Team.leaderId: Lee is the leader set on team-a (2026-12-10 — the closer role alone opens no team)
    team: { findMany: jest.fn(async ({ where }: any) => (where.leaderId === 'e-lee' ? [{ id: 'team-a' }] : [])) },
    task: {
      findMany: jest.fn(async ({ where }: any) => (where.sourceId?.startsWith
        ? tasks.filter((t) => t.sourceType === where.sourceType && t.sourceId?.startsWith(where.sourceId.startsWith))
        : [...tasks].reverse().map(full))),
      create: jest.fn(async ({ data }: any) => {
        const t = { id: `t${tasks.length + 1}`, status: 'pending', createdAt: new Date(), ...data };
        tasks.push(t);
        return full(t);
      }),
    },
    attachment: { groupBy: jest.fn(async () => Object.entries(files).map(([entityId, n]) => ({ entityId, _count: { _all: n } }))) },
  };
  const notif = { createInAppFor: jest.fn(async () => undefined) };
  const svc = new TaskService(prisma, {} as any, {} as any, { log: jest.fn(async () => undefined) } as any, {} as any, notif as any, {} as any);
  return { svc, prisma, tasks, notif };
}
const ask = (extra: Row = {}) => ({ requestId: RID, agencyId: 'ag1', title: ' Check the agreement ', assigneeIds: ['e-sam', 'e-tom'], tag: 'other', ...extra }) as never;
const marked = (id: string, person: string, extra: Row = {}): Row => ({
  id, title: 'Check the agreement', status: 'pending', type: 'manual', agencyId: 'ag1', createdById: 'e-mia',
  assignedToId: person, createdAt: new Date('2026-12-20T03:00:00Z'), ...teamRequestSource(RID, person), ...extra,
});

describe('sending a request', () => {
  it('one task per person, all carrying the request, each person told', async () => {
    const w = world();
    const res = await w.svc.createTeamRequest(MIA, ask());
    expect(res).toEqual({ id: RID, tasks: [{ id: 't1', employeeId: 'e-sam' }, { id: 't2', employeeId: 'e-tom' }], failed: [] });
    expect(w.tasks.map((t) => [t.title, t.assignedToId, t.agencyId, t.sourceType, t.sourceId])).toEqual([
      ['Check the agreement', 'e-sam', 'ag1', AGENCY_TEAM_REQUEST_SOURCE, `${RID}:e-sam`],
      ['Check the agreement', 'e-tom', 'ag1', AGENCY_TEAM_REQUEST_SOURCE, `${RID}:e-tom`],
    ]);
    expect((w.notif.createInAppFor.mock.calls as any[]).map((c) => c[1])).toEqual(['u-sam', 'u-tom']);
  });

  it('somebody who left does not stop the others, and sending again reaches only who is missing', async () => {
    const w = world();
    const first = await w.svc.createTeamRequest(MIA, ask({ assigneeIds: ['e-sam', 'e-old'] }));
    expect(first.tasks).toHaveLength(1);
    expect(first.failed).toEqual([{ employeeId: 'e-old', error: 'This person is no longer active' }]);
    const again = await w.svc.createTeamRequest(MIA, ask({ assigneeIds: ['e-sam', 'e-tom'] }));
    expect(again.tasks).toEqual([{ id: 't1', employeeId: 'e-sam' }, { id: 't2', employeeId: 'e-tom' }]);
    expect(w.tasks).toHaveLength(2);
    expect(groupTeamRequests(w.tasks as never)).toHaveLength(1);
  });

  it('nobody reached is an error, with the reason', async () => {
    await expect(world().svc.createTeamRequest(MIA, ask({ assigneeIds: ['e-old'] }))).rejects.toBeInstanceOf(BadRequestException);
    // a seller may give a task only to themselves: the rule of every task
    await expect(world().svc.createTeamRequest(SAM, ask({ assigneeIds: ['e-tom'] }))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses an unknown agency, an empty title, and adding to somebody else\'s request', async () => {
    await expect(world().svc.createTeamRequest(MIA, ask({ agencyId: 'nope' }))).rejects.toBeInstanceOf(NotFoundException);
    await expect(world().svc.createTeamRequest(MIA, ask({ title: '   ' }))).rejects.toBeInstanceOf(BadRequestException);
    const w = world([marked('t1', 'e-sam')]);
    await expect(w.svc.createTeamRequest(LEE, ask({ assigneeIds: ['e-sam'] }))).rejects.toBeInstanceOf(ConflictException);
  });

  it('its tasks close like any other: the source decides nothing', async () => {
    const t = marked('t1', 'e-sam');
    expect(managedIn(t as never)).toBeNull();
    expect(allowedStatuses(t as never)).toEqual(['in_progress', 'done', 'cancelled']);
    await expect(new LinkedTaskService({} as any).beforeTaskStatus(t as never, 'done', MIA)).resolves.toBeNull();
  });
});

describe('the list of requests', () => {
  it('one row per request: who asked, each person and where they stand, files counted once', async () => {
    const w = world([marked('t1', 'e-sam', { status: 'done' }), marked('t2', 'e-tom')], { t1: 2, t2: 2 });
    const [r, ...rest] = await w.svc.teamRequests(MIA);
    expect(rest).toEqual([]);
    expect(r).toMatchObject({ id: RID, title: 'Check the agreement', askedBy: 'Mia', status: 'in_progress', done: 1, total: 2, fileCount: 2, agency: { name: 'Siam Agency' } });
    expect(r.people.map((p) => [p.taskId, p.name, p.status, p.canOpen])).toEqual([['t1', 'Sam', 'done', true], ['t2', 'Tom', 'pending', true]]);
  });

  it('who asked and everybody on each task come with their staff ids, for their faces (owner, 2026-12-28)', async () => {
    const w = world([marked('t1', 'e-sam', { assigneeIds: ['e-sam', 'e-tom'] })]);
    const [r] = await w.svc.teamRequests(MIA);
    expect(r).toMatchObject({ askedBy: 'Mia', askedByEmployeeId: 'e-mia' });
    expect(r.people[0].staff).toEqual([{ name: 'Sam', employeeId: 'e-sam' }, { name: 'Tom', employeeId: 'e-tom' }]);
    expect(r.people[0].name).toBe('Sam, Tom');
    // an older task keeps the sender's login id: the same person is found
    const [old] = await world([marked('t1', 'e-sam', { createdById: 'u-mia' })]).svc.teamRequests(MIA);
    expect(old).toMatchObject({ askedBy: 'Mia', askedByEmployeeId: 'e-mia' });
    // nobody to find: no name and no face, never a stranger's
    const [unknown] = await world([marked('t1', 'e-sam', { createdById: 'e-gone' })]).svc.teamRequests(MIA);
    expect(unknown).toMatchObject({ askedBy: null, askedByEmployeeId: null });
  });

  it('management, the sender, the people on it and their team leader see it; nobody else', async () => {
    const rows = [marked('t1', 'e-sam')];
    expect(await world(rows).svc.teamRequests(MIA)).toHaveLength(1);
    expect(await world(rows).svc.teamRequests(SAM)).toHaveLength(1);
    const [seenByLeader] = await world(rows).svc.teamRequests(LEE);
    expect(seenByLeader.people[0].canOpen).toBe(false); // the task page is for the people on it
    expect(await world(rows).svc.teamRequests(TOM)).toEqual([]);
    expect(await world([marked('t1', 'e-sam', { createdById: 'e-tom' })]).svc.teamRequests(TOM)).toHaveLength(1);
  });

  it('a request made before the mark is recognised, and other tasks are not', () => {
    const { sourceType: _s, sourceId: _i, ...plain } = marked('old', 'e-mia', { createdAt: new Date('2026-12-07T04:00:00Z') });
    expect(isTeamRequestTask(plain as never)).toBe(true);
    const not: Row[] = [
      { agencyId: null }, { type: 'auto' }, { visitPlanId: 'v' }, { dealId: 'd' }, { customerLeadId: 'c' }, { workflowInstanceId: 'w' },
      { helpRequestId: 'h' }, { depositId: 'p' }, { onboardingId: 'o' }, { isRecurring: true }, { sourceType: 'chat_message' },
      { createdAt: new Date(UNMARKED_FROM.getTime() - 1) }, { createdAt: UNMARKED_UNTIL },
    ];
    for (const x of not) expect([x, isTeamRequestTask({ ...plain, ...x } as never)]).toEqual([x, false]);
    // the database filter names the same fields
    expect(Object.keys(TEAM_REQUEST_WHERE.OR[1]).sort()).toEqual([
      'agencyId', 'createdAt', 'customerLeadId', 'dealId', 'depositId', 'helpRequestId', 'isRecurring', 'onboardingId', 'sourceType', 'type', 'visitPlanId', 'workflowInstanceId',
    ]);
  });

  it('unmarked tasks sent in one go are one request; the same words an hour later are another', () => {
    const at = (id: string, person: string, time: string, extra: Row = {}) => ({ ...marked(id, person), sourceType: null, sourceId: null, createdAt: new Date(`2026-12-07T${time}Z`), ...extra });
    const groups = groupTeamRequests([
      at('a', 'e-sam', '04:00:00'), at('b', 'e-tom', '04:00:05'), at('c', 'e-sam', '05:00:00'), at('d', 'e-sam', '04:00:06', { title: 'Another' }),
    ] as never);
    expect(groups.map((g) => [g.id, g.tasks.map((t) => t.id)])).toEqual([['c', ['c']], ['d', ['d']], ['a', ['a', 'b']]]);
  });

  it('where the whole request stands', () => {
    expect(teamRequestStatus(['pending', 'overdue'])).toBe('pending');
    expect(teamRequestStatus(['done', 'pending'])).toBe('in_progress');
    expect(teamRequestStatus(['submitted'])).toBe('in_progress');
    expect(teamRequestStatus(['done', 'cancelled'])).toBe('done'); // one who cannot does not hold up the rest
    expect(teamRequestStatus(['cancelled', 'cancelled'])).toBe('cancelled');
  });

  it('the due date is the next one still to meet, and lateness counts open tasks only', () => {
    const d = (s: string) => new Date(`${s}T00:00:00Z`);
    const tasks = [marked('a', 'e-sam', { status: 'done', dueDate: d('2026-12-10') }), marked('b', 'e-tom', { dueDate: d('2026-12-18'), carryCount: 0 })];
    expect(teamRequestProgress(tasks as never, '2026-12-20')).toEqual({ status: 'in_progress', done: 1, total: 2, dueDate: d('2026-12-18'), overdueDays: 2 });
    expect(teamRequestProgress([tasks[0]] as never, '2026-12-20')).toMatchObject({ status: 'done', dueDate: d('2026-12-10'), overdueDays: 0 });
  });
});

describe('in Tasks', () => {
  it('each task says it is a request, and a team leader also gets the ones they sent outside the team', async () => {
    const w = world([marked('t1', 'e-tom', { createdById: 'e-lee' })]);
    const [t] = await w.svc.list(LEE, {});
    expect(t.teamRequest).toBe(true);
    const { where } = (w.prisma.task.findMany.mock.calls as any[])[0][0];
    // Since 2026-12-10 the team comes from being its leader (Team.leaderId), through task-sight.ts;
    // the tasks they are on and the ones they assigned are theirs too, as for every scoped role.
    expect(where.AND).toEqual([
      seenTaskWhere({ userId: 'u-lee', employeeId: 'e-lee', reportIds: [] }), // not a task kept private from them
      { OR: [
        { assignedToId: 'e-lee' }, { assigneeIds: { has: 'e-lee' } },
        { assignedTo: { teamId: { in: ['team-a'] } } },
        { createdById: { in: ['e-lee', 'u-lee'] } },
        { createdById: 'e-lee', AND: [TEAM_REQUEST_WHERE] },
      ] },
    ]);
  });

  it('on the Management board, with a filter of their own (newest first) and the name of who asked', async () => {
    expect(MGMT_TASKS.OR[1]).toBe(TEAM_REQUEST_WHERE);
    const queries: Row[] = [];
    const prisma: any = {
      task: { findMany: async (q: Row) => { queries.push(q); return [{ ...marked('t1', 'e-sam'), assignedTo: emp('e-sam'), agency: { name: 'Siam Agency' } }]; } },
      user: { findMany: async () => [] },
      employee: { findMany: async () => [{ ...emp('e-mia'), position: 'sales_manager', jobPosition: null }] },
    };
    const [row] = await new ManagementService(prisma, {} as any, {} as any).list(MIA, 'requests');
    expect(queries[0].where.AND).toEqual([MGMT_TASKS, seenTaskWhere({ userId: 'u-mia', employeeId: null, reportIds: [] }), TEAM_REQUEST_WHERE]);
    expect(queries[0].orderBy).toEqual([{ createdAt: 'desc' }]);
    expect(row).toMatchObject({ assignedBy: 'Mia', agencyName: 'Siam Agency', teamRequest: true });
  });
});

describe('the pages', () => {
  const web = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');
  const row = (extra: Row = {}): any => ({
    id: RID, title: 'Check the agreement', agency: { id: 'ag1', name: 'Siam Agency', code: 'AG1' }, status: 'in_progress', done: 1, total: 3,
    overdueDays: 0, fileCount: 1, createdAt: '2026-12-08T03:00:00Z', people: [], ...extra,
  });

  it('a request sent from the Agency Approvals tab lands on Team Requests, beside it (2026-12-10)', () => {
    // Agency Approvals is a tab of Agency Requests since 2026-12-10; Team Requests is the tab next to it
    const page = web('pages', 'AgencyApprovalsPage.tsx');
    expect(page).toContain("onCreated={() => nav(pathForTab('team'))}");
  });

  it('Agency Requests has them in All and on their own tab, and a row opens its request', () => {
    // in All through the server's list (api/src/agency-requests, kind `team`) - test/agency-requests
    const svc = readFileSync(join(__dirname, '../../src/agency-requests/agency-requests.service.ts'), 'utf8');
    expect(svc).toContain('groupTeamRequests(tasks)');
    expect(svc).toContain('teamRequestProgress(g.tasks, today)');
    for (const url of [pathForTab('team'), pathForRequest('team', RID)]) {
      const [path, search] = url.split('?');
      expect(tabForPath(path, `?${search}`)).toBe('team');
    }
    expect(web('pages', 'AgencyRequestsPage.tsx')).toContain("get('request')");
  });

  it('the status words and filters', () => {
    expect(teamRequestStatusLabel({ status: 'in_progress', done: 0, total: 1 })).toBe('In progress');
    expect(teamRequestStatusLabel({ status: 'done', done: 3, total: 3 })).toBe('Done');
    expect(personStatusLabel('overdue')).toBe('Pending');
    const rows = [row({ status: 'pending', overdueDays: 2 }), row(), row({ status: 'done' })];
    expect(teamRequestFilters(rows).map((f) => [f.label, f.count])).toEqual([['All', 3], ['Pending', 1], ['In progress', 1], ['Done', 1], ['Overdue', 1]]);
    expect(teamRequestFilters([]).map((f) => f.label)).toEqual(['All', 'Pending', 'In progress', 'Done']);
    expect(matchesTeamFilter(rows[0], 'overdue')).toBe(true);
    expect(openTeamRequests(rows)).toBe(2);
  });
});
