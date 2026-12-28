/**
 * Sales support requests with the database, the notification outbox and the task service faked.
 * The fake outbox keeps one message per (event, person, reference) exactly like the real unique index,
 * so "a reminder is not repeated within a round" is tested against the real rule, not a mock's say-so.
 */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SalesSupportService } from './sales-support.service';
import { parseSalesSupport, reminderRef, type SalesSupportInput } from './sales-support.rules';

type Row = Record<string, any>;
const MIN = 60_000;
const t0 = new Date('2026-12-28T03:00:00.000Z');
const at = (m: number) => new Date(t0.getTime() + m * MIN);

interface World {
  employees: Row[];
  assignments: Row[];
  teams: Row[];
  agencies: Row[];
  managerUserIds: string[];
  gate?: Record<string, boolean>;
}

const emp = (id: string, over: Row = {}): Row => ({ id, name: id.toUpperCase(), userId: `u-${id}`, isActive: true, position: 'seller', reportsToId: null, teamId: null, departmentId: null, ...over });
const assign = (agencyId: string, employeeId: string, over: Row = {}): Row => ({ agencyId, employeeId, role: 'main', isActive: true, assignedAt: t0, ...over });

function build(world: Partial<World> = {}) {
  const w: World = { employees: [], assignments: [], teams: [], agencies: [{ id: 'a1', name: 'ABC Property' }], managerUserIds: [], ...world };
  const tasks: Row[] = [];
  const events: Row[] = [];
  const audit: Row[] = [];
  const sent = new Map<string, Row>(); // `${event}|${user}|${ref}`
  const updates: Row[] = [];

  const matchStatus = (v: any, s: string) => (v === undefined ? true : v && typeof v === 'object' && 'in' in v ? v.in.includes(s) : v === s);
  const taskMatches = (t: Row, where: Row) => {
    if (where.sourceType && t.sourceType !== where.sourceType) return false;
    if (where.tag && t.tag !== where.tag) return false;
    if (where.createdAt?.gte && t.createdAt < where.createdAt.gte) return false;
    if (where.sourceId?.startsWith && !String(t.sourceId).startsWith(where.sourceId.startsWith)) return false;
    if (where.status && !matchStatus(where.status, t.status)) return false;
    if (where.assignedToId && t.assignedToId !== where.assignedToId) return false;
    if (where.OR && !where.OR.some((o: Row) => taskMatches(t, o))) return false;
    return true;
  };
  let seq = 0;
  let clock = t0;
  const prisma: any = {
    task: {
      findMany: jest.fn(async ({ where }: any) => tasks.filter((t) => taskMatches(t, where)).map((t) => ({ ...t }))),
      create: jest.fn(async ({ data }: any) => {
        if (tasks.some((t) => t.sourceType === data.sourceType && t.sourceId === data.sourceId)) {
          throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
        }
        const row = { id: `t${++seq}`, status: 'pending', createdAt: clock, ...data };
        tasks.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => { const t = tasks.find((x) => x.id === where.id)!; Object.assign(t, data); return t; }),
    },
    agencyAssignment: {
      findMany: jest.fn(async ({ where }: any) => w.assignments
        .filter((a) => a.agencyId === where.agencyId && a.isActive)
        .map((a) => ({ ...a, employee: w.employees.find((e) => e.id === a.employeeId) }))
        .filter((a) => a.employee?.isActive)),
    },
    team: { findMany: jest.fn(async ({ where }: any) => w.teams.filter((t) => where.id.in.includes(t.id))) },
    employee: {
      findMany: jest.fn(async ({ where }: any) => w.employees.filter((e) => e.isActive
        && (!where.id || where.id.in.includes(e.id)) && (!where.userId || where.userId.in.includes(e.userId)))),
      findUnique: jest.fn(async ({ where }: any) => w.employees.find((e) => (where.userId ? e.userId === where.userId : e.id === where.id)) ?? null),
    },
    department: { findUnique: jest.fn(async () => null) },
    agency: { findMany: jest.fn(async ({ where }: any) => w.agencies.filter((a) => where.id.in.includes(a.id))) },
    bookingEvent: { findMany: jest.fn(async ({ where }: any) => events.filter((e) => where.id.in.includes(e.id))) },
    auditLog: { create: jest.fn(async ({ data }: any) => { audit.push(data); return data; }) },
  };
  const outbox: any = {
    managerUserIds: jest.fn(async () => w.managerUserIds),
    emit: jest.fn(async (key: string, userIds: string[], msg: Row) => {
      let n = 0;
      for (const u of userIds) { sent.set(`${key}|${u}|${msg.refId}`, { key, u, ...msg }); n++; }
      return n; // the real outbox counts the deduped ones as handled too
    }),
  };
  const realtime: any = { emitChange: jest.fn() };
  const gate: any = {
    isOn: jest.fn(async (k: string) => w.gate?.[k] ?? true),
    channelOn: jest.fn(async () => true),
  };
  const taskSvc: any = {
    startMine: jest.fn(async (_user: any, id: string) => { updates.push({ id, status: 'in_progress' }); const t = tasks.find((x) => x.id === id)!; t.status = 'in_progress'; return t; }),
  };
  const svc = new SalesSupportService(prisma, outbox, realtime, gate, taskSvc);
  return { svc, w, prisma, outbox, realtime, gate, taskSvc, tasks, events, audit, sent, updates, setClock: (d: Date) => { clock = d; } };
}

const input = (over: Partial<SalesSupportInput> = {}): SalesSupportInput => ({
  requestId: 'r1', topic: 'ready_to_buy', project: 'LOVEIT', building: 'A', floor: '12', room: 'A1203', quota: 'FQ', price: 3_500_000,
  requestedDiscount: 30_000, customerName: 'John Smith', message: 'Hurry', agencyRef: 'AG-001', askedBy: 'Khun Agent', ...over,
});
const ctx = (agency: { id: string; name: string } | null = { id: 'a1', name: 'ABC Property' }) => ({ eventId: 'ssr:r1', occurredAt: t0, agency });

/** A company: anna sells agency a1; boss is her supervisor; lead leads her team; mgr is a company manager. */
const company = (): Partial<World> => ({
  employees: [emp('anna', { reportsToId: 'boss', teamId: 'tm1' }), emp('boss', { position: 'manager' }), emp('lead', { position: 'manager' }), emp('mgr', { position: 'manager' })],
  assignments: [assign('a1', 'anna')],
  teams: [{ id: 'tm1', leaderId: 'lead', isActive: true }],
  managerUserIds: ['u-mgr', 'u-boss'],
});

describe('ingest', () => {
  it('one task per person: the seller and the seller\'s manager (supervisor + team leader), as a Team request', async () => {
    const h = build(company());
    const res = await h.svc.ingest(input(), ctx(), t0);
    expect(res).toMatchObject({ created: 3, people: 3, taken: false, fallback: null });
    expect(h.tasks.map((t) => t.assignedToId).sort()).toEqual(['anna', 'boss', 'lead']);
    for (const t of h.tasks) {
      expect(t).toMatchObject({
        sourceType: 'agency_team_request', tag: 'sales_support', type: 'auto', priority: 'urgent', agencyId: 'a1',
        title: 'Sales support — ABC Property — LOVEIT A1203', projectName: 'LOVEIT', unitNo: 'A1203', customerName: 'John Smith',
      });
      expect(t.sourceId).toBe(`r1:${t.assignedToId}`);
      expect(t.assigneeIds).toEqual([t.assignedToId]);
      expect(t.createdById).toBeUndefined(); // no human creator, no invented user
      expect(t.dueTime).toBeUndefined(); // the "task time reached" ring would ring it a second time
      expect(t.dueDate.toISOString()).toBe('2026-12-28T00:00:00.000Z');
      expect(t.description).toContain('Customer: John Smith');
      expect(t.description).toContain('Seller: ANNA · Manager: BOSS, LEAD');
    }
    // the managers of the company (mgr) were NOT asked: this seller has her own
    expect(h.tasks.find((t) => t.assignedToId === 'mgr')).toBeUndefined();
  });

  it('tells everybody at once - in-app, ringing, and on the phone - and refreshes the Agency Requests page', async () => {
    const h = build(company());
    await h.svc.ingest(input(), ctx(), t0);
    expect(h.outbox.emit).toHaveBeenCalledTimes(1);
    const [key, users, msg] = h.outbox.emit.mock.calls[0];
    expect(key).toBe('sales_support_request');
    expect(users.sort()).toEqual(['u-anna', 'u-boss', 'u-lead']);
    expect(msg).toMatchObject({ refId: 'r1', live: true, push: { ring: 'call' }, link: '/advertising?tab=team&request=r1' });
    expect(msg.title).toBe('Sales support · ABC Property');
    expect(h.realtime.emitChange).toHaveBeenCalledWith('tasks', {});
    expect(h.realtime.emitChange).toHaveBeenCalledWith('sales-support', {});
    expect(h.audit).toHaveLength(1);
  });

  it('a duplicate event never makes a second set of tasks, and nobody is told twice', async () => {
    const h = build(company());
    await h.svc.ingest(input(), ctx(), t0);
    const again = await h.svc.ingest(input(), ctx(), at(1));
    expect(again.created).toBe(0);
    expect(h.tasks).toHaveLength(3);
    expect(h.sent.size).toBe(3);
    expect(h.audit).toHaveLength(1);
  });

  it('two sends at once: the unique source settles it, the loser makes nothing and does not fail', async () => {
    const h = build(company());
    // the other send makes the task between our read and our write
    const real = h.prisma.task.findMany.getMockImplementation()!;
    h.prisma.task.findMany.mockImplementationOnce(async (a: any) => {
      const before = await real(a);
      h.tasks.push({ id: 'tx', sourceType: 'agency_team_request', sourceId: 'r1:anna', tag: 'sales_support', status: 'pending', createdAt: t0, assignedToId: 'anna', agencyId: 'a1' });
      return before;
    });
    const res = await h.svc.ingest(input(), ctx(), t0);
    expect(res.created).toBe(2);
    expect(h.tasks.filter((t) => t.sourceId === 'r1:anna')).toHaveLength(1);
  });

  it('a request that was already taken is left alone: nobody is asked or told again', async () => {
    const h = build(company());
    await h.svc.ingest(input(), ctx(), t0);
    h.tasks.find((t) => t.assignedToId === 'anna')!.status = 'in_progress';
    h.outbox.emit.mockClear();
    const res = await h.svc.ingest(input(), ctx(), at(2));
    expect(res).toMatchObject({ created: 0, taken: true });
    expect(h.outbox.emit).not.toHaveBeenCalled();
  });

  it('a re-sent event fills in the agency on tasks made while it was not matched, and asks the seller who is there now', async () => {
    const h = build({ ...company(), assignments: [] });
    await h.svc.ingest(input(), ctx(null), t0); // unmatched: managers only
    expect(h.tasks.every((t) => t.agencyId === null)).toBe(true);
    h.w.assignments.push(assign('a1', 'anna'));
    await h.svc.ingest(input(), ctx(), at(1)); // Reprocess after somebody fixed the name
    expect(h.tasks.find((t) => t.assignedToId === 'anna')).toBeDefined();
    expect(h.tasks.find((t) => t.assignedToId === 'boss')!.agencyId).toBe('a1');
  });

  describe('an agency we cannot match', () => {
    it('is never dropped: tasks and a message for the managers only, and it says why', async () => {
      const h = build(company());
      const res = await h.svc.ingest(input({ agencyRef: 'MYSTERY CO' }), ctx(null), t0);
      expect(res.fallback).toBe('unmatched');
      expect(h.tasks.map((t) => t.assignedToId).sort()).toEqual(['boss', 'mgr']);
      expect(h.tasks.every((t) => t.agencyId === null)).toBe(true);
      expect(h.tasks[0].title).toBe('Sales support — MYSTERY CO — LOVEIT A1203');
      expect(h.tasks[0].description).toContain('(not found in Agency Care');
      expect(h.outbox.managerUserIds).toHaveBeenCalled();
      expect(h.outbox.emit.mock.calls[0][1].sort()).toEqual(['u-boss', 'u-mgr']);
    });

    it('a manager with a login but no staff record is told, and simply holds no task', async () => {
      const h = build({ ...company(), managerUserIds: ['u-mgr', 'u-ghost'] });
      await h.svc.ingest(input(), ctx(null), t0);
      expect(h.tasks.map((t) => t.assignedToId)).toEqual(['mgr']);
      expect(h.outbox.emit.mock.calls[0][1].sort()).toEqual(['u-ghost', 'u-mgr']);
    });
  });

  describe('an agency with no active seller', () => {
    it('falls back to the managers', async () => {
      const h = build({ ...company(), assignments: [assign('a1', 'anna', { isActive: false })] });
      const res = await h.svc.ingest(input(), ctx(), t0);
      expect(res.fallback).toBe('no_seller');
      expect(h.tasks.map((t) => t.assignedToId).sort()).toEqual(['boss', 'mgr']);
      expect(h.tasks[0].agencyId).toBe('a1'); // it IS the agency's request, even though nobody sells it
      expect(h.tasks[0].description).toContain('no active seller');
    });

    it('a support manager on the agency is not a seller', async () => {
      const h = build({ ...company(), employees: [...(company().employees as Row[]).map((e) => (e.id === 'anna' ? { ...e, position: 'agency_support_manager' } : e))] });
      const res = await h.svc.ingest(input(), ctx(), t0);
      expect(res.fallback).toBe('no_seller');
    });
  });

  it('the manager is included even when nobody is set above the seller: the company managers stand in', async () => {
    const h = build({ ...company(), employees: [emp('anna'), emp('mgr', { position: 'manager' })] });
    const res = await h.svc.ingest(input(), ctx(), t0);
    expect(res.fallback).toBe('no_manager');
    expect(h.tasks.map((t) => t.assignedToId).sort()).toEqual(['anna', 'mgr']);
  });

  it('a person who is both the seller and the manager has ONE task', async () => {
    const h = build({ ...company(), employees: [emp('anna', { reportsToId: 'anna' }), emp('boss')], teams: [] });
    const res = await h.svc.ingest(input(), ctx(), t0);
    expect(h.tasks.filter((t) => t.assignedToId === 'anna')).toHaveLength(1);
    expect(res.fallback).toBe('no_manager'); // reporting to herself is not a manager
  });

  it('a message that cannot be queued fails the call, so the webhook answers 500 and Booking retries', async () => {
    const h = build(company());
    h.outbox.emit.mockResolvedValueOnce(1);
    await expect(h.svc.ingest(input(), ctx(), t0)).rejects.toThrow(/could not be queued/);
    // the retry makes no second set of tasks and tells the rest
    h.outbox.emit.mockClear();
    await h.svc.ingest(input(), ctx(), at(1));
    expect(h.tasks).toHaveLength(3);
  });

  it('a task that cannot be made fails the call', async () => {
    const h = build(company());
    h.prisma.task.create.mockRejectedValueOnce(new Error('db down'));
    await expect(h.svc.ingest(input(), ctx(), t0)).rejects.toThrow('db down');
  });

  it('nobody to give a task to is not an error (the event is stored and shows as unmatched)', async () => {
    const h = build({ employees: [], managerUserIds: [] });
    const res = await h.svc.ingest(input(), ctx(null), t0);
    expect(res).toMatchObject({ created: 0, people: 0 });
  });

  it('priority follows the topic', async () => {
    const h = build(company());
    await h.svc.ingest(input({ topic: 'discount' }), ctx(), t0);
    expect(h.tasks.every((t) => t.priority === 'high')).toBe(true);
  });
});

describe('reminders', () => {
  const stored = (h: ReturnType<typeof build>, v = input()) =>
    h.events.push({ id: `ssr:${v.requestId}`, payload: { requestId: v.requestId, topic: v.topic, project: v.project, room: v.room, customerName: v.customerName, message: v.message, price: v.price, requestedDiscount: v.requestedDiscount, agency: 'AG-001', byUser: { name: 'Khun Agent', isAgency: true } } });

  async function setup() {
    const h = build(company());
    await h.svc.ingest(input(), ctx(), t0);
    stored(h);
    h.outbox.emit.mockClear();
    return h;
  }
  const reminders = (h: ReturnType<typeof build>) => [...h.sent.values()].filter((m) => m.key === 'sales_support_reminder');

  it('nothing in the first five minutes', async () => {
    const h = await setup();
    expect(await h.svc.remindOpen(at(4.9))).toEqual({ requests: 0, people: 0 });
    expect(h.outbox.emit).not.toHaveBeenCalled();
  });

  it('every five minutes: ONE reminder per person - the seller and both managers', async () => {
    const h = await setup();
    await h.svc.remindOpen(at(5));
    expect(reminders(h).map((m) => m.u).sort()).toEqual(['u-anna', 'u-boss', 'u-lead']);
    const [key, , msg] = h.outbox.emit.mock.calls[0];
    expect(key).toBe('sales_support_reminder');
    expect(msg).toMatchObject({ refId: reminderRef('r1', 1), live: true, push: { ring: 'bell' } });
    expect(msg.title).toContain('(5 min)');
    expect(msg.title).toContain('ABC Property');
    expect(msg.body).toContain('LOVEIT A1203');
    await h.svc.remindOpen(at(10));
    expect(reminders(h)).toHaveLength(6);
    expect(new Set(reminders(h).map((m) => m.refId))).toEqual(new Set(['r1:r1', 'r1:r2']));
  });

  it('is not repeated within a round: the job runs every minute and the outbox swallows the repeats', async () => {
    const h = await setup();
    for (const m of [5, 6, 7, 8, 9]) await h.svc.remindOpen(at(m));
    expect(reminders(h)).toHaveLength(3); // still round 1 only
    await h.svc.remindOpen(at(5)); // a restart that replays the same minute
    expect(reminders(h)).toHaveLength(3);
  });

  it('after a long outage sends the current round, not one for each missed', async () => {
    const h = await setup();
    await h.svc.remindOpen(at(32));
    expect(new Set(reminders(h).map((m) => m.refId))).toEqual(new Set(['r1:r6']));
  });

  it('stops once ANY of the tasks is taken - for everybody', async () => {
    const h = await setup();
    await h.svc.remindOpen(at(5));
    h.tasks.find((t) => t.assignedToId === 'boss')!.status = 'in_progress';
    await h.svc.remindOpen(at(10));
    await h.svc.remindOpen(at(15));
    expect(reminders(h)).toHaveLength(3);
  });

  it('a done or cancelled task also takes it', async () => {
    for (const status of ['done', 'cancelled']) {
      const h = await setup();
      h.tasks[0].status = status;
      expect(await h.svc.remindOpen(at(5))).toEqual({ requests: 0, people: 0 });
    }
  });

  it('stops after the 24-hour cap', async () => {
    const h = await setup();
    expect(await h.svc.remindOpen(at(24 * 60))).toMatchObject({ requests: 1 });
    expect(await h.svc.remindOpen(at(24 * 60 + 5))).toEqual({ requests: 0, people: 0 });
    // a request older than a day is not even read
    const call = h.prisma.task.findMany.mock.calls.at(-1)[0];
    expect(call.where.createdAt.gte.getTime()).toBe(at(24 * 60 + 5).getTime() - 24 * 60 * MIN);
  });

  it('other requests are reminded independently', async () => {
    const h = await setup();
    h.setClock(at(3));
    await h.svc.ingest(input({ requestId: 'r2' }), { ...ctx(), eventId: 'ssr:r2' }, at(3));
    stored(h, input({ requestId: 'r2' }));
    await h.svc.remindOpen(at(5)); // r1 is in round 1, r2 is 2 minutes old
    expect(reminders(h).every((m) => m.refId === 'r1:r1')).toBe(true);
    await h.svc.remindOpen(at(8));
    expect(reminders(h).filter((m) => m.refId === 'r2:r1')).toHaveLength(3);
  });

  it('the cron reads nothing when the reminder is switched off, and runs the round when it is on', async () => {
    const h = await setup();
    const run = jest.spyOn(h.svc, 'remindOpen');
    h.w.gate = { sales_support_reminder: false };
    h.prisma.task.findMany.mockClear();
    await h.svc.reminderCron();
    expect(run).not.toHaveBeenCalled();
    expect(h.prisma.task.findMany).not.toHaveBeenCalled();
    h.w.gate = {};
    await h.svc.reminderCron();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('a request whose Booking event is missing is skipped, not guessed at', async () => {
    const h = build(company());
    await h.svc.ingest(input(), ctx(), t0);
    h.outbox.emit.mockClear();
    expect(await h.svc.remindOpen(at(5))).toEqual({ requests: 1, people: 0 });
    expect(h.outbox.emit).not.toHaveBeenCalled();
  });

  it('runs every minute, Bangkok time', () => {
    const opts = Reflect.getMetadata('SCHEDULE_CRON_OPTIONS', SalesSupportService.prototype.reminderCron);
    expect(opts).toMatchObject({ cronTime: '* * * * *', timeZone: 'Asia/Bangkok' });
  });
});

describe('pending (the banner)', () => {
  async function setup() {
    const h = build(company());
    await h.svc.ingest(input(), ctx(), t0);
    h.events.push({ id: 'ssr:r1', payload: { requestId: 'r1', topic: 'ready_to_buy', project: 'LOVEIT', building: 'A', room: 'A1203', quota: 'FQ', price: 3500000, requestedDiscount: 30000, customerName: 'John Smith', message: 'Hurry', agency: 'AG-001', byUser: { name: 'Khun Agent', isAgency: true } } });
    return h;
  }

  it('lists the inquiry for each person who holds it, with its round', async () => {
    const h = await setup();
    const res = await h.svc.pending('u-anna', at(11));
    expect(res.enabled).toBe(true);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({
      requestId: 'r1', agencyName: 'ABC Property', project: 'LOVEIT', room: 'A1203', topic: 'ready_to_buy', price: 3500000,
      requestedDiscount: 30000, customerName: 'John Smith', message: 'Hurry', round: 2, waitingMinutes: 11, link: '/advertising?tab=team&request=r1',
    });
    expect(res.items[0].taskId).toBe(h.tasks.find((t) => t.assignedToId === 'anna')!.id);
    expect((await h.svc.pending('u-boss', at(1))).items).toHaveLength(1);
  });

  it('nothing for somebody who was not asked, or who has no staff record', async () => {
    const h = await setup();
    expect((await h.svc.pending('u-mgr', at(1))).items).toEqual([]);
    expect((await h.svc.pending('u-nobody', at(1))).items).toEqual([]);
  });

  it('disappears for EVERYBODY the moment anybody takes it', async () => {
    const h = await setup();
    h.tasks.find((t) => t.assignedToId === 'boss')!.status = 'in_progress';
    expect((await h.svc.pending('u-anna', at(6))).items).toEqual([]);
    expect((await h.svc.pending('u-boss', at(6))).items).toEqual([]);
  });

  it('is empty after the 24-hour cap, and when the notification is switched off', async () => {
    const h = await setup();
    expect((await h.svc.pending('u-anna', at(24 * 60 + 1))).items).toEqual([]);
    h.w.gate = { sales_support_request: false };
    const off = await h.svc.pending('u-anna', at(1));
    expect(off).toMatchObject({ enabled: false, items: [] });
  });
});

describe('take', () => {
  const user = (id: string) => ({ id, role: 'seller' }) as any;
  async function setup() {
    const h = build(company());
    await h.svc.ingest(input(), ctx(), t0);
    return h;
  }

  it('starts the person\'s own task through the task service (permissions, history, notifications are the standard ones)', async () => {
    const h = await setup();
    const res = await h.svc.take(user('u-anna'), 'r1');
    expect(res).toMatchObject({ ok: true, alreadyTaken: false, requestId: 'r1' });
    expect(h.taskSvc.startMine).toHaveBeenCalledWith(expect.objectContaining({ id: 'u-anna' }), h.tasks.find((t) => t.assignedToId === 'anna')!.id);
    expect(h.realtime.emitChange).toHaveBeenCalledWith('sales-support', {});
  });

  it('taking it stops the reminders for everybody, the manager included', async () => {
    const h = await setup();
    h.events.push({ id: 'ssr:r1', payload: { requestId: 'r1', topic: 'other' } });
    await h.svc.take(user('u-anna'), 'r1');
    expect(await h.svc.remindOpen(at(10))).toEqual({ requests: 0, people: 0 });
  });

  it('pressed after a colleague took it: changes nothing and says who has it', async () => {
    const h = await setup();
    await h.svc.take(user('u-boss'), 'r1');
    h.taskSvc.startMine.mockClear();
    const res = await h.svc.take(user('u-anna'), 'r1');
    expect(res).toMatchObject({ ok: true, alreadyTaken: true, takenBy: 'BOSS' });
    expect(h.taskSvc.startMine).not.toHaveBeenCalled();
  });

  it('pressed twice by the same person: changes nothing', async () => {
    const h = await setup();
    await h.svc.take(user('u-anna'), 'r1');
    h.taskSvc.startMine.mockClear();
    expect(await h.svc.take(user('u-anna'), 'r1')).toMatchObject({ alreadyTaken: true, takenBy: 'you' });
    expect(h.taskSvc.startMine).not.toHaveBeenCalled();
  });

  it('refuses somebody the inquiry was not sent to, someone with no staff record, and an unknown inquiry', async () => {
    const h = await setup();
    await expect(h.svc.take(user('u-mgr'), 'r1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(h.svc.take(user('u-nobody'), 'r1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(h.svc.take(user('u-anna'), 'nope')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.svc.take(user('u-anna'), 'bad:id')).rejects.toBeInstanceOf(NotFoundException);
    expect(h.taskSvc.startMine).not.toHaveBeenCalled();
  });
});

describe('what Booking sends is what the service reads back', () => {
  it('the stored event parses into the same inquiry', () => {
    const body = { id: 'ssr:r9', type: 'agency.sales_support_requested', requestId: 'r9', topic: 'discount', project: 'P', room: '1', price: 100, requestedDiscount: 5, customerName: '', message: 'm', agency: 'AG', byUser: { name: 'x', isAgency: true } };
    const parsed = parseSalesSupport(body);
    expect(parsed).toMatchObject({ ok: true, value: { requestId: 'r9', topic: 'discount', customerName: '' } });
  });
});
