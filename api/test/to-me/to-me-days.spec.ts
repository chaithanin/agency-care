import { contentDay, contentDays, leaveStarts, linkedDay, unitDay } from '../../src/to-me/to-me.days';
import { KIND_LABEL, type ToMeItem } from '../../src/to-me/to-me.rules';
import { WAITING_SOURCES, linkedItem } from '../../src/to-me/to-me.waiting';
import { ToMeService } from '../../src/to-me/to-me.service';

/**
 * The work's own day of each To me row (owner, 2027-01-02: "search filter for today tomorrow this week
 * this month"; he chose "the work's own day"). The server says the day; the list filters by it
 * (to-me-filter.spec.ts).
 */
type Row = Record<string, unknown>;
const user = (over: Row = {}) => ({ id: 'u-me', email: 'me@x', name: 'Me', role: 'sales', activeRole: 'sales', additionalRoles: [], isImpersonated: false, employeeId: 'e-me', ...over }) as never;

function fakeDb(over: Partial<Record<string, Row[] | ((args: Row) => Row[])>> = {}) {
  const calls: Record<string, Row[]> = {};
  const table = (name: string) => ({
    findMany: jest.fn(async (args: Row) => {
      (calls[name] ??= []).push(args);
      const o = over[name];
      return typeof o === 'function' ? o(args) : o ?? [];
    }),
    findFirst: jest.fn(async () => null),
  });
  const db = Object.fromEntries(
    ['inAppNotification', 'task', 'leaveRequest', 'marketingContentItem', 'marketingRoleHolder', 'marketingPosition', 'unitRequest', 'agencyDiscountRequest', 'agency', 'employee', 'user']
      .map((n) => [n, table(n)]),
  ) as Record<string, ReturnType<typeof table>>;
  return { db, calls };
}
const src = (name: string) => WAITING_SOURCES.find((s) => s.name === name)!;
const date = (day: string) => new Date(`${day}T00:00:00Z`); // a @db.Date column, as Prisma reads it

describe('a Content Planner item: its publish day, in Bangkok', () => {
  it('the publish moment read in Bangkok, around midnight', () => {
    expect(contentDay({ publishAt: new Date('2027-01-03T16:59:00Z') })).toBe('2027-01-03'); // 23:59 in Bangkok
    expect(contentDay({ publishAt: new Date('2027-01-03T17:00:00Z') })).toBe('2027-01-04'); // 00:00 the next day
  });

  it('no publish day: the plan day it was made for, then its design, then its copy due day', () => {
    expect(contentDay({ publishAt: null, planDay: '2027-01-05', designDueOn: date('2027-01-04') })).toBe('2027-01-05');
    expect(contentDay({ planDay: null, designDueOn: date('2027-01-04'), copyDueOn: date('2027-01-02') })).toBe('2027-01-04');
    expect(contentDay({ copyDueOn: date('2027-01-02') })).toBe('2027-01-02');
  });

  it('NEGATIVE: none of them, or a plan day that is not a day: no day of its own', () => {
    expect(contentDay({})).toBeNull();
    expect(contentDay({ planDay: 'soon' })).toBeNull();
    expect(contentDay({ planDay: '2027-02-30' })).toBeNull();
  });
});

describe('a task and what it was raised from', () => {
  const starts = new Map([['lv1', '2027-01-06']]);

  it('its own due date (a PR\'s due date, a request\'s needed-by day, a help request\'s SLA day are kept there)', () => {
    expect(linkedDay({ sourceType: 'purchase_request', sourceId: 'p1', dueDate: date('2027-01-08') }, starts)).toBe('2027-01-08');
    expect(linkedDay({ sourceType: null, sourceId: null, dueDate: date('2027-01-03') }, starts)).toBe('2027-01-03');
  });

  it('a leave: its first day, since its task has no due date', () => {
    expect(linkedDay({ sourceType: 'leave_request', sourceId: 'lv1', dueDate: null }, starts)).toBe('2027-01-06');
    // a due date someone set on the task wins
    expect(linkedDay({ sourceType: 'leave_request', sourceId: 'lv1', dueDate: date('2027-01-04') }, starts)).toBe('2027-01-04');
  });

  it('NEGATIVE: no due date and not a leave (an approval request, an expense claim): none', () => {
    expect(linkedDay({ sourceType: 'approval_request', sourceId: 'ar1', dueDate: null }, starts)).toBeNull();
    expect(linkedDay({ sourceType: 'expense_claim', sourceId: 'lv1' }, starts)).toBeNull();
  });

  it('linkedItem carries it', () => {
    const t = {
      id: 't1', title: 'Leave: Anna', sourceType: 'leave_request', sourceId: 'lv1', helpRequestId: null,
      assignedToId: 'e-me', createdById: 'u-a', createdAt: new Date('2027-01-02T01:00:00Z'), dueDate: null,
    };
    expect(linkedItem(t, { userId: 'u-me', employeeId: 'e-me' }, new Map(), starts)!.day).toBe('2027-01-06');
    expect(linkedItem({ ...t, sourceType: 'approval_request' }, { userId: 'u-me', employeeId: 'e-me' }, new Map())!.day).toBeNull();
  });
});

describe('a unit request: its appointment, else its follow-up, in Bangkok', () => {
  it('reads the moment in Bangkok', () => {
    expect(unitDay({ appointmentAt: new Date('2027-01-04T18:30:00Z'), followUpAt: new Date('2027-01-02T03:00:00Z') })).toBe('2027-01-05');
    expect(unitDay({ appointmentAt: null, followUpAt: new Date('2027-01-02T03:00:00Z') })).toBe('2027-01-02');
    expect(unitDay({})).toBeNull();
  });
});

describe('the first day of each leave', () => {
  it('one read, of the leave tasks with no due date only', async () => {
    const { db, calls } = fakeDb({ leaveRequest: [{ id: 'lv1', startDate: date('2027-01-06') }] });
    const out = await leaveStarts(db as never, [
      { sourceType: 'leave_request', sourceId: 'lv1', dueDate: null },
      { sourceType: 'leave_request', sourceId: 'lv1', dueDate: null },
      { sourceType: 'leave_request', sourceId: 'lv2', dueDate: date('2027-01-09') },
      { sourceType: 'purchase_request', sourceId: 'p1', dueDate: null },
    ]);
    expect(calls.leaveRequest).toHaveLength(1);
    expect(calls.leaveRequest[0].where).toEqual({ id: { in: ['lv1'] } });
    expect([...out]).toEqual([['lv1', '2027-01-06']]);
  });

  it('NEGATIVE: no leave among them: nothing is read; a read that fails leaves no day, not an error', async () => {
    const { db, calls } = fakeDb();
    expect((await leaveStarts(db as never, [{ sourceType: 'purchase_request', sourceId: 'p1' }])).size).toBe(0);
    expect(calls.leaveRequest).toBeUndefined();
    db.leaveRequest.findMany = jest.fn(async () => { throw new Error('away'); });
    expect((await leaveStarts(db as never, [{ sourceType: 'leave_request', sourceId: 'lv1' }])).size).toBe(0);
  });
});

describe('the Content Planner rows get their days after they are read', () => {
  const row = (id: string): ToMeItem => ({ id, kind: 'approval', from: 'Content Planner', title: id, body: null, who: null, at: '2027-01-02T00:00:00.000Z', link: null, pending: true });

  it('one read by id, whichever read found them; other rows are left as they are', async () => {
    const { db, calls } = fakeDb({ marketingContentItem: [{ id: 'c1', publishAt: new Date('2027-01-04T03:00:00Z') }, { id: 'c2', planDay: '2027-01-09' }] });
    const other: ToMeItem = { ...row('task:t1'), day: '2027-01-05' };
    const out = await contentDays(db as never, [row('content:c1'), other, row('content:c2'), row('content:c3')]);
    expect(calls.marketingContentItem).toHaveLength(1);
    expect(calls.marketingContentItem[0].where).toEqual({ id: { in: ['c1', 'c2', 'c3'] } });
    expect(out.map((i) => [i.id, i.day])).toEqual([['content:c1', '2027-01-04'], ['task:t1', '2027-01-05'], ['content:c2', '2027-01-09'], ['content:c3', null]]);
  });

  it('NEGATIVE: no content row: nothing is read', async () => {
    const { db, calls } = fakeDb();
    await contentDays(db as never, [row('task:t1')]);
    expect(calls.marketingContentItem).toBeUndefined();
  });
});

describe('each waiting source says its rows\' days', () => {
  it('linked tasks read their due dates and the leaves\' first days', async () => {
    const { db, calls } = fakeDb({
      task: [
        { id: 't1', title: 'Leave', sourceType: 'leave_request', sourceId: 'lv1', helpRequestId: null, assignedToId: 'e-me', createdById: 'u-a', createdAt: new Date('2027-01-02T01:00:00Z'), dueDate: null },
        { id: 't2', title: 'PR', sourceType: 'purchase_request', sourceId: 'p1', helpRequestId: null, assignedToId: 'e-me', createdById: 'u-a', createdAt: new Date('2027-01-02T02:00:00Z'), dueDate: date('2027-01-08') },
      ],
      leaveRequest: [{ id: 'lv1', startDate: date('2027-01-06') }],
    });
    const out = await src('linked tasks').read(db as never, user());
    expect((calls.task[0].select as Row).dueDate).toBe(true);
    expect(out.map((i) => [i.id, i.day])).toEqual([['task:t1', '2027-01-06'], ['task:t2', '2027-01-08']]);
  });

  it('a task handed in for approval: its due date', async () => {
    const { db, calls } = fakeDb({ task: [{ id: 't3', title: 'Report', submittedAt: new Date('2027-01-02T05:00:00Z'), createdAt: new Date('2027-01-01T00:00:00Z'), dueDate: date('2027-01-03'), assignedTo: null }] });
    const [it] = await src('tasks handed in for approval').read(db as never, user({ role: 'manager', activeRole: 'manager' }));
    expect((calls.task[0].select as Row).dueDate).toBe(true);
    expect(it.day).toBe('2027-01-03');
  });

  it('a unit request: its appointment or follow-up', async () => {
    const { db, calls } = fakeDb({ unitRequest: [{ id: 'ur1', project: 'P', room: 'R', customerName: null, agencyName: null, requestedById: null, createdAt: new Date('2027-01-01T00:00:00Z'), appointmentAt: null, followUpAt: new Date('2027-01-05T02:00:00Z') }] });
    const [it] = await src('unit requests').read(db as never, user());
    expect(calls.unitRequest[0].select).toMatchObject({ appointmentAt: true, followUpAt: true });
    expect(it.day).toBe('2027-01-05');
  });

  it('content items: after the read (so the read itself is as it was), by `days`', () => {
    expect(src('content items for approval').days).toBe(contentDays);
    for (const s of WAITING_SOURCES.filter((x) => x.name !== 'content items for approval')) expect(s.days).toBeUndefined();
  });
});

describe('the service reads the days for the list, not for the bell\'s count', () => {
  const content = { id: 'c1', title: 'Story – Marina Golden Bay · 3 Jan', project: 'Marina Golden Bay', ownerId: 'u-w', submittedAt: new Date('2027-01-02T03:00:00Z'), createdAt: new Date('2027-01-01T00:00:00Z'), publishAt: new Date('2027-01-03T02:00:00Z') };

  it('the list: each content row with its publish day', async () => {
    const { db } = fakeDb({ marketingContentItem: [content], user: [{ id: 'u-w', name: 'Freya' }] });
    const out = await new ToMeService(db as never).list(user({ role: 'manager', activeRole: 'manager' }));
    expect(out.waiting).toEqual([expect.objectContaining({ id: 'content:c1', day: '2027-01-03' })]);
    expect(db.marketingContentItem.findMany).toHaveBeenCalledTimes(2);
  });

  it('the count: no second read', async () => {
    const { db } = fakeDb({ marketingContentItem: [content] });
    expect(await new ToMeService(db as never).counts(user({ role: 'manager', activeRole: 'manager' }))).toEqual({ toMe: 1, waiting: 1 });
    expect(db.marketingContentItem.findMany).toHaveBeenCalledTimes(1);
  });

  it('NEGATIVE: days that cannot be read leave the rows in the list, on the day they came in', async () => {
    let n = 0;
    const { db } = fakeDb({ marketingContentItem: () => { n += 1; if (n > 1) throw new Error('away'); return [content]; } });
    const svc = new ToMeService(db as never);
    const warn = jest.spyOn((svc as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);
    const out = await svc.list(user({ role: 'manager', activeRole: 'manager' }));
    expect(out.waiting.map((w) => [w.id, w.day])).toEqual([['content:c1', undefined]]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('the days of content items for approval could not be read'));
  });

  it('notes carry no day of their own: a mention, a tag or a reply goes by when it came in', async () => {
    const { db } = fakeDb({ inAppNotification: [{ id: 'n1', type: 'record_chat', title: 'Thom tagged you: Visit', body: 'hi', read: false, link: null, createdAt: new Date('2027-01-02T02:00:00Z') }] });
    const out = await new ToMeService(db as never).list(user());
    expect(out.notes[0].day).toBeUndefined();
  });
});

describe('the words', () => {
  it('"For approval", not "Approval" (owner, 2027-01-02: "Change word to be For approval")', () => {
    expect(KIND_LABEL.approval).toBe('For approval');
  });
});
