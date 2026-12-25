import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AdvertisingService } from '../../src/advertising/advertising.service';
import { MaterialRequestService } from '../../src/material-request/material-request.service';
import { AgencyRequestTaskLinkService } from '../../src/agency-request-task/agency-request-task.service';
import { LinkedTaskService } from '../../src/task-link/linked-task.service';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import {
  AD_TASK_SOURCE, AGENCY_REQUEST_TASK_TAG, MATERIAL_TASK_SOURCE, endReason, orderHolders, stepOf, taskEndFor, taskTitleFor,
} from '../../src/agency-request-task/agency-request-task.rules';
import { allowedStatuses, fieldRefusal, managedIn, statusChangeRefusal } from '../../src/task/task-edit.rules';
import { DECIDE_WITH_REPORT } from '../../src/task/task-completion.rules';

/** A completion report: a request's Done carries one (owner, 2026-12-25; src/task/task-completion.rules.ts). */
const DONE_REPORT = { whatHappened: 'Read the request and its papers', result: 'Decided as the request asked' };

/**
 * Agency Requests open a linked Management task that follows the request stage by stage
 * (owner, 2026-11-30).
 *
 * What the owner asked, for the Agency Requests page (/advertising): "connect this page to
 * management task: every time someone requests approval it needs to be copied to management task,
 * and if we update there it will also update or show here; if our staff tag management it should
 * show also in management task." Decisions already taken for Approvals (#469) apply: one task per
 * new request, no backfill, the task is held by whoever acts now, deciding from the task goes
 * through the module's OWN methods, nobody else decides, no duplicate notifications.
 *
 * What was wrong: an advertising or material request lived only on Agency Requests. Nothing of it
 * reached the Management board or anybody's My tasks.
 *
 * What this proves:
 *   - a SUBMITTED request (not a draft) opens one task, held by the people the module tells at
 *     that stage (managers; Agency Support once a material request is approved), assigned by the
 *     requester, on the Management board - and tells nobody anything extra;
 *   - Done on the task does the current stage's action through the module's own method, only for
 *     the people the module allows: the task follows the request to the next stage's people, and
 *     closes only at the end (delivered / completed); Cancelled rejects with the reason;
 *   - a material request's stock goes down once, in deliver() on the request - never from the task;
 *   - the requester, or anybody else the module does not allow, cannot move it from the task, by
 *     any door, and nothing is written when they try;
 *   - moving the request on its own page moves the task; a rejected material request sent again
 *     gets its own task back; an old request gets none unless somebody presses "Create task";
 *   - there is no tag / CC field on either kind, so nobody extra is added.
 */

type Row = Record<string, any>;

function matches(row: Row, where?: Row): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (v as Row[]).every((w) => matches(row, w));
    if (k === 'sourceType_sourceId') return row.sourceType === v.sourceType && row.sourceId === v.sourceId;
    if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)) {
      if ('in' in v) return (v.in as unknown[]).includes(row[k]);
      if ('has' in v) return (row[k] ?? []).includes(v.has);
      if ('notIn' in v) return !(v.notIn as unknown[]).includes(row[k]);
      if ('not' in v) return (row[k] ?? null) !== v.not;
      if ('startsWith' in v) return String(row[k] ?? '').startsWith(v.startsWith);
      return true;
    }
    return row[k] === v;
  });
}

function table(prefix: string, rows: Row[], defaults: Row = {}, unique: string[][] = [], include?: (r: Row, inc: Row) => Row) {
  let n = 0;
  const out = (r: Row, inc?: Row) => (inc && include ? include({ ...r }, inc) : { ...r });
  return {
    rows,
    findUnique: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a.where)); return r ? out(r, a.include) : null; }),
    findFirst: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a?.where)); return r ? out(r, a?.include) : null; }),
    findMany: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).map((r) => out(r, a?.include))),
    count: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).length),
    create: jest.fn(async (a: Row) => {
      for (const cols of unique) {
        if (cols.every((c) => a.data[c] != null) && rows.some((x) => cols.every((c) => x[c] === a.data[c]))) {
          throw Object.assign(new Error(`Unique constraint failed on ${cols.join(',')}`), { code: 'P2002' });
        }
      }
      const r = { id: `${prefix}${++n}`, createdAt: new Date(), updatedAt: new Date(), ...defaults, ...a.data };
      rows.push(r);
      return { ...r };
    }),
    update: jest.fn(async (a: Row) => {
      const r = rows.find((x) => matches(x, a.where));
      if (!r) throw new Error('Record to update not found');
      Object.assign(r, a.data);
      return { ...r };
    }),
    updateMany: jest.fn(async (a: Row) => {
      let count = 0;
      for (const r of rows) if (matches(r, a.where)) { Object.assign(r, a.data); count++; }
      return { count };
    }),
    groupBy: jest.fn(async () => []),
  };
}

const USERS: Row[] = [
  { id: 'u-anna', name: 'Anna', role: 'sales', isActive: true },    // the requester
  { id: 'u-max', name: 'Max', role: 'manager', isActive: true },    // a manager
  { id: 'u-mia', name: 'Mia', role: 'manager', isActive: true },    // another manager
  { id: 'u-adam', name: 'Adam', role: 'admin', isActive: true },    // an admin account - after the managers
  { id: 'u-ivy', name: 'Ivy', role: 'admin', isActive: true },      // an admin with no staff record
  { id: 'u-sup', name: 'Sup', role: 'sales', isActive: true },      // the Agency Support position
  { id: 'u-cat', name: 'Cat', role: 'sales', isActive: true },      // nobody on these requests
];
const EMPS: Row[] = [
  { id: 'e-anna', name: 'Anna', userId: 'u-anna', isActive: true, position: 'sales' },
  { id: 'e-max', name: 'Max', userId: 'u-max', isActive: true, position: 'sales' },
  { id: 'e-mia', name: 'Mia', userId: 'u-mia', isActive: true, position: 'sales' },
  { id: 'e-adam', name: 'Adam', userId: 'u-adam', isActive: true, position: 'sales' },
  { id: 'e-sup', name: 'Sup', userId: 'u-sup', isActive: true, position: 'agency_support' },
  { id: 'e-cat', name: 'Cat', userId: 'u-cat', isActive: true, position: 'sales' },
];

const user = (id: string, role: string) => ({
  id, name: USERS.find((u) => u.id === id)!.name, role, activeRole: role, additionalRoles: [],
  employeeId: EMPS.find((e) => e.userId === id)?.id,
}) as never;
const ANNA = user('u-anna', 'sales');
const MAX = user('u-max', 'manager');
const MIA = user('u-mia', 'manager');
const SUP = user('u-sup', 'sales');
const CAT = user('u-cat', 'sales');

const NEEDED = new Date('2026-12-10T00:00:00Z');

function world(seed: { materials?: Row[]; ads?: Row[]; tasks?: Row[]; employees?: Row[] } = {}) {
  const prisma: Row = {
    user: table('u', USERS.map((u) => ({ ...u }))),
    employee: table('e', (seed.employees ?? EMPS).map((e) => ({ ...e }))),
    // Team.leaderId, read by the shared sight that scopes GET /tasks (2026-12-10); nobody leads one here
    team: table('team', []),
    agency: table('ag', [{ id: 'ag1', name: 'World Class', code: 'C001645', phone: null }]),
    materialRequest: table('mr', (seed.materials ?? []).map((r) => ({ ...r })), {
      stage: 'draft', approvals: [], rejectReason: null, purpose: null, neededBy: null, deliverTo: null, note: null,
      deliveredAt: null, deliveredById: null, locationId: null, receivedBy: null,
    }),
    advertisingRequest: table('ad', (seed.ads ?? []).map((r) => ({ ...r })), { stage: 'draft', approvals: [], rejectReason: null, campaignName: null }),
    advertisingEntry: table('ae', []),
    posmItem: table('i', [{ id: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', isActive: true, stockQty: 300 }]),
    stockLocation: table('loc', [{ id: 'loc-main', name: 'Main Warehouse', isActive: true, isDefault: true }]),
    stockBalance: table('b', [{ id: 'b1', itemId: 'i1', locationId: 'loc-main', qty: 300 }]),
    stockDistribution: table('d', []),
    attachment: { ...table('f', []), count: jest.fn(async () => 1) },
    task: table('t', seed.tasks ?? [], {
      status: 'pending', assigneeIds: [], startedAt: null, report: null, checklist: [], doneAt: null, dueDate: null,
      agencyId: null, workflowInstanceId: null, workflowStep: null, rejectReason: null, helpRequestId: null,
      sourceType: null, sourceId: null, createdById: null, tag: null, reason: null,
    }, [['sourceType', 'sourceId']], (r, inc) => ({
      ...r,
      ...(inc.assignedTo ? { assignedTo: EMPS.find((e) => e.id === r.assignedToId) ?? null } : {}),
      ...(inc.agency ? { agency: null } : {}),
    })),
    taskComment: table('c', []),
    leaveRequest: table('l', []),
    department: { findFirst: jest.fn(async () => null) },
    $executeRawUnsafe: jest.fn(async () => 1),
  };
  prisma.$transaction = jest.fn(async (fn: (tx: Row) => Promise<unknown>) => fn(prisma));

  const notif = { createInApp: jest.fn(async () => null), createInAppFor: jest.fn(async () => null) };
  const messaging = { notifyEmployee: jest.fn(async () => null), notifyEmployeeFor: jest.fn(async () => null) };
  const audit = { log: jest.fn(async () => null) };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true) };
  // The ledger: what matters here is how many times a delivery took stock out, and from where.
  const posted: Row[] = [];
  const inventory = {
    actorOf: jest.fn(async (u: Row) => ({ userId: u.id, role: u.role, position: EMPS.find((e) => e.id === u.employeeId)?.position })),
    postTogether: jest.fn(async (_actor: unknown, fn: (tx: Row, post: (l: Row) => Promise<Row>) => Promise<unknown>) =>
      fn(prisma, async (line: Row) => { posted.push(line); return { id: `txn${posted.length}` }; })),
  };

  const linked = new LinkedTaskService(prisma as never);
  const link = new AgencyRequestTaskLinkService(prisma as never, linked);
  const materials = new MaterialRequestService(prisma as never, notif as never, inventory as never, audit as never, link, linked);
  const ads = new AdvertisingService(prisma as never, notif as never, audit as never, link, linked);
  // what Nest does at start-up: each kind registers its rule with the task side
  materials.onModuleInit();
  ads.onModuleInit();
  const mgmt = new ManagementService(prisma as never, notif as never, {} as never, undefined, linked);
  const tasks = new TaskService(prisma as never, { get: () => undefined } as never, { advanceOnTaskDone: jest.fn() } as never,
    audit as never, messaging as never, notif as never, gate as never, undefined, linked);
  return { prisma, notif, messaging, audit, inventory, posted, linked, link, materials, ads, mgmt, tasks };
}
type World = ReturnType<typeof world>;

const actorOf = (w: World, u: unknown) => w.materials.actorOf(u as never);

/** A material request as the form makes it, then (optionally) submitted. */
async function askMaterial(w: World, submit = true): Promise<Row> {
  const made = await w.materials.create(await actorOf(w, ANNA), { agencyId: 'ag1', purpose: 'Open house', neededBy: '2026-12-10', items: [{ itemId: 'i1', qty: 100 }] });
  if (submit) await w.materials.submit(await actorOf(w, ANNA), made.id);
  return w.prisma.materialRequest.rows.find((r: Row) => r.id === made.id);
}

async function askAd(w: World, submit = true): Promise<Row> {
  const made = await w.ads.create(ANNA, { agencyId: 'ag1', campaignName: 'Year-end push', campaignType: 'Facebook Ads', budgetRequested: 45000 }) as Row;
  if (submit) await w.ads.submit(ANNA, made.id);
  return w.prisma.advertisingRequest.rows.find((r: Row) => r.id === made.id);
}

const sent = (w: World) => (w.notif.createInAppFor.mock.calls as unknown[][]).map((c) => `${c[0]}:${c[1]}`);
const comments = (w: World) => w.prisma.taskComment.rows.map((c: Row) => c.body);

describe('the rules', () => {
  it('who acts at each stage, and what Done / Cancelled on the task does there', () => {
    expect(stepOf(MATERIAL_TASK_SOURCE, 'draft')).toBeNull();
    expect(stepOf(MATERIAL_TASK_SOURCE, 'pending')).toMatchObject({ holders: 'managers', action: 'Approve', done: 'approve', cancel: 'reject' });
    expect(stepOf(MATERIAL_TASK_SOURCE, 'approved')).toMatchObject({ holders: 'fulfilment', action: 'Deliver', done: null, cancel: null });
    for (const s of ['delivered', 'rejected', 'cancelled']) expect(stepOf(MATERIAL_TASK_SOURCE, s)).toBeNull();

    expect(stepOf(AD_TASK_SOURCE, 'draft')).toBeNull();
    for (const s of ['marketing', 'agency_support', 'cmo', 'ceo']) {
      expect(stepOf(AD_TASK_SOURCE, s)).toMatchObject({ holders: 'managers', done: 'approve', cancel: 'reject' });
    }
    expect(stepOf(AD_TASK_SOURCE, 'approved')).toMatchObject({ action: 'Mark Running', done: 'running', cancel: null });
    expect(stepOf(AD_TASK_SOURCE, 'running')).toMatchObject({ action: 'Mark Completed', done: 'completed', cancel: null });
    for (const s of ['completed', 'rejected']) expect(stepOf(AD_TASK_SOURCE, s)).toBeNull();
  });

  it('only the last stage completes the task; a rejection or cancellation cancels it', () => {
    expect(taskEndFor(MATERIAL_TASK_SOURCE, 'delivered')).toBe('done');
    expect(taskEndFor(MATERIAL_TASK_SOURCE, 'rejected')).toBe('cancelled');
    expect(taskEndFor(MATERIAL_TASK_SOURCE, 'cancelled')).toBe('cancelled');
    expect(taskEndFor(MATERIAL_TASK_SOURCE, 'approved')).toBeNull();
    expect(taskEndFor(AD_TASK_SOURCE, 'completed')).toBe('done');
    expect(taskEndFor(AD_TASK_SOURCE, 'rejected')).toBe('cancelled');
    for (const s of ['marketing', 'ceo', 'approved', 'running']) expect(taskEndFor(AD_TASK_SOURCE, s)).toBeNull();
    expect(endReason(MATERIAL_TASK_SOURCE, 'rejected', 'Out of stock')).toBe('Material request rejected: Out of stock');
  });

  it('the title says what the stage waits for; the lead is a manager before an admin, then by name', () => {
    expect(taskTitleFor(MATERIAL_TASK_SOURCE, { requestNo: 'MR-1', stage: 'approved' }, 'World Class')).toBe('Material request MR-1 - World Class: Deliver');
    expect(taskTitleFor(AD_TASK_SOURCE, { requestNo: 'AD-1', stage: 'cmo' }, null)).toBe('Advertising request AD-1: CMO approval');
    expect(orderHolders([{ id: 'a', name: 'Adam', role: 'admin' }, { id: 'm2', name: 'Mia', role: 'manager' }, { id: 'm1', name: 'Max', role: 'manager' }]))
      .toEqual(['m1', 'm2', 'a']);
  });
});

describe('a submitted material request opens one task', () => {
  it('a draft opens nothing; submitting opens it, held by the managers, assigned by the requester, due when needed', async () => {
    const w = world();
    const draft = await askMaterial(w, false);
    expect(w.prisma.task.rows).toHaveLength(0);
    await w.materials.submit(await actorOf(w, ANNA), draft.id);
    expect(w.prisma.task.rows).toHaveLength(1);
    expect(w.prisma.task.rows[0]).toMatchObject({
      title: `Material request ${draft.requestNo} - World Class: Approve`, status: 'pending', tag: AGENCY_REQUEST_TASK_TAG,
      sourceType: MATERIAL_TASK_SOURCE, sourceId: draft.id, createdById: 'u-anna',
      // the managers the module tells: plain managers first, then the admin; Ivy has no staff record
      assignedToId: 'e-max', assigneeIds: ['e-max', 'e-mia', 'e-adam'],
    });
    expect(w.prisma.task.rows[0].dueDate).toEqual(NEEDED);
    expect(w.prisma.task.rows[0].description).toContain('Brochure A');
    expect(w.prisma.task.rows[0].description).toContain(`/material-requests/${draft.id}`);
    // the requester asked; she does not hold it
    expect(w.prisma.task.rows[0].assigneeIds).not.toContain('e-anna');
  });

  it('tells nobody anything twice: only the request\'s own "needs approval" message', async () => {
    const w = world();
    await askMaterial(w);
    expect(sent(w).sort()).toEqual(['material_request_updates:u-adam', 'material_request_updates:u-ivy', 'material_request_updates:u-max', 'material_request_updates:u-mia']);
    expect(w.messaging.notifyEmployeeFor).not.toHaveBeenCalled();
    expect(w.prisma.taskComment.rows).toHaveLength(0);
  });

  it('is on the Management board and the managers\' My tasks - not the requester\'s', async () => {
    const w = world();
    await askMaterial(w);
    const [t] = w.prisma.task.rows;
    expect((await w.mgmt.list(MAX)).map((x: Row) => x.id)).toEqual([t.id]);
    expect((await w.mgmt.myTasks(MIA)).map((x: Row) => x.id)).toEqual([t.id]);
    expect(await w.mgmt.myTasks(ANNA)).toEqual([]);
  });

  it('nobody who acts has a staff record: no task, and the request is still submitted', async () => {
    const w = world({ employees: EMPS.filter((e) => !['e-max', 'e-mia', 'e-adam'].includes(e.id)) });
    const r = await askMaterial(w);
    expect(r.stage).toBe('pending');
    expect(w.prisma.task.rows).toHaveLength(0);
  });
});

describe('Marketing Materials: the task follows the request', () => {
  it('a manager\'s Done approves it through approve(); the task passes to Agency Support to deliver - still open', async () => {
    const w = world();
    const r = await askMaterial(w);
    const t = w.prisma.task.rows[0];
    const approve = jest.spyOn(w.materials, 'approve');
    w.notif.createInAppFor.mockClear();
    const out = await w.tasks.update(MAX, t.id, { status: 'done', completion: DONE_REPORT } as never) as Row;

    expect(approve).toHaveBeenCalledTimes(1);
    expect(r.stage).toBe('approved');
    // the approval's own side effects: the promise lock, the trail, the requester and support told
    expect(w.prisma.$executeRawUnsafe).toHaveBeenCalledTimes(1);
    expect(r.approvals.map((a: Row) => a.action)).toEqual(['submit', 'approve']);
    expect(sent(w).sort()).toEqual(['material_request_updates:u-anna', 'material_request_updates:u-sup']);
    // the same task, handed on - not done
    expect(w.prisma.task.rows).toHaveLength(1);
    expect(out).toMatchObject({ id: t.id, status: 'pending' });
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'pending', assignedToId: 'e-sup', assigneeIds: ['e-sup'], title: `Material request ${r.requestNo} - World Class: Deliver` });
    expect(comments(w)).toEqual(['Max moved the request from Waiting Approval to Approved. Next: Deliver, by Agency Support.']);
    // no stock moved by an approval
    expect(w.inventory.postTogether).not.toHaveBeenCalled();
  });

  it('once approved, Done on the task is refused - even for Agency Support - and no stock moves', async () => {
    const w = world();
    const r = await askMaterial(w);
    const t = w.prisma.task.rows[0];
    await w.mgmt.decideRecord(MAX, t.id, 'approve', undefined, DONE_REPORT);
    w.prisma.task.update.mockClear();
    await expect(w.tasks.update(SUP, t.id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toThrow('Deliver or cancel this on the material request itself');
    await expect(w.mgmt.decideRecord(MAX, t.id, 'reject', 'No')).rejects.toBeInstanceOf(BadRequestException);
    expect(r.stage).toBe('approved');
    expect(w.prisma.task.update).not.toHaveBeenCalled();
    expect(w.inventory.postTogether).not.toHaveBeenCalled();
  });

  it('delivered on the request: stock goes down ONCE, the task completes; closing the task again moves nothing', async () => {
    const w = world();
    const r = await askMaterial(w);
    const t = w.prisma.task.rows[0];
    await w.mgmt.decideRecord(MAX, t.id, 'approve', undefined, DONE_REPORT);
    await w.materials.deliver(await actorOf(w, SUP), r.id, { locationId: 'loc-main', receivedBy: 'Khun Somchai' });

    expect(r.stage).toBe('delivered');
    expect(w.inventory.postTogether).toHaveBeenCalledTimes(1);
    expect(w.posted).toEqual([expect.objectContaining({ itemId: 'i1', locationId: 'loc-main', type: 'distribution', qty: 100 })]);
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'done', doneAt: expect.any(Date) });
    expect(comments(w)).toContain('Sup delivered the materials. This task is completed.');

    // the task closed the same way again: brought into line, nothing delivered twice
    await w.tasks.update(SUP, t.id, { status: 'done', completion: DONE_REPORT } as never).catch(() => null);
    expect(w.inventory.postTogether).toHaveBeenCalledTimes(1);
    await expect(w.mgmt.decideRecord(MAX, t.id, 'reject', 'Undo')).rejects.toThrow('already Delivered');
    expect(r.stage).toBe('delivered');
  });

  it('Cancelled by a manager rejects it with the reason; sent again, it gets its own task back', async () => {
    const w = world();
    const r = await askMaterial(w);
    const t = w.prisma.task.rows[0];
    await w.tasks.update(MIA, t.id, { status: 'cancelled', reason: 'Out of brochures this month' } as never);
    expect(r).toMatchObject({ stage: 'rejected', rejectReason: 'Out of brochures this month' });
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'cancelled', reason: 'Material request rejected: Out of brochures this month' });

    await w.materials.submit(await actorOf(w, ANNA), r.id);
    expect(w.prisma.task.rows).toHaveLength(1);
    expect(w.prisma.task.rows[0]).toMatchObject({ id: t.id, status: 'pending', assignedToId: 'e-max', reason: null });
    expect(comments(w).pop()).toBe('Anna submitted the request again.');
  });

  it('moving it on its own page moves the task: reject cancels it, cancel cancels it', async () => {
    const w = world();
    const a = await askMaterial(w);
    const b = await askMaterial(w);
    await w.materials.reject(await actorOf(w, MAX), a.id, 'Not for this agency');
    await w.materials.cancel(await actorOf(w, ANNA), b.id, 'Event postponed');
    const byReq = (id: string) => w.prisma.task.rows.find((t: Row) => t.sourceId === id);
    expect(byReq(a.id)).toMatchObject({ status: 'cancelled', reason: 'Material request rejected: Not for this agency' });
    expect(byReq(b.id)).toMatchObject({ status: 'cancelled', reason: 'Material request cancelled: Event postponed' });
  });

  it('the REQUESTER marking her task done does not approve her own request - every door refuses, nothing written', async () => {
    const w = world();
    const r = await askMaterial(w);
    const t = w.prisma.task.rows[0];
    const approve = jest.spyOn(w.materials, 'approve');
    w.prisma.task.update.mockClear();
    w.prisma.materialRequest.updateMany.mockClear();
    w.notif.createInAppFor.mockClear();
    await expect(w.tasks.update(ANNA, t.id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toThrow('Only a manager can approve a request');
    await expect(w.mgmt.decideRecord(ANNA, t.id, 'approve', undefined, DONE_REPORT)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.mgmt.approve(ANNA, t.id)).rejects.toThrow(DECIDE_WITH_REPORT);
    await expect(w.mgmt.reject(ANNA, t.id, 'withdraw')).rejects.toBeInstanceOf(ForbiddenException);
    expect(approve).not.toHaveBeenCalled();
    expect(r.stage).toBe('pending');
    expect(w.prisma.materialRequest.updateMany).not.toHaveBeenCalled();
    expect(w.prisma.task.update).not.toHaveBeenCalled();
    expect(w.prisma.task.rows[0].status).toBe('pending');
    expect(sent(w)).toEqual([]);
  });

  it('starting the task or marking it waiting leaves the request where it is', async () => {
    const w = world();
    const r = await askMaterial(w);
    const t = w.prisma.task.rows[0];
    await w.mgmt.start(MAX, t.id);
    await w.mgmt.setWaiting(MAX, t.id, 'Checking stock');
    expect(w.prisma.task.rows[0].status).toBe('waiting');
    expect(r.stage).toBe('pending');
  });

  it('what the task page is told: who may act, the stage in its own words, what approving does', async () => {
    const w = world();
    const r = await askMaterial(w);
    const t = w.prisma.task.rows[0];
    const max = (await w.mgmt.get(MAX, t.id) as Row).source;
    const anna = (await w.mgmt.get(ANNA, t.id) as Row).source;
    expect(max).toMatchObject({
      type: MATERIAL_TASK_SOURCE, status: 'pending', stageLabel: 'Waiting Approval', canDecide: true, decider: 'a manager',
      path: `/material-requests/${r.id}`, filesEntity: 'material_request', afterApprove: expect.stringContaining('Agency Support'),
    });
    expect(anna).toMatchObject({ canDecide: false, hint: 'Waiting for a manager to approve or reject it.', filesEntity: 'material_request' });
    await w.mgmt.decideRecord(MAX, t.id, 'approve', undefined, DONE_REPORT);
    const sup = (await w.mgmt.get(SUP, t.id) as Row).source;
    expect(sup).toMatchObject({ status: 'pending', stageLabel: 'Approved', canDecide: false, decider: 'Agency Support', hint: expect.stringContaining('Deliver or cancel this on the material request itself') });
  });
});

describe('Advertising Support: the task walks the approval chain', () => {
  it('a draft opens nothing; submitting opens it for the managers at Marketing Manager review', async () => {
    const w = world();
    const draft = await askAd(w, false);
    expect(w.prisma.task.rows).toHaveLength(0);
    await w.ads.submit(ANNA, draft.id);
    expect(w.prisma.task.rows[0]).toMatchObject({
      title: `Advertising request ${draft.requestNo} - World Class: Marketing Manager review`, tag: AGENCY_REQUEST_TASK_TAG,
      sourceType: AD_TASK_SOURCE, sourceId: draft.id, assignedToId: 'e-max', assigneeIds: ['e-max', 'e-mia', 'e-adam'], createdById: 'u-anna',
    });
    expect(w.prisma.task.rows[0].description).toContain('Year-end push - Facebook Ads - budget 45,000 THB');
    // the managers' own "submitted" message only
    expect(sent(w).every((s) => s.startsWith('advertising_updates:'))).toBe(true);
    expect(w.prisma.taskComment.rows).toHaveLength(0);
  });

  it('Done four times walks the four reviews through approve(), one task all the way; then Running, then Completed closes it', async () => {
    const w = world();
    const r = await askAd(w);
    const t = w.prisma.task.rows[0];
    const approve = jest.spyOn(w.ads, 'approve');
    const setStatus = jest.spyOn(w.ads, 'setStatus');
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      await w.tasks.update(i % 2 ? MIA : MAX, t.id, { status: 'done', completion: DONE_REPORT } as never);
      seen.push(`${r.stage}|${w.prisma.task.rows[0].status}|${w.prisma.task.rows[0].title.split(': ')[1]}`);
    }
    expect(approve).toHaveBeenCalledTimes(4);
    expect(seen).toEqual([
      'agency_support|pending|Agency Support review',
      'cmo|pending|CMO approval',
      'ceo|pending|CEO final approval',
      'approved|pending|Mark Running',
    ]);
    await w.mgmt.decideRecord(MAX, t.id, 'approve', undefined, DONE_REPORT);
    expect(r.stage).toBe('running');
    expect(w.prisma.task.rows[0].status).toBe('pending');
    await w.mgmt.decideRecord(MIA, t.id, 'approve', undefined, DONE_REPORT);
    expect(setStatus.mock.calls.map((c) => c[2])).toEqual(['running', 'completed']);
    expect(r.stage).toBe('completed');
    expect(w.prisma.task.rows).toHaveLength(1);
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'done', doneAt: expect.any(Date) });
    expect(comments(w).pop()).toBe('Mia marked the campaign completed. This task is completed.');
    // the module's own trail has every step
    expect(r.approvals.map((a: Row) => `${a.stage}:${a.action}`)).toEqual([
      'draft:submitted', 'marketing:approved', 'agency_support:approved', 'cmo:approved', 'ceo:approved', 'approved:running', 'running:completed',
    ]);
  });

  it('Cancelled during review rejects it with the reason; after approval it is refused', async () => {
    const w = world();
    const a = await askAd(w);
    const b = await askAd(w);
    const ta = w.prisma.task.rows.find((t: Row) => t.sourceId === a.id);
    const tb = w.prisma.task.rows.find((t: Row) => t.sourceId === b.id);
    await w.mgmt.reject(MAX, ta.id, 'Budget too high');
    expect(a).toMatchObject({ stage: 'rejected', rejectReason: 'Budget too high' });
    expect(ta).toMatchObject({ status: 'cancelled', reason: 'Advertising request rejected: Budget too high' });

    for (let i = 0; i < 4; i++) await w.mgmt.decideRecord(MAX, tb.id, 'approve', undefined, DONE_REPORT);
    expect(b.stage).toBe('approved');
    await expect(w.tasks.update(MAX, tb.id, { status: 'cancelled', reason: 'Stop' } as never)).rejects.toThrow('not rejected from its task');
    expect(b.stage).toBe('approved');
  });

  it('the REQUESTER (not Management) cannot move it from the task - nothing written', async () => {
    const w = world();
    const r = await askAd(w);
    const t = w.prisma.task.rows[0];
    w.prisma.advertisingRequest.update.mockClear();
    w.prisma.task.update.mockClear();
    await expect(w.tasks.update(ANNA, t.id, { status: 'done', completion: DONE_REPORT } as never)).rejects.toThrow('Only Management can approve');
    await expect(w.mgmt.decideRecord(ANNA, t.id, 'reject', 'no')).rejects.toBeInstanceOf(ForbiddenException);
    expect(r.stage).toBe('marketing');
    expect(w.prisma.advertisingRequest.update).not.toHaveBeenCalled();
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });

  it('moving it on its own page moves the task: approve hands on, reject cancels', async () => {
    const w = world();
    const r = await askAd(w);
    await w.ads.approve(MAX, r.id, 'Looks good');
    expect(w.prisma.task.rows[0].title).toContain('Agency Support review');
    expect(comments(w)).toEqual(['Max moved the request from Marketing Manager review to Agency Support review (Looks good). Next: Agency Support review, by a manager.']);
    await w.ads.reject(MIA, r.id, 'No budget left');
    expect(w.prisma.task.rows[0]).toMatchObject({ status: 'cancelled', reason: 'Advertising request rejected: No budget left' });
  });
});

describe('requests made before this', () => {
  it('get no task when they move on, and nothing is backfilled at start-up', async () => {
    const w = world({
      materials: [{ id: 'old-m', requestNo: 'MR-20261101-01', agencyId: 'ag1', items: [{ itemId: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', qty: 5 }], stage: 'pending', createdById: 'u-anna' }],
      ads: [{ id: 'old-a', requestNo: 'AD-20261101-01', agencyId: 'ag1', stage: 'cmo', createdById: 'u-anna' }],
    });
    await w.materials.approve(await actorOf(w, MAX), 'old-m');
    await w.ads.approve(MAX, 'old-a');
    expect(w.prisma.task.rows).toHaveLength(0);
    expect(w.prisma.task.create).not.toHaveBeenCalled();
  });

  it('"Create task": the requester or whoever acts now, only while it waits; twice is still one task', async () => {
    const w = world({
      materials: [{ id: 'old-m', requestNo: 'MR-20261101-01', agencyId: 'ag1', items: [{ itemId: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', qty: 5 }], stage: 'approved', createdById: 'u-anna' }],
      ads: [
        { id: 'old-a', requestNo: 'AD-20261101-01', agencyId: 'ag1', stage: 'cmo', createdById: 'u-anna' },
        { id: 'done-a', requestNo: 'AD-20261101-02', agencyId: 'ag1', stage: 'completed', createdById: 'u-anna' },
      ],
    });
    // Cat is neither the requester nor somebody who acts - she cannot even see them
    await expect(w.materials.createTaskFor(await actorOf(w, CAT), 'old-m')).rejects.toBeInstanceOf(NotFoundException);
    await expect(w.ads.createTaskFor(CAT, 'old-a')).rejects.toBeInstanceOf(NotFoundException);
    await expect(w.ads.createTaskFor(ANNA, 'done-a')).rejects.toBeInstanceOf(BadRequestException);

    const m = await w.materials.createTaskFor(await actorOf(w, SUP), 'old-m');
    await w.materials.createTaskFor(await actorOf(w, ANNA), 'old-m');
    expect(w.prisma.task.rows.filter((t: Row) => t.sourceId === 'old-m')).toHaveLength(1);
    expect(w.prisma.task.rows[0]).toMatchObject({ id: m.id, assignedToId: 'e-sup', title: expect.stringContaining(': Deliver') });
    const a = await w.ads.createTaskFor(ANNA, 'old-a');
    expect(a.title).toContain('CMO approval');
    // and the request says so
    expect((await w.ads.get(ANNA, 'old-a') as Row).linkedTask).toMatchObject({ id: a.id });
    expect((await w.materials.get(await actorOf(w, ANNA), 'old-m') as Row)).toMatchObject({ linkedTask: { id: m.id }, canCreateTask: true });
  });
});

describe('everything else is untouched', () => {
  it('moving one kind leaves the other kind\'s task alone, and an ordinary task closes as it always did', async () => {
    const w = world({ tasks: [{ id: 'plain', title: 'Call the agency', status: 'pending', assignedToId: 'e-max', assigneeIds: ['e-max'], tag: 'call' }] });
    const m = await askMaterial(w);
    await askAd(w);
    const adTask = w.prisma.task.rows.find((t: Row) => t.sourceType === AD_TASK_SOURCE);
    const before = { ...adTask };
    await w.materials.approve(await actorOf(w, MAX), m.id);
    expect(adTask).toEqual(before);
    await w.tasks.update(MAX, 'plain', { status: 'done', completion: { whatHappened: 'Called the agency back', result: 'They confirmed the booking' } } as never);
    expect(w.prisma.task.rows.find((t: Row) => t.id === 'plain')).toMatchObject({ status: 'done', doneAt: expect.any(Date) });
  });
});

describe('the Tasks page (#466 rules) knows agency request tasks belong to their request', () => {
  const base = { id: 't1', status: 'pending', tag: AGENCY_REQUEST_TASK_TAG, sourceType: MATERIAL_TASK_SOURCE, sourceId: 'r1' } as never;

  it('managedIn says agency_request; only who acts is offered Done / Cancelled; a finished one is not reopened', () => {
    expect(managedIn(base)).toBe('agency_request');
    expect(managedIn({ tag: null, sourceType: AD_TASK_SOURCE } as never)).toBe('agency_request');
    expect(allowedStatuses(base)).toEqual(['in_progress']);
    expect(allowedStatuses(base, { mayDecide: true })).toEqual(['in_progress', 'done', 'cancelled']);
    expect(allowedStatuses({ ...(base as Row), status: 'done' } as never, { mayDecide: true })).toEqual([]);
    expect(statusChangeRefusal({ ...(base as Row), status: 'cancelled' } as never, 'pending')).toBe('This agency request is finished; its task follows the request.');
    expect(fieldRefusal({ role: 'manager' } as never, base, { tag: 'call' } as never)).toMatch(/cannot be changed here/);
  });

  it('GET /tasks gives each person their own answer', async () => {
    const w = world();
    await askMaterial(w);
    const list = async (u: unknown) => ((await w.tasks.list(u as never, {} as never)) as unknown as Row[]).find((t) => t.sourceType === MATERIAL_TASK_SOURCE);
    // waiting for approval: a manager on it may approve or reject from the list
    expect((await list(MAX))!.allowedStatuses).toEqual(['in_progress', 'done', 'cancelled']);
    // approved: Agency Support holds it, but delivering is done on the request - so only Start
    await w.mgmt.decideRecord(MAX, w.prisma.task.rows[0].id, 'approve', undefined, DONE_REPORT);
    expect((await list(SUP))!.allowedStatuses).toEqual(['in_progress']);
  });
});

describe('the pages', () => {
  const web = (p: string) => readFileSync(join(__dirname, '../../../web/src', p), 'utf8');

  it('Agency Requests shows each request\'s task, or "Create task", on both kinds', () => {
    const line = web('components/AgencyRequestTaskLine.tsx');
    expect(line).toContain('/management/tasks/${task.id}');
    expect(line).toContain('api.post(`${base}/task`)');
    expect(web('pages/AdvertisingRequestsPage.tsx')).toContain('<AgencyRequestTaskLine base={`/advertising-requests/${req.id}`} task={req.linkedTask} canCreate={req.canCreateTask}');
    expect(web('pages/MaterialRequestsPanel.tsx')).toContain('<AgencyRequestTaskLine base={`/material-requests/${req.id}`} task={req.linkedTask} canCreate={req.canCreateTask}');
  });

  it('the Tasks page links back to the request; the task page shows the stage and what approving does', () => {
    const tasksPage = web('pages/TasksPage.tsx');
    expect(tasksPage).toContain("statusMenu?.task.managedIn === 'agency_request'");
    expect(tasksPage).toContain("t.sourceType === 'advertising_request' ? `/advertising/${t.sourceId}` : `/material-requests/${t.sourceId}`");
    const detail = web('pages/management/TaskDetailPage.tsx');
    expect(detail).toContain('t.source.stageLabel ??');
    expect(detail).toContain('t.source.hint ??');
    expect(detail).toContain('t.source?.afterApprove');
  });
});
