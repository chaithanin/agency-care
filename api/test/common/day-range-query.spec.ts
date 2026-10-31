import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { dayRangeFilter, isDayString } from '../../src/common/day-range';
import { LeaveService } from '../../src/leave/leave.service';
import { AcquisitionService } from '../../src/acquisition/acquisition.service';
import { PrService } from '../../src/pr/pr.service';
import { SmartNotificationService } from '../../src/notification/smart-notification.service';
import { EmployeeService } from '../../src/employee/employee.service';
import { CallingService } from '../../src/calling/calling.service';
import { VisitWorkflowService } from '../../src/visit/visit-workflow.service';
import { statsRange } from '../../src/appointment/gallery-stats.rules';

/**
 * A date out of a query string (2026-10-31).
 *
 * Sixteen list and report endpoints took `?from=`/`?to=` straight off an unvalidated `@Query` and
 * built the range by hand. Two holes, in every copy:
 *
 *   `?to=garbage`    → Invalid Date → Prisma throws PrismaClientValidationError BEFORE it reaches
 *                      the database. This app registers no exception filter, so that is a bare
 *                      **500**: "Internal Server Error" for a typo in a date box.
 *   `?to=2026-02-30` → parses to 2 MARCH. No error at all, and the answer is two days wider than
 *                      the question.
 *
 * Both were confirmed by experiment before this was written, the second with `new Date()` directly
 * and the first against the real Prisma client (Invalid Date → PrismaClientValidationError, while
 * the same call with a VALID date got as far as PrismaClientInitializationError — the control that
 * shows the first error was about the date and not about the connection).
 *
 * The tests below are behavioural: they call the services and assert the request is refused before
 * any query runs, and that the range that IS built is half-open. The one source-level check at the
 * bottom guards the thing behaviour cannot see — that nobody re-rolls the boundary by hand.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);

/** Records every findMany/findUnique arg so the built `where` can be inspected. */
function spyDb(returns: Record<string, unknown> = {}) {
  const calls: { model: string; args: any }[] = [];
  const model = (name: string) =>
    new Proxy({}, {
      get: (_t, op: string) => (args: any) => {
        calls.push({ model: `${name}.${op}`, args });
        return Promise.resolve(returns[`${name}.${op}`] ?? (op.includes('Many') ? [] : null));
      },
    });
  const db: any = new Proxy({}, { get: (_t, name: string) => model(name) });
  return { db, calls };
}

describe('dayRangeFilter: the one rule for a day range off a query string', () => {
  it('is undefined when neither bound was asked for — no filter, not an empty one', () => {
    expect(dayRangeFilter(undefined, undefined)).toBeUndefined();
    expect(dayRangeFilter('', null)).toBeUndefined();
  });

  it('is half-open: `lt` the midnight AFTER the last day, never `lte`', () => {
    const r = dayRangeFilter('2026-10-01', '2026-10-31')!;
    expect(r.gte!.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(r.lt!.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(r).not.toHaveProperty('lte');
  });

  it('keeps a one-sided range one-sided', () => {
    expect(Object.keys(dayRangeFilter('2026-10-01', undefined)!)).toEqual(['gte']);
    expect(Object.keys(dayRangeFilter(undefined, '2026-10-31')!)).toEqual(['lt']);
  });

  it('refuses a day that does not exist instead of sliding it forward', () => {
    // The whole point. `new Date('2026-02-30T00:00:00.000Z')` is 2 March, silently.
    expect(new Date('2026-02-30T00:00:00.000Z').toISOString().slice(0, 10)).toBe('2026-03-02');
    expect(() => dayRangeFilter('2026-02-01', '2026-02-30')).toThrow(BadRequestException);
    expect(() => dayRangeFilter('2025-02-29', undefined)).toThrow(BadRequestException);
  });

  it('refuses malformed text rather than letting an Invalid Date reach Prisma', () => {
    for (const bad of ['garbage', '2026-13-01', '31/10/2026', '2026-10-1', 'NaN']) {
      expect(() => dayRangeFilter(undefined, bad)).toThrow(BadRequestException);
    }
  });

  it('says which range and what shape, because the old answer was a bare 500', () => {
    try {
      dayRangeFilter(undefined, 'garbage', 'The leave date range');
      throw new Error('should have thrown');
    } catch (e) {
      const m = (e as BadRequestException).message;
      expect(m).toContain('The leave date range');
      expect(m).toContain('yyyy-mm-dd');
    }
  });
});

const wf = (db: any) =>
  new VisitWorkflowService(db, {} as any, {} as any, {} as any, {} as any);

describe('a malformed date is refused BEFORE any query runs', () => {
  const cases: { name: string; run: (db: any) => Promise<unknown> }[] = [
    { name: 'GET /leave/history', run: (db) => new LeaveService(db).history({ dateTo: 'garbage' }) },
    { name: 'GET /acquisition/leads', run: (db) => new AcquisitionService(db).list({ to: 'garbage' }) },
    { name: 'GET /pr/export', run: (db) => new PrService(db, {} as any, {} as any).exportData({ to: 'garbage' }) },
    {
      name: 'GET /notifications/logs',
      run: (db) => (new SmartNotificationService(db, { get: () => undefined } as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any) as any).getLogs({ to: 'garbage' }),
    },
    {
      name: 'GET /calling',
      run: (db) => (new CallingService(db, {} as any) as any).list({ role: 'manager' }, { to: 'garbage' }),
    },
    {
      name: 'GET /visits/workflow-kpi',
      run: (db) => (wf(db) as any).kpi('2026-10-01', 'garbage'),
    },
    {
      name: 'GET /visits/workflow-board',
      run: (db) => (wf(db) as any).managerBoard('2026-02-30'),
    },
  ];

  for (const c of cases) {
    it(`${c.name} → 400, and the database is never touched`, async () => {
      const { db, calls } = spyDb();
      await expect(c.run(db)).rejects.toThrow(BadRequestException);
      // Not merely "it threw": a throw AFTER a query would still have spent the read.
      expect(calls).toEqual([]);
    });
  }

  it('and an impossible-but-parseable day is refused the same way', async () => {
    const { db, calls } = spyDb();
    await expect(new LeaveService(db as any).history({ dateTo: '2026-02-30' })).rejects.toThrow(BadRequestException);
    expect(calls).toEqual([]);
  });
});

describe('the range that is built covers the whole of its last day', () => {
  it('leave history asks for an OVERLAP, with the upper bound half-open', async () => {
    const { db, calls } = spyDb();
    await new LeaveService(db as any).history({ dateFrom: '2026-10-01', dateTo: '2026-10-31' });
    const where = calls.find((c) => c.model === 'leaveRequest.findMany')!.args.where;
    // endDate >= from AND startDate < to+1day — a leave spanning the edge still counts.
    expect(where.endDate).toEqual({ gte: new Date('2026-10-01T00:00:00.000Z') });
    expect(where.startDate).toEqual({ lt: new Date('2026-11-01T00:00:00.000Z') });
  });

  it('a one-day range is not empty', async () => {
    const { db, calls } = spyDb();
    await new LeaveService(db as any).history({ dateFrom: '2026-10-31', dateTo: '2026-10-31' });
    const where = calls.find((c) => c.model === 'leaveRequest.findMany')!.args.where;
    expect(where.endDate.gte.toISOString()).toBe('2026-10-31T00:00:00.000Z');
    expect(where.startDate.lt.toISOString()).toBe('2026-11-01T00:00:00.000Z');
  });

  it('the PR export keeps the last day, which `lte T23:59:59Z` used to clip by a second', async () => {
    const { db, calls } = spyDb();
    await new PrService(db as any, {} as any, {} as any).exportData({ from: '2026-10-01', to: '2026-10-31' });
    const range = calls.find((c) => c.model === 'purchaseRequest.findMany')!.args.where.createdAt;
    expect(range.lt.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(range.lte).toBeUndefined();
  });

  it("an employee's activity window is refused rather than quietly falling back to the default 30 days", async () => {
    const { db, calls } = spyDb({ 'employee.findUnique': { id: 'e1', userId: 'u1' } });
    await expect(new EmployeeService(db as any, {} as any).activity('e1', { to: 'garbage' }))
      .rejects.toThrow(BadRequestException);
    expect(calls).toEqual([]);
  });
});

describe('the appointment stats period checks the calendar, not just the shape', () => {
  it('a shape-valid day that does not exist falls back instead of becoming 2 March', () => {
    // statsRange defaults rather than throwing — it is a dashboard period with its own clamp — but
    // it must not ACCEPT 2026-02-30 and then shift the window two days.
    expect(isDayString('2026-02-30')).toBe(false);
    expect(statsRange('2026-02-30', '2026-03-31').from).not.toBe('2026-02-30');
    expect(statsRange(undefined, '2026-02-30').to).not.toBe('2026-02-30');
  });

  it('and a real range still passes through untouched', () => {
    expect(statsRange('2026-10-01', '2026-10-31')).toEqual({ from: '2026-10-01', to: '2026-10-31' });
  });
});

describe('nobody rolls the boundary by hand again', () => {
  // The behaviour above cannot see a SEVENTEENTH copy appearing in a file it does not call. This
  // reads the sites that were converted and fails if a `23:59:59` end-of-day is written back in.
  const CONVERTED = [
    'api/src/acquisition/acquisition.service.ts',
    'api/src/announcement/announcement.service.ts',
    'api/src/appointment/gallery-appointment.service.ts',
    'api/src/calling/calling.service.ts',
    'api/src/commission/commission.service.ts',
    'api/src/customer-lead/customer-lead.service.ts',
    'api/src/deals/deals.service.ts',
    'api/src/employee/employee.service.ts',
    'api/src/home/home.service.ts',
    'api/src/integrations/mango-re/mango-sales.service.ts',
    'api/src/leave/leave.service.ts',
    'api/src/notification/smart-notification.service.ts',
    'api/src/office-visit/visit-records.service.ts',
    'api/src/pr/pr.service.ts',
    'api/src/visit/visit.service.ts',
    'api/src/visit/visit-workflow.service.ts',
  ];

  /** Comment lines are not code — a guard that matches the prose explaining it guards nothing. */
  const codeOf = (rel: string) =>
    readFileSync(repo(rel), 'utf8').split('\n')
      .filter((l) => {
        const t = l.trimStart();
        return !t.startsWith('*') && !t.startsWith('/*') && !t.startsWith('//');
      })
      .join('\n');

  /**
   * An end-of-day built out of a REQUEST-shaped value — `q.to`, `f.dateTo`, `params.to`,
   * `filters.to`, `query.to`, or a bare `to`/`dateTo` local. Deliberately not "any 23:59:59
   * anywhere": `myDay()` and `today()` in gallery-appointment build one from `bangkokDate()`, which
   * comes off the clock and cannot be malformed, so they are correct as they stand and converting
   * them would be churn on two live screens. The class being guarded is user input, not arithmetic.
   */
  const HAND_ROLLED = new RegExp(
    [
      // new Date(`${q.to}T23:59:59…`) / new Date(q.to + 'T23:59:59…')
      String.raw`new Date\(\s*.{0,4}(?:q|f|params|filters|query)\.\w+.{0,6}T23:59:59`,
      // new Date(`${to}T23:59:59…`) / new Date(to + 'T23:59:59…') — a bare local off the query
      String.raw`new Date\(\s*.{0,3}(?:to|dateTo)\b.{0,6}T23:59:59`,
    ].join('|'),
  );

  for (const rel of CONVERTED) {
    it(`${rel.replace('api/src/', '')} builds no end-of-day from a request value`, () => {
      const code = codeOf(rel);
      expect(code).not.toMatch(HAND_ROLLED);
      expect(code).toContain('dayRangeFilter');
    });
  }

  it('and the guard can actually see one — proven on each shape it is meant to catch', () => {
    // Without this, every assertion above passes equally well on an empty file. These are the exact
    // lines that were in the repo before this change.
    for (const sample of [
      "    if (q.to) where.createdAt.lte = new Date(`${q.to}T23:59:59.999Z`);",
      "      if (f.dateTo) range.lte = new Date(`${f.dateTo}T23:59:59`);",
      "        ...(params.to ? { lte: new Date(`${params.to}T23:59:59.999Z`) } : {}),",
      "        ...(filters.to ? { lte: new Date(filters.to + 'T23:59:59Z') } : {}),",
      "      if (query.to) where.createdAt.lte = new Date(query.to + 'T23:59:59');",
      "        ...(to ? { lte: new Date(to + 'T23:59:59Z') } : {}),",
    ]) {
      expect(sample).toMatch(HAND_ROLLED);
    }
  });

  it('and it does NOT fire on an end-of-day built from the clock', () => {
    // The negative control. A guard that flags `bangkokDate()` would push the next person to
    // "fix" two correct methods, which is worse than not guarding at all.
    expect("    const dayEnd = new Date(`${day}T23:59:59.999Z`);").not.toMatch(HAND_ROLLED);
    expect("        apptDate: { gte: new Date(`${today}T00:00:00.000Z`), lte: new Date(`${today}T23:59:59.999Z`) },")
      .not.toMatch(HAND_ROLLED);
  });

  it('office-visit keeps its Bangkok day, and that is deliberate', () => {
    // Not converted, and not an oversight: `visitAt` is a timestamp, and a visit logged at 02:00
    // Bangkok belongs to that local day. It validates the string but keeps +07:00, because making
    // every endpoint agree moves reported numbers and is the owner's decision, not a refactor.
    const code = codeOf('api/src/office-visit/office-visit.service.ts');
    expect(code).toContain("+07:00");
    expect(code).toContain('isDayString');
  });
});
