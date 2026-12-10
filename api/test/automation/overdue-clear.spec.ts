import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ROLES_KEY } from '../../src/auth/guards';
import { AutomationController } from '../../src/automation/automation.controller';
import { WorkflowService } from '../../src/automation/automation.service';
import { OverdueClearService } from '../../src/automation/overdue-clear.service';
import {
  CHUNK, CLEAR_ENTITY, UNDO_ENTITY, clearReason, defaultCutoff, leadVerdict, monthsBefore, onlineSaleIds,
  planVerdict, resolveCutoff, writtenReason,
} from '../../src/automation/overdue-clear.rules';

/**
 * "Clear old overdue" (owner, 2026-12-10: "please clear very old task that is not relevant for us,
 * not for online but for others, just old from before 2 month ago").
 *
 * The counters it answers read "1371 Overdue Plans" and "1273 Overdue Lead Follow-up". What is
 * pinned here: the cutoff is two calendar months before BANGKOK's today; online work is never
 * touched; the preview writes nothing; the clear changes exactly the rows it shows and records what
 * they were; undo puts those values back and leaves alone any row changed since; and only a
 * company-level manager may do any of it.
 */

// 10:00 on 10 Dec 2026 in Bangkok
const NOW = new Date('2026-12-10T03:00:00.000Z');
const d = (iso: string) => new Date(iso);
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

const MANAGER = { id: 'u-mgr', name: 'Manager Mai', role: 'manager', activeRole: 'manager' };
const ADMIN_VIEWING_AS_SALES = { id: 'u-adm', name: 'Admin', role: 'admin', activeRole: 'sales' };
const SALES = { id: 'u-sales', name: 'Fah', role: 'sales', activeRole: 'sales' };
const CLOSER = { id: 'u-closer', name: 'Kai', role: 'closer', activeRole: 'closer' };

// ── an in-memory database, just wide enough for the queries these services make ────────────────

type Row = Record<string, any>;

function matchOne(value: any, cond: any): boolean {
  if (cond === undefined) return true;
  if (cond === null) return value === null || value === undefined;
  if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
  if (typeof cond === 'object' && !Array.isArray(cond)) {
    const v = value instanceof Date ? value.getTime() : value;
    const c = (x: any) => (x instanceof Date ? x.getTime() : x);
    for (const [op, arg] of Object.entries(cond)) {
      if (op === 'in' && !(arg as any[]).map(c).includes(v)) return false;
      if (op === 'notIn' && (value === null || value === undefined || (arg as any[]).map(c).includes(v))) return false;
      if (op === 'lt' && !(value !== null && value !== undefined && v < c(arg))) return false;
      if (op === 'gte' && !(value !== null && value !== undefined && v >= c(arg))) return false;
      if (op === 'not' && (arg === null ? value === null || value === undefined : v === c(arg))) return false;
      if (op === 'has' && !(Array.isArray(value) && value.includes(arg))) return false;
    }
    return true;
  }
  return value === cond;
}

const matches = (row: Row, where: Row = {}) => Object.entries(where).every(([k, cond]) => matchOne(row[k], cond));

function fakeDb(seed: { employees?: Row[]; plans?: Row[]; leads?: Row[]; tasks?: Row[]; logs?: Row[]; helps?: Row[] }) {
  let tick = 0;
  const later = () => new Date(Date.now() + ++tick * 1000);
  const tables: Record<string, Row[]> = {
    employee: seed.employees ?? [],
    visitPlan: (seed.plans ?? []).map((p) => ({ updatedAt: d('2026-09-01T00:00:00Z'), checkinSkippedReason: null, customerType: null, note: null, ...p })),
    customerLead: (seed.leads ?? []).map((l) => ({ updatedAt: d('2026-09-01T00:00:00Z'), status: 'active', ownerIds: [], leadType: null, reportStatus: 'open', ...l })),
    task: seed.tasks ?? [],
    conversationLog: seed.logs ?? [],
    helpRequest: seed.helps ?? [],
    auditLog: [],
    booking: [],
  };
  const writes = { count: 0 };
  const withRelations = (name: string, r: Row) => (name === 'visitPlan'
    ? { ...r, employee: tables.employee.find((e) => e.id === r.employeeId) ?? null, agency: { name: `Agency of ${r.id}` } }
    : { ...r });
  const sort = (rows: Row[], orderBy: any) => {
    const keys = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []).flatMap((o: Row) => Object.entries(o));
    return [...rows].sort((a, b) => {
      for (const [k, dir] of keys) {
        const x = a[k] instanceof Date ? a[k].getTime() : a[k];
        const y = b[k] instanceof Date ? b[k].getTime() : b[k];
        if (x === y) continue;
        return (x < y ? -1 : 1) * (dir === 'desc' ? -1 : 1);
      }
      return 0;
    });
  };
  const model = (name: string) => ({
    findMany: jest.fn(async (a: Row = {}) => sort(tables[name].filter((r) => matches(r, a.where)), a.orderBy).map((r) => withRelations(name, r))),
    findFirst: jest.fn(async (a: Row = {}) => sort(tables[name].filter((r) => matches(r, a.where)), a.orderBy).map((r) => withRelations(name, r))[0] ?? null),
    count: jest.fn(async (a: Row = {}) => tables[name].filter((r) => matches(r, a.where)).length),
    updateMany: jest.fn(async (a: Row) => {
      writes.count += 1;
      const hit = tables[name].filter((r) => matches(r, a.where));
      for (const r of hit) Object.assign(r, { updatedAt: later() }, a.data);
      return { count: hit.length };
    }),
    create: jest.fn(async (a: Row) => {
      writes.count += 1;
      const row = { id: `${name}-${tables[name].length + 1}`, createdAt: later(), ...a.data };
      tables[name].push(row);
      return row;
    }),
  });
  const db: Row = {};
  for (const name of Object.keys(tables)) db[name] = model(name);
  db.$transaction = jest.fn(async (fn: (tx: Row) => Promise<unknown>) => fn(db));
  /** A save through the app, the way Prisma does one: the fields, and a new updatedAt. */
  const touch = (name: string, id: string, data: Row) => Object.assign(tables[name].find((r) => r.id === id)!, data, { updatedAt: later() });
  const get = (name: string, id: string) => tables[name].find((r) => r.id === id)!;
  return { db, tables, writes, touch, get };
}

const EMPLOYEES = [
  { id: 'e-field', name: 'Fah', position: 'sales' },
  { id: 'e-online', name: 'Oat', position: 'online_sale' },
  { id: 'e-closer', name: 'Kai', position: 'closer' },
];

const OLD = day('2026-08-01');
const LEADS = [
  { id: 'L-online', name: 'Online customer', leadType: 'online', ownerIds: ['e-field'], nextFollowUpAt: d('2026-08-01T03:00:00Z') },
  { id: 'L-online-owner', name: 'Walk-in of Oat', leadType: 'walk_in', ownerIds: ['e-online'], nextFollowUpAt: d('2026-08-02T03:00:00Z') },
  { id: 'L-old', name: 'Old walk-in', leadType: null, ownerIds: ['e-field'], nextFollowUpAt: d('2026-07-15T03:00:00Z') },
  { id: 'L-old-venio', name: 'Venio import', leadType: 'agency', ownerIds: [], ownerName: 'Venio Seller', nextFollowUpAt: d('2026-09-01T10:00:00Z') },
  // 09-Oct 18:00 Bangkok = 09-Oct 11:00Z, the day BEFORE the cutoff: cleared
  { id: 'L-eve', name: 'Evening before', leadType: null, ownerIds: ['e-closer'], nextFollowUpAt: d('2026-10-09T11:00:00Z') },
  // 10-Oct 01:00 Bangkok = 09-Oct 18:00Z: UTC calls it the 9th, Bangkok the 10th - the cutoff day itself, kept
  { id: 'L-cutoff-day', name: 'Cutoff day', leadType: null, ownerIds: ['e-field'], nextFollowUpAt: d('2026-10-09T18:00:00Z') },
  { id: 'L-recent', name: 'Recent', leadType: null, ownerIds: ['e-field'], nextFollowUpAt: d('2026-11-20T03:00:00Z') },
  { id: 'L-closed', name: 'Closed one', status: 'closed', leadType: null, ownerIds: ['e-field'], nextFollowUpAt: d('2026-07-01T03:00:00Z') },
  { id: 'L-online-linked', name: 'Online, on a plan', leadType: 'Online', ownerIds: ['e-field'], nextFollowUpAt: null },
];
const PLANS = [
  { id: 'P-pending', employeeId: 'e-field', planDate: OLD, status: 'pending' },
  { id: 'P-reason', employeeId: 'e-closer', planDate: day('2026-09-30'), status: 'confirmed', checkinSkippedReason: 'Agency closed for renovation' },
  { id: 'P-online-sale', employeeId: 'e-online', planDate: OLD, status: 'pending' },
  { id: 'P-online-customer', employeeId: 'e-field', planDate: OLD, status: 'rescheduled', customerType: 'Online Customer' },
  { id: 'P-online-task', employeeId: 'e-field', planDate: OLD, status: 'pending' },
  { id: 'P-online-log', employeeId: 'e-field', planDate: OLD, status: 'pending' },
  { id: 'P-online-help', employeeId: 'e-field', planDate: OLD, status: 'pending' },
  { id: 'P-plain-task', employeeId: 'e-field', planDate: OLD, status: 'waiting_confirmation' },
  // the work happened, the last step was never saved: the reports count these as done work
  { id: 'P-checked-in', employeeId: 'e-field', planDate: OLD, status: 'pending', checkin: { id: 'ci1' } },
  { id: 'P-reported', employeeId: 'e-closer', planDate: OLD, status: 'confirmed', report: { id: 'r1' } },
  { id: 'P-called', employeeId: 'e-field', planDate: OLD, status: 'pending', communicationType: 'call' },
  { id: 'P-done', employeeId: 'e-field', planDate: OLD, status: 'done' },
  { id: 'P-cancelled', employeeId: 'e-field', planDate: OLD, status: 'cancelled', checkinSkippedReason: 'Customer moved' },
  { id: 'P-cutoff-day', employeeId: 'e-field', planDate: day('2026-10-10'), status: 'pending' },
  { id: 'P-recent', employeeId: 'e-field', planDate: day('2026-12-01'), status: 'pending' },
];
const TASKS = [
  { id: 't1', visitPlanId: 'P-online-task', customerLeadId: 'L-online-linked' },
  { id: 't2', visitPlanId: 'P-plain-task', customerLeadId: 'L-old' },
  { id: 't3', visitPlanId: 'P-pending', customerLeadId: null },
];
const LOGS = [{ id: 'c1', visitPlanId: 'P-online-log', customerLeadId: 'L-online' }];
const HELPS = [{ id: 'h1', visitPlanId: 'P-online-help', customerLeadId: 'L-online' }];

function world() {
  const f = fakeDb({ employees: EMPLOYEES, plans: PLANS, leads: LEADS, tasks: TASKS, logs: LOGS, helps: HELPS });
  return { ...f, svc: new OverdueClearService(f.db as never) };
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'setInterval'] });
  jest.setSystemTime(NOW);
});
afterEach(() => jest.useRealTimers());

// ── the cutoff ───────────────────────────────────────────────────────────────────────────────────

describe('the cutoff: two calendar months before Bangkok\'s today', () => {
  it('counts calendar months, landing on the last day of a shorter month', () => {
    expect(monthsBefore('2026-12-10', 2)).toBe('2026-10-10');
    expect(monthsBefore('2026-12-31', 2)).toBe('2026-10-31');
    expect(monthsBefore('2026-04-30', 2)).toBe('2026-02-28');
    expect(monthsBefore('2028-04-30', 2)).toBe('2028-02-29');
    expect(monthsBefore('2026-05-31', 2)).toBe('2026-03-31');
    expect(monthsBefore('2026-01-15', 2)).toBe('2025-11-15');
    expect(monthsBefore('2026-02-03', 2)).toBe('2025-12-03');
  });

  it('takes today from Bangkok: at 01:00 on the 10th in Bangkok (still the 9th in UTC) the default is the 10th', () => {
    expect(defaultCutoff(new Date('2026-12-09T18:00:00.000Z'))).toBe('2026-10-10');
    expect(defaultCutoff(new Date('2026-12-09T16:59:00.000Z'))).toBe('2026-10-09');
  });

  it('gives the day as a date key for plan dates and as the Bangkok instant for follow-up timestamps', () => {
    const c = resolveCutoff(undefined, NOW);
    expect(c.ymd).toBe('2026-10-10');
    expect(c.today).toBe('2026-12-10');
    expect(c.dateKey.toISOString()).toBe('2026-10-10T00:00:00.000Z');
    expect(c.instant.toISOString()).toBe('2026-10-09T17:00:00.000Z');
    expect(resolveCutoff('', NOW).ymd).toBe('2026-10-10');
    expect(resolveCutoff('2026-11-01', NOW).ymd).toBe('2026-11-01');
  });

  it('refuses a day that is not real, and a day after today', () => {
    for (const bad of ['2026-02-30', 'garbage', '10/10/2026', 20261010, { x: 1 }]) {
      expect(() => resolveCutoff(bad, NOW)).toThrow(BadRequestException);
    }
    expect(() => resolveCutoff('2026-12-11', NOW)).toThrow(/later than today/);
    expect(resolveCutoff('2026-12-10', NOW).ymd).toBe('2026-12-10');
  });

  it('words the reason with the cutoff, the manager and the day, and keeps text already there', () => {
    const r = clearReason('2026-10-10', 'Manager Mai', '2026-12-10');
    expect(r).toBe('Closed as too old (planned before 10 Oct 2026) by Manager Mai on 10 Dec 2026');
    expect(writtenReason(null, r)).toBe(r);
    expect(writtenReason('   ', r)).toBe(r);
    expect(writtenReason('Agency closed', r)).toBe(`Agency closed - ${r}`);
  });
});

// ── not for online ───────────────────────────────────────────────────────────────────────────────

describe('online work is left alone', () => {
  const cutoff = resolveCutoff('2026-10-10', NOW);
  const onlineSaleEmployeeIds = onlineSaleIds(EMPLOYEES);
  const ctx = { cutoff, onlineSaleEmployeeIds, onlineLeadPlanIds: new Set(['P-linked']) };
  const plan = (x: Record<string, unknown>) => ({ id: 'P', planDate: OLD, status: 'pending', employeeId: 'e-field', customerType: null, ...x });

  it('knows the Online Sale position by the position check the Online Sale tab uses', () => {
    expect([...onlineSaleEmployeeIds]).toEqual(['e-online']);
  });

  it('plans: of an Online Sale employee, for an online customer, or linked to an online lead', () => {
    expect(planVerdict(plan({}), ctx)).toBe('clear');
    expect(planVerdict(plan({ employeeId: 'e-online' }), ctx)).toBe('online_sale_plan');
    expect(planVerdict(plan({ customerType: 'Online Customer' }), ctx)).toBe('online_customer_plan');
    expect(planVerdict(plan({ customerType: 'Agency with Online Customer' }), ctx)).toBe('online_customer_plan');
    expect(planVerdict(plan({ customerType: 'Walk-in Customer' }), ctx)).toBe('clear');
    expect(planVerdict(plan({ id: 'P-linked' }), ctx)).toBe('online_lead_plan');
    expect(planVerdict(plan({ checkin: { id: 'c' } }), ctx)).toBe('worked_plan');
    expect(planVerdict(plan({ report: { id: 'r' } }), ctx)).toBe('worked_plan');
    expect(planVerdict(plan({ communicationType: 'text' }), ctx)).toBe('worked_plan');
    // moved or postponed counts as no work owed, whatever it carries
    expect(planVerdict(plan({ status: 'rescheduled', checkin: { id: 'c' } }), ctx)).toBe('clear');
    expect(planVerdict(plan({ status: 'done' }), ctx)).toBe('not_overdue');
    expect(planVerdict(plan({ planDate: day('2026-10-10') }), ctx)).toBe('not_overdue');
  });

  it('leads: online by Lead Type (any case), or owned by an Online Sale employee', () => {
    const lead = (x: Record<string, unknown>) => ({ status: 'active', nextFollowUpAt: d('2026-08-01T03:00:00Z'), leadType: null, ownerIds: ['e-field'], ...x });
    expect(leadVerdict(lead({}), ctx)).toBe('clear');
    expect(leadVerdict(lead({ leadType: 'online' }), ctx)).toBe('online_lead');
    expect(leadVerdict(lead({ leadType: 'Online' }), ctx)).toBe('online_lead');
    expect(leadVerdict(lead({ ownerIds: ['e-closer', 'e-online'] }), ctx)).toBe('online_sale_lead');
    expect(leadVerdict(lead({ status: 'closed' }), ctx)).toBe('not_overdue');
    expect(leadVerdict(lead({ nextFollowUpAt: d('2026-10-09T17:00:00Z') }), ctx)).toBe('not_overdue');
  });

  it('the preview counts each exclusion, finding plan-to-lead links through tasks, conversation logs and help requests', async () => {
    const { svc } = world();
    const p = await svc.preview(MANAGER as never, '2026-10-10');
    expect(p.leftAlone).toEqual({
      onlineSalePlans: 1, onlineCustomerPlans: 1, onlineLeadPlans: 3, workedPlans: 3,
      onlineLeads: 1, onlineSaleLeads: 1,
      newerPlans: 2, newerLeads: 2,
    });
    expect(p.rules.leavesAlone.join(' ')).toMatch(/Online Sale position/);
  });
});

// ── preview ──────────────────────────────────────────────────────────────────────────────────────

describe('preview', () => {
  it('writes nothing', async () => {
    const { svc, tables, writes, db } = world();
    const before = JSON.stringify(tables);
    await svc.preview(MANAGER as never);
    await svc.preview(MANAGER as never, '2026-11-01');
    expect(writes.count).toBe(0);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(JSON.stringify(tables)).toBe(before);
  });

  it('shows the default cutoff, what would change by seller, and samples', async () => {
    const { svc } = world();
    const p = await svc.preview(MANAGER as never);
    expect(p.cutoff).toBe('2026-10-10');
    expect(p.defaultCutoff).toBe('2026-10-10');
    expect(p.plans.count).toBe(3);
    expect(p.plans.bySeller).toEqual([{ id: 'e-field', name: 'Fah', count: 2 }, { id: 'e-closer', name: 'Kai', count: 1 }]);
    expect(p.plans.sample.map((s) => s.id).sort()).toEqual(['P-pending', 'P-plain-task', 'P-reason']);
    expect(p.leads.count).toBe(3);
    expect(p.leads.bySeller.map((s) => `${s.name}:${s.count}`).sort()).toEqual(['Fah:1', 'Kai:1', 'Venio Seller:1']);
    expect(p.reason).toBe('Closed as too old (planned before 10 Oct 2026) by Manager Mai on 10 Dec 2026');
    expect(p.lastClear).toBeNull();
  });
});

// ── apply and undo ───────────────────────────────────────────────────────────────────────────────

describe('apply', () => {
  it('changes only the rows the preview showed, and records what they were', async () => {
    const { svc, tables, get } = world();
    const untouched = [
      'P-online-sale', 'P-online-customer', 'P-online-task', 'P-online-log', 'P-online-help',
      'P-checked-in', 'P-reported', 'P-called', 'P-done', 'P-cancelled', 'P-cutoff-day', 'P-recent',
    ];
    const untouchedLeads = ['L-online', 'L-online-owner', 'L-cutoff-day', 'L-recent', 'L-closed', 'L-online-linked'];
    const snap = JSON.stringify([...untouched.map((id) => get('visitPlan', id)), ...untouchedLeads.map((id) => get('customerLead', id))]);
    const leadBefore = { ...get('customerLead', 'L-old') };

    const r = await svc.apply(MANAGER as never, { cutoff: '2026-10-10' });
    expect(r).toMatchObject({ cutoff: '2026-10-10', plans: 3, leads: 3 });

    const reason = 'Closed as too old (planned before 10 Oct 2026) by Manager Mai on 10 Dec 2026';
    expect(get('visitPlan', 'P-pending')).toMatchObject({ status: 'cancelled', checkinSkippedReason: reason });
    expect(get('visitPlan', 'P-plain-task')).toMatchObject({ status: 'cancelled', checkinSkippedReason: reason });
    expect(get('visitPlan', 'P-reason')).toMatchObject({ status: 'cancelled', checkinSkippedReason: `Agency closed for renovation - ${reason}` });
    // the lead stays active, with its owner, status and report status
    expect(get('customerLead', 'L-old')).toMatchObject({
      nextFollowUpAt: null, status: 'active', reportStatus: leadBefore.reportStatus, ownerIds: leadBefore.ownerIds,
    });
    expect(get('customerLead', 'L-eve').nextFollowUpAt).toBeNull();
    expect(get('customerLead', 'L-old-venio').nextFollowUpAt).toBeNull();
    expect(JSON.stringify([...untouched.map((id) => get('visitPlan', id)), ...untouchedLeads.map((id) => get('customerLead', id))])).toBe(snap);

    const audits = tables.auditLog.filter((a) => a.entity === CLEAR_ENTITY);
    expect(audits.length).toBe(2);
    expect(new Set(audits.map((a) => a.entityId))).toEqual(new Set([r.batchId]));
    const plans = audits.flatMap((a) => a.metadata.plans ?? []);
    expect(plans).toEqual(expect.arrayContaining([
      { id: 'P-pending', status: 'pending', reason: null, written: reason },
      { id: 'P-reason', status: 'confirmed', reason: 'Agency closed for renovation', written: `Agency closed for renovation - ${reason}` },
      { id: 'P-plain-task', status: 'waiting_confirmation', reason: null, written: reason },
    ]));
    const leads = audits.flatMap((a) => a.metadata.leads ?? []);
    expect(leads).toEqual(expect.arrayContaining([
      { id: 'L-old', nextFollowUpAt: '2026-07-15T03:00:00.000Z' },
      { id: 'L-eve', nextFollowUpAt: '2026-10-09T11:00:00.000Z' },
      { id: 'L-old-venio', nextFollowUpAt: '2026-09-01T10:00:00.000Z' },
    ]));
    expect(audits[0].userId).toBe(MANAGER.id);
  });

  it('brings the two counters down by exactly what it cleared, and changes nothing else about them', async () => {
    const { db, svc } = world();
    const wf = new WorkflowService(db as never, {} as never);
    const before = await wf.dashboard(MANAGER);
    // 13 plans past their day and not settled; 7 active leads with a follow-up before today
    expect(before).toMatchObject({ overduePlans: 13, overdueFollowUp: 7 });
    await svc.apply(MANAGER as never, {});
    const after = await wf.dashboard(MANAGER);
    expect(after).toMatchObject({ overduePlans: 10, overdueFollowUp: 4 });
  });

  it('splits a large clear into several audit records under one batch id', async () => {
    const many = Array.from({ length: CHUNK * 2 + 50 }, (_, i) => ({ id: `P${String(i).padStart(4, '0')}`, employeeId: 'e-field', planDate: OLD, status: 'pending' }));
    const f = fakeDb({ employees: EMPLOYEES, plans: many });
    const svc = new OverdueClearService(f.db as never);
    const r = await svc.apply(MANAGER as never, {});
    expect(r.plans).toBe(many.length);
    const parts = f.tables.auditLog.filter((a) => a.entity === CLEAR_ENTITY);
    expect(parts.length).toBe(3);
    expect(parts.every((a) => a.entityId === r.batchId && a.metadata.plans.length <= CHUNK)).toBe(true);
    expect(f.db.$transaction).toHaveBeenCalledTimes(3);
    const u = await svc.undo(MANAGER as never, { batchId: r.batchId });
    expect(u).toMatchObject({ restoredPlans: many.length, skippedPlans: 0 });
    expect(f.tables.visitPlan.every((p) => p.status === 'pending' && p.checkinSkippedReason === null)).toBe(true);
  });

  it('leaves alone a plan checked in between the preview and the write', async () => {
    const { svc, db, get } = world();
    const run = db.$transaction;
    db.$transaction = jest.fn(async (fn: never) => { get('visitPlan', 'P-pending').checkin = { id: 'late' }; return run(fn); });
    const r = await svc.apply(MANAGER as never, {});
    expect(r.plans).toBe(2);
    expect(get('visitPlan', 'P-pending')).toMatchObject({ status: 'pending', checkinSkippedReason: null });
  });

  it('does nothing, and records nothing, when there is nothing to clear', async () => {
    const f = fakeDb({ employees: EMPLOYEES, plans: [{ id: 'P', employeeId: 'e-field', planDate: day('2026-12-01'), status: 'pending' }] });
    const r = await new OverdueClearService(f.db as never).apply(MANAGER as never, {});
    expect(r).toMatchObject({ batchId: null, plans: 0, leads: 0 });
    expect(f.writes.count).toBe(0);
  });
});

describe('undo', () => {
  it('puts back exactly the previous values, skipping rows changed since', async () => {
    const { svc, tables, touch, get } = world();
    const { batchId } = await svc.apply(MANAGER as never, {});
    // since the clear: a seller reopened one plan, and someone set a new follow-up on one lead
    touch('visitPlan', 'P-plain-task', { status: 'pending', checkinSkippedReason: null });
    touch('customerLead', 'L-eve', { nextFollowUpAt: d('2026-12-20T03:00:00Z') });
    // and someone edited a note on a cleared plan, leaving its status and reason as the clear wrote them
    touch('visitPlan', 'P-reason', { note: 'called the agency' });

    const u = await svc.undo(MANAGER as never, { batchId: batchId as string });
    expect(u).toEqual({ batchId, restoredPlans: 1, skippedPlans: 2, restoredLeads: 2, skippedLeads: 1 });

    expect(get('visitPlan', 'P-pending')).toMatchObject({ status: 'pending', checkinSkippedReason: null });
    expect(get('visitPlan', 'P-reason').status).toBe('cancelled'); // changed since: left as it is
    expect(get('visitPlan', 'P-plain-task')).toMatchObject({ status: 'pending', checkinSkippedReason: null });
    expect(get('customerLead', 'L-old').nextFollowUpAt).toEqual(d('2026-07-15T03:00:00Z'));
    expect(get('customerLead', 'L-old-venio').nextFollowUpAt).toEqual(d('2026-09-01T10:00:00Z'));
    expect(get('customerLead', 'L-eve').nextFollowUpAt).toEqual(d('2026-12-20T03:00:00Z'));

    const rec = tables.auditLog.find((a) => a.entity === UNDO_ENTITY);
    expect(rec).toMatchObject({ action: 'restore', entityId: batchId, userId: MANAGER.id });
    const last = await svc.lastClear();
    expect(last).toMatchObject({ batchId, plans: 3, leads: 3, undone: { restoredPlans: 1, skippedPlans: 2, restoredLeads: 2, skippedLeads: 1 } });
  });

  it('restores a plan that had a reason before with that reason, and only once', async () => {
    const { svc, get } = world();
    const { batchId } = await svc.apply(MANAGER as never, {});
    await svc.undo(MANAGER as never, { batchId: batchId as string });
    expect(get('visitPlan', 'P-reason')).toMatchObject({ status: 'confirmed', checkinSkippedReason: 'Agency closed for renovation' });
    await expect(svc.undo(MANAGER as never, { batchId: batchId as string })).rejects.toThrow(/already been undone/);
  });

  it('undoes only the most recent clear, and only when asked for it by its id', async () => {
    const { svc } = world();
    const first = await svc.apply(MANAGER as never, { cutoff: '2026-09-01' });
    const second = await svc.apply(MANAGER as never, { cutoff: '2026-10-10' });
    expect(first.batchId).not.toBe(second.batchId);
    await expect(svc.undo(MANAGER as never, { batchId: first.batchId as string })).rejects.toThrow(/most recent/);
    await expect(svc.undo(MANAGER as never, {})).rejects.toThrow(BadRequestException);
    await expect(svc.undo(MANAGER as never, { batchId: second.batchId as string })).resolves.toMatchObject({ batchId: second.batchId });
  });

  it('has nothing to undo before the first clear', async () => {
    const { svc } = world();
    await expect(svc.undo(MANAGER as never, { batchId: 'x' })).rejects.toThrow(/no clear to undo/);
  });
});

// ── who may ──────────────────────────────────────────────────────────────────────────────────────

describe('managers only', () => {
  it.each([['sales', SALES], ['closer (team level, not company)', CLOSER]])('a %s gets 403 on preview, apply and undo, and nothing is written', async (_label, who) => {
    const { svc, writes } = world();
    await expect(svc.preview(who as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.apply(who as never, {})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.undo(who as never, { batchId: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes.count).toBe(0);
  });

  it('an admin whose switcher says sales is still company level', async () => {
    const { svc } = world();
    await expect(svc.preview(ADMIN_VIEWING_AS_SALES as never)).resolves.toMatchObject({ cutoff: '2026-10-10' });
  });

  it('the routes are closed by role as well', () => {
    for (const m of ['overdueClearPreview', 'overdueClearApply', 'overdueClearUndo'] as const) {
      expect(Reflect.getMetadata(ROLES_KEY, AutomationController.prototype[m])).toEqual(['manager', 'super_admin', 'admin']);
    }
  });
});
