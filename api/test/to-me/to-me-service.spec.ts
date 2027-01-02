import { ToMeService } from '../../src/to-me/to-me.service';
import { WAITING_SOURCES, decidesDiscount, isManager, linkedItem, LINKED } from '../../src/to-me/to-me.waiting';
import { canDecideDiscount } from '../../src/integrations/booking/agency-activity.permissions';
import { NotificationController } from '../../src/notification/notification.controller';

/**
 * To me's server side (owner, 2027-01-02): what waits for you is read live from each record, so it
 * leaves the moment it is decided; the notes are the bell's rows, red until opened.
 */
type Row = Record<string, unknown>;
const user = (over: Row = {}) => ({ id: 'u-me', email: 'me@x', name: 'Me', role: 'sales', activeRole: 'sales', additionalRoles: [], isImpersonated: false, employeeId: 'e-me', ...over }) as never;

function fakeDb(over: Partial<Record<string, Row[]>> = {}) {
  const calls: Record<string, Row[]> = {};
  const table = (name: string) => ({
    findMany: jest.fn(async (args: Row) => {
      (calls[name] ??= []).push(args);
      return over[name] ?? [];
    }),
    findFirst: jest.fn(async () => null),
  });
  const db = {
    inAppNotification: table('inAppNotification'),
    task: table('task'),
    marketingContentItem: table('marketingContentItem'),
    // who holds each marketing position: the Marketing manager also approves an open position's work (2027-01-02)
    marketingRoleHolder: table('marketingRoleHolder'),
    marketingPosition: table('marketingPosition'),
    unitRequest: table('unitRequest'),
    agencyDiscountRequest: table('agencyDiscountRequest'),
    agency: table('agency'),
    employee: table('employee'),
    user: table('user'),
  };
  return { db, calls };
}

describe('a linked task as a waiting item', () => {
  const me = { userId: 'u-me', employeeId: 'e-me' };
  const names = new Map([['u-asker', 'Asker Name']]);
  const task = (over: Row = {}) => ({
    id: 't1', title: 'Approve: new laptop', sourceType: 'approval_request', sourceId: 'ar1', helpRequestId: null,
    assignedToId: 'e-me', createdById: 'u-asker', createdAt: new Date('2027-01-02T01:00:00Z'), ...over,
  }) as never;

  it('an approval request you hold opens the request, from the person who asked', () => {
    expect(linkedItem(task(), me, names)).toEqual({
      id: 'task:t1', kind: 'approval', from: 'Approval request', title: 'Approve: new laptop', body: null,
      who: { name: 'Asker Name', userId: 'u-asker' }, at: '2027-01-02T01:00:00.000Z', link: '/approvals?request=ar1', pending: true,
      day: null, // an approval request has no day of its own (to-me.days.ts)
    });
  });

  it('leave, a PR, an expense, advertising and material requests are approvals; each opens its own page', () => {
    expect(linkedItem(task({ sourceType: 'leave_request', sourceId: 'l1' }), me, names)!.link).toBe('/leave?request=l1');
    expect(linkedItem(task({ sourceType: 'purchase_request', sourceId: 'p1' }), me, names)!.link).toBe('/pr/p1');
    expect(linkedItem(task({ sourceType: 'expense_claim', sourceId: 'x1' }), me, names)!.link).toBe('/management/tasks/t1');
    expect(linkedItem(task({ sourceType: 'advertising_request', sourceId: 'a1' }), me, names)!.link).toBe('/advertising/a1');
    expect(linkedItem(task({ sourceType: 'material_request', sourceId: 'm1' }), me, names)!.link).toBe('/material-requests/m1');
    for (const s of ['approval_request', 'leave_request', 'purchase_request', 'expense_claim', 'advertising_request', 'material_request']) {
      expect(LINKED[s].kind).toBe('approval');
    }
  });

  it('help requests, agency requests and chat lines made into a task are requests, to everyone on them', () => {
    const help = linkedItem(task({ sourceType: null, sourceId: null, helpRequestId: 'h1', assignedToId: 'e-other' }), me, names)!;
    expect(help).toMatchObject({ kind: 'request', from: 'Help request', link: '/help-requests?id=h1' });
    expect(linkedItem(task({ sourceType: 'agency_team_request', assignedToId: 'e-other' }), me, names)!.kind).toBe('request');
    expect(linkedItem(task({ sourceType: 'record_message', assignedToId: 'e-other' }), me, names)!.from).toBe('Chat');
  });

  it('NEGATIVE: a decision only for the person holding it; nothing you asked of yourself; other tasks are not to you', () => {
    // tagged on an approval request (on the task, not holding it): told, not the one deciding
    expect(linkedItem(task({ assignedToId: 'e-other' }), me, names)).toBeNull();
    expect(linkedItem(task({ createdById: 'u-me' }), me, names)).toBeNull();
    expect(linkedItem(task({ sourceType: 'appointment' }), me, names)).toBeNull();
    expect(linkedItem(task({ sourceType: null }), me, names)).toBeNull();
  });
});

describe('the waiting sources ask the rules each page decides by', () => {
  const src = (name: string) => WAITING_SOURCES.find((s) => s.name === name)!;

  it('linked tasks: open ones you hold or are on, of the linked kinds', async () => {
    const { db, calls } = fakeDb();
    await src('linked tasks').read(db as never, user());
    const where = calls.task[0].where as Row;
    expect(where.status).toEqual({ notIn: ['done', 'cancelled'] });
    expect(where.OR).toEqual([{ assignedToId: 'e-me' }, { assigneeIds: { has: 'e-me' } }]);
    expect(JSON.stringify(where.AND)).toContain('"helpRequestId":{"not":null}');
  });

  it('tasks handed in for approval: managers only, not their own, not the linked kinds, as far as they may see', async () => {
    const { db, calls } = fakeDb();
    expect(await src('tasks handed in for approval').read(db as never, user())).toEqual([]);
    expect(calls.task).toBeUndefined();
    await src('tasks handed in for approval').read(db as never, user({ role: 'manager', activeRole: 'manager' }));
    const where = calls.task[0].where as Row;
    expect(where).toMatchObject({ status: 'submitted', helpRequestId: null, assignedToId: { not: 'e-me' } });
    expect(JSON.stringify(where.AND)).toContain('"sourceType":{"notIn":[');
    expect(isManager({ role: 'admin', activeRole: 'sales' } as never)).toBe(true);
    expect(isManager({ role: 'closer', activeRole: 'manager' } as never)).toBe(false);
  });

  it('content items: your own approvals; with none chosen, a manager\'s; never the writer\'s', async () => {
    const { db, calls } = fakeDb();
    await src('content items for approval').read(db as never, user({ role: 'marketing', activeRole: 'marketing' }));
    expect(calls.marketingContentItem[0].where).toEqual({ status: 'waiting_approval', ownerId: { not: 'u-me' }, OR: [{ approverId: 'u-me' }] });
    await src('content items for approval').read(db as never, user({ role: 'manager', activeRole: 'manager' }));
    expect(calls.marketingContentItem[1].where).toEqual({ status: 'waiting_approval', ownerId: { not: 'u-me' }, OR: [{ approverId: 'u-me' }, { approverId: null }] });
    // nobody here holds the Marketing manager position: no second read
    expect(calls.marketingRoleHolder).toHaveLength(2);
    expect(calls.marketingContentItem).toHaveLength(2);
  });

  it('content items: the Marketing manager also has an open position\'s work stored on her (content-open-positions.spec.ts)', async () => {
    const { db, calls } = fakeDb({ marketingRoleHolder: [{ role: 'marketing_manager', userId: 'u-me' }] });
    await src('content items for approval').read(db as never, user({ role: 'marketing', activeRole: 'marketing' }));
    expect(calls.marketingContentItem[1].where).toEqual({
      status: 'waiting_approval', AND: [{ OR: [{ ownerId: 'u-me' }, { designerId: 'u-me' }] }, { OR: [{ approverId: 'u-me' }, { approverId: null }] }],
    });
  });

  it('unit requests given to you as closer, until the appointment is set', async () => {
    const { db, calls } = fakeDb({ unitRequest: [{ id: 'ur1', project: 'Olympus', room: 'A-101', customerName: 'Mr K', agencyName: 'Sea Realty', requestedById: 'u-s', createdAt: new Date('2027-01-01T00:00:00Z') }], user: [{ id: 'u-s', name: 'Seller S' }] });
    const [it] = await src('unit requests').read(db as never, user());
    expect(calls.unitRequest[0].where).toEqual({ closerId: 'u-me', status: 'closer_review' });
    expect(it).toMatchObject({ kind: 'request', title: 'Olympus A-101', body: 'Mr K · Sea Realty', who: { name: 'Seller S', userId: 'u-s' }, link: '/price-list?tab=requests' });
  });

  it('discount requests and new agencies: only the roles that decide them', async () => {
    const { db, calls } = fakeDb();
    expect(await src('discount requests').read(db as never, user())).toEqual([]);
    expect(await src('new agencies for approval').read(db as never, user())).toEqual([]);
    expect(calls.agencyDiscountRequest).toBeUndefined();
    expect(calls.agency).toBeUndefined();
    await src('discount requests').read(db as never, user({ role: 'closer', activeRole: 'closer' }));
    expect(calls.agencyDiscountRequest[0].where).toEqual({ status: 'pending' });
    await src('new agencies for approval').read(db as never, user({ role: 'manager', activeRole: 'manager' }));
    expect(calls.agency[0].where).toEqual({ approvalStatus: 'pending_approval' });
  });

  it('who decides a discount is the same answer as the discount page\'s own rule', () => {
    const roles = ['manager', 'super_admin', 'admin', 'closer', 'sales', 'hr', 'marketing', 'staff', 'read_only', 'agency_user', undefined];
    const depts = [undefined, 'HR', 'MARKETING', 'AGENCY_SUPPORT', 'SALES'];
    for (const role of roles) for (const deptCode of depts) {
      expect(decidesDiscount({ role, deptCode })).toBe(canDecideDiscount({ role, deptCode }));
    }
    expect(decidesDiscount(null)).toBe(false);
  });
});

describe('the service', () => {
  const note = (id: string, over: Row = {}) => ({ id, type: 'record_chat', title: 'Thom tagged you: Visit', body: 'hi', read: false, link: '/v#chat', createdAt: new Date('2027-01-02T02:00:00Z'), ...over });

  it('lists what waits first and the notes, and counts the red', async () => {
    const { db } = fakeDb({
      inAppNotification: [note('n1'), note('n2', { read: true }), note('n3', { type: 'visit_reminder', title: 'Tomorrow' })],
      marketingContentItem: [{ id: 'c1', title: 'New year post', project: 'Olympus', ownerId: 'u-w', submittedAt: new Date('2027-01-02T03:00:00Z'), createdAt: new Date('2027-01-01T00:00:00Z') }],
      user: [{ id: 'u-w', name: 'Writer W' }],
    });
    const out = await new ToMeService(db as never).list(user({ role: 'manager', activeRole: 'manager' }));
    expect(out.waiting.map((w) => w.id)).toEqual(['content:c1']);
    expect(out.notes.map((n) => [n.id, n.pending])).toEqual([['n:n1', true], ['n:n2', false]]);
    expect(out.count).toBe(2);
    expect(out.waitingCount).toBe(1);
  });

  it('notes: the last 30 days, of the types that can be "to me"', async () => {
    const { db, calls } = fakeDb();
    await new ToMeService(db as never).list(user());
    const where = calls.inAppNotification[0].where as Row;
    expect(where.userId).toBe('u-me');
    expect((where.createdAt as { gte: Date }).gte.getTime()).toBeGreaterThan(Date.now() - 31 * 86_400_000);
    expect(where.OR).toBeDefined();
  });

  it('one source that cannot be read is left out, and the rest still show', async () => {
    const { db } = fakeDb({ marketingContentItem: [{ id: 'c1', title: 'Post', project: null, ownerId: 'u-w', submittedAt: null, createdAt: new Date('2027-01-01T00:00:00Z') }] });
    db.task.findMany = jest.fn(async () => { throw new Error('database away'); });
    const svc = new ToMeService(db as never);
    const warn = jest.spyOn((svc as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);
    const out = await svc.list(user({ role: 'manager', activeRole: 'manager' }));
    expect(out.waiting.map((w) => w.id)).toEqual(['content:c1']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('linked tasks could not be read'));
  });

  it('the bell\'s minute count reads the sources once per 20 seconds; opening the list reads them afresh', async () => {
    const { db } = fakeDb();
    const svc = new ToMeService(db as never);
    await svc.counts(user());
    await svc.counts(user());
    expect(db.unitRequest.findMany).toHaveBeenCalledTimes(1);
    await svc.list(user());
    expect(db.unitRequest.findMany).toHaveBeenCalledTimes(2);
    // the unread notes are counted every time (one indexed read)
    expect(db.inAppNotification.findMany).toHaveBeenCalledTimes(3);
  });

  it('counts: what waits plus the notes not opened', async () => {
    const { db } = fakeDb({
      inAppNotification: [note('n1'), note('n2', { type: 'marketing', title: 'Waiting for your approval: X' })],
      unitRequest: [{ id: 'ur1', project: 'P', room: 'R', customerName: null, agencyName: null, requestedById: null, createdAt: new Date() }],
    });
    expect(await new ToMeService(db as never).counts(user())).toEqual({ toMe: 2, waiting: 1 });
  });
});

describe('the bell\'s unread count carries To me\'s', () => {
  const ctl = (toMe: unknown) => new NotificationController(
    { getUnreadCount: jest.fn(async () => ({ count: 7 })) } as never, {} as never, {} as never, {} as never, toMe as never,
  );

  it('with both counts', async () => {
    const out = await ctl({ counts: jest.fn(async () => ({ toMe: 3, waiting: 2 })) }).getUnreadCount(user());
    expect(out).toEqual({ count: 7, toMe: 3, waiting: 2 });
  });

  it('NEGATIVE: if To me cannot be read, the bell\'s own count still comes back', async () => {
    const out = await ctl({ counts: jest.fn(async () => { throw new Error('away'); }) }).getUnreadCount(user());
    expect(out).toEqual({ count: 7, toMe: null, waiting: null });
    expect(await ctl(undefined).getUnreadCount(user())).toEqual({ count: 7, toMe: null, waiting: null });
  });
});
