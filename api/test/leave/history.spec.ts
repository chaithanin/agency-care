import 'reflect-metadata';
import { LeaveController } from '../../src/leave/leave.controller';
import { LeaveService } from '../../src/leave/leave.service';

/**
 * The Leave History tab had no endpoint behind it (owner, 2026-10-30: "สร้าง endpoint ให้จริง").
 *
 * `LeavePage` has called `GET /leave/history` since it was built; the controller declares `@Get()`,
 * `@Get('summary')` and three PATCHes, and never had a `history`. So the tab has only ever shown
 * its load error. Found by sweeping every API path the web calls against every route the
 * controllers declare — the same class as the Employee Details dialog the same afternoon.
 *
 * Two things matter more than the rows themselves:
 *
 *   · WHO SEES WHOSE. The scoping must be the SAME rule the list above it already uses, not a
 *     second one that happens to agree today. This project's access bugs have all been two rules
 *     deciding one thing.
 *   · WHAT IT REFUSES TO INVENT. The page's third tile was "Warnings", and there is no warnings
 *     table in this schema. It is removed, not filled with a zero — a zero reads as "no warnings"
 *     when the truth is "nobody records warnings".
 */

function makeDb(rows: any[] = []) {
  return { leaveRequest: { findMany: jest.fn().mockResolvedValue(rows) } } as any;
}
const svc = (db: any) => new LeaveService(db);
const ctrl = (db: any) => new LeaveController(svc(db));
const whereOf = (db: any) => db.leaveRequest.findMany.mock.calls[0][0].where;

const user = (role: string, employeeId = 'emp-self') => ({ id: 'u1', role, activeRole: role, employeeId }) as any;
const leave = (o: any = {}) => ({
  id: 'lv-1', leaveType: 'annual', days: 3, reason: 'family',
  startDate: new Date('2026-10-05T00:00:00.000Z'), endDate: new Date('2026-10-07T00:00:00.000Z'),
  employee: { id: 'emp-self', name: 'Somchai', code: 'SALE-001' }, ...o,
});

describe('who sees whose leave', () => {
  it('a salesperson is pinned to their own employee id', async () => {
    const db = makeDb();
    await (ctrl(db) as any).history(user('sales'), 'emp-someone-else');
    // the employeeId they passed is ignored, not merged
    expect(whereOf(db).employeeId).toBe('emp-self');
  });

  it('a manager sees whoever they ask for', async () => {
    const db = makeDb();
    await (ctrl(db) as any).history(user('manager'), 'emp-other');
    expect(whereOf(db).employeeId).toBe('emp-other');
  });

  it('a manager asking for nobody in particular sees everyone', async () => {
    const db = makeDb();
    await (ctrl(db) as any).history(user('manager'));
    expect(whereOf(db).employeeId).toBeUndefined();
  });

  it('reads the permanent role, so a manager viewing as sales is still a manager', async () => {
    const db = makeDb();
    await (ctrl(db) as any).history({ id: 'u1', role: 'manager', activeRole: 'sales', employeeId: 'emp-self' }, 'emp-other');
    expect(whereOf(db).employeeId).toBe('emp-other');
  });
});

describe('what counts as history', () => {
  it('approved only — a row cannot say what it is, so a refused request must not look taken', async () => {
    const db = makeDb();
    await (ctrl(db) as any).history(user('manager'));
    expect(whereOf(db).status).toBe('approved');
  });

  it('a leave overlapping the range counts, not only one starting inside it', async () => {
    const db = makeDb();
    await (ctrl(db) as any).history(user('manager'), undefined, '2026-10-01', '2026-10-31');
    // ends on or after `from`, starts before the midnight after `to` — an overlap, not containment
    expect(whereOf(db).endDate).toEqual({ gte: new Date('2026-10-01T00:00:00.000Z') });
    expect(whereOf(db).startDate).toEqual({ lt: new Date('2026-11-01T00:00:00.000Z') });
  });

  it('the last day of the range is included, not silently dropped', async () => {
    const db = makeDb();
    await (ctrl(db) as any).history(user('manager'), undefined, undefined, '2026-10-31');
    // The rule, not the arithmetic: a leave starting at ANY hour of 31 October is inside a range
    // that ends on 31 October. Half-open is what guarantees that — `lte` on a bare date is
    // midnight, which loses the whole day, and `lte 23:59:59` loses its final second. This project's
    // own recurring range-boundary bug; see common/day-range.ts.
    const lt = (whereOf(db).startDate as any).lt as Date;
    expect(new Date('2026-10-31T00:00:00.000Z').getTime()).toBeLessThan(lt.getTime());
    expect(new Date('2026-10-31T23:59:59.999Z').getTime()).toBeLessThan(lt.getTime());
    expect(new Date('2026-11-01T00:00:00.000Z').getTime()).not.toBeLessThan(lt.getTime());
  });

  it('and a date that is not a real day is refused, not guessed at', async () => {
    // `?dateTo=2026-02-30` used to parse as 2 MARCH and widen the range by two days in silence;
    // `?dateTo=garbage` reached Prisma as an Invalid Date and came back a bare 500.
    for (const bad of ['2026-02-30', 'garbage']) {
      const db = makeDb();
      await expect((ctrl(db) as any).history(user('manager'), undefined, undefined, bad)).rejects.toThrow(/yyyy-mm-dd/);
    }
  });

  it('filters by leave type when asked, and not when it is not', async () => {
    const a = makeDb(); await (ctrl(a) as any).history(user('manager'), undefined, undefined, undefined, 'sick');
    expect(whereOf(a).leaveType).toBe('sick');
    const b = makeDb(); await (ctrl(b) as any).history(user('manager'));
    expect(whereOf(b).leaveType).toBeUndefined();
  });
});

describe('the totals are summed from the rows the page is shown', () => {
  it('so the tiles and the table can never disagree', async () => {
    const db = makeDb([
      leave({ id: 'a', leaveType: 'annual', days: 3 }),
      leave({ id: 'b', leaveType: 'sick', days: 2 }),
      leave({ id: 'c', leaveType: 'sick', days: 1 }),
    ]);
    const r = await (ctrl(db) as any).history(user('manager'));
    expect(r.summary.totalOffDays).toBe(6);
    expect(r.summary.sickDaysUsed).toBe(3);
    expect(r.rows).toHaveLength(3);
  });

  it('no rows is zero, not a crash', async () => {
    const r = await (ctrl(makeDb([])) as any).history(user('manager'));
    expect(r.summary).toEqual({ totalOffDays: 0, sickDaysUsed: 0 });
    expect(r.rows).toEqual([]);
  });

  it('a row with no days recorded does not poison the total with NaN', async () => {
    const r = await (ctrl(makeDb([leave({ days: null }), leave({ id: 'b', days: 2 })])) as any).history(user('manager'));
    expect(r.summary.totalOffDays).toBe(2);
  });
});

describe('it does not invent what the schema cannot hold', () => {
  it('there is no warningsCount — no warnings table exists', async () => {
    const r = await (ctrl(makeDb([leave()])) as any).history(user('manager'));
    // absent, NOT zero: a zero reads as "no warnings", the truth is "nobody records warnings"
    expect(r.summary).not.toHaveProperty('warningsCount');
    expect(Object.keys(r.summary).sort()).toEqual(['sickDaysUsed', 'totalOffDays']);
  });

  it('and no per-row lateArrivalCount or warningCount', async () => {
    const r = await (ctrl(makeDb([leave()])) as any).history(user('manager'));
    expect(r.rows[0]).not.toHaveProperty('lateArrivalCount');
    expect(r.rows[0]).not.toHaveProperty('warningCount');
  });

  it('the rows carry exactly the fields the page reads', async () => {
    const r = await (ctrl(makeDb([leave()])) as any).history(user('manager'));
    expect(Object.keys(r.rows[0]).sort())
      .toEqual(['count', 'date', 'employee', 'endDate', 'id', 'leaveType', 'reason']);
  });
});

describe('a capped read says so rather than under-reporting', () => {
  it('truncated is false for an ordinary range', async () => {
    const r = await (ctrl(makeDb([leave()])) as any).history(user('manager'));
    expect(r.truncated).toBe(false);
  });

  it('and true at the cap, because the totals are summed from capped rows', async () => {
    const many = Array.from({ length: 1000 }, (_, i) => leave({ id: `lv-${i}`, days: 1 }));
    const r = await (ctrl(makeDb(many)) as any).history(user('manager'));
    expect(r.truncated).toBe(true);
    expect(r.summary.totalOffDays).toBe(1000);
  });
});
