import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { NOT_YOUR_AGENCY, NOT_YOUR_CUSTOMER, type Sight } from '../../src/common/customer-sight';
import { NOT_ALLOWED_MESSAGE, NOT_YOUR_TEAM_MESSAGE } from '../../src/common/work-visibility';
import { NOT_YOUR_DEAL, assertMayAttach, dealInSight, dealSightWhere } from '../../src/deals/deal-sight';
import { DealsService } from '../../src/deals/deals.service';
import { DealsController } from '../../src/deals/deals.controller';
import { BookingService } from '../../src/booking/booking.service';
import { DepositsService } from '../../src/deposits/deposits.service';
import { DashboardService } from '../../src/dashboard/dashboard.service';
import { ManagerReportService } from '../../src/manager-report/manager-report.service';

/**
 * Who sees which deal, booking, deposit and seller (owner, 2026-12-10).
 *
 * Managers (manager, admin, super_admin) see everything. Everybody else - the closer ROLE included,
 * which used to open every deal, booking, deposit and report in the company - sees their own
 * customers and agencies, the customers and agencies of the deals they are on, and the team they
 * lead (Team.leaderId). One rule for all of it: common/customer-sight.ts, and deals/deal-sight.ts on
 * top of it. These read back the `where` that reaches the database, and the refusals.
 */

type Call = { key: string; args: any };
/** A database that records every call and answers from `answers['model.op']` (a value or a function). */
function fakeDb(answers: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const db = new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, op: string) => async (args: any) => {
        const key = `${model}.${op}`;
        calls.push({ key, args });
        const a = answers[key];
        if (typeof a === 'function') return (a as (x: any) => unknown)(args);
        if (a !== undefined) return a;
        if (op === 'findMany' || op === 'groupBy') return [];
        if (op === 'count') return 0;
        return null;
      },
    }),
  }) as any;
  const whereOf = (key: string, i = 0) => calls.filter((c) => c.key === key)[i]?.args?.where;
  return { db, calls, whereOf };
}

const MANAGER = { id: 'u-mg', role: 'manager', activeRole: 'manager' } as never;
// a closer who leads no team
const CLOSER = { id: 'u-cl', role: 'closer', activeRole: 'closer', employeeId: 'e-cl' } as never;
// a closer set as the leader of team t1 (Mia is on it)
const LEADER = { id: 'u-ld', role: 'closer', activeRole: 'closer', employeeId: 'e-ld' } as never;

/** The employee and team answers for CLOSER and LEADER. */
const people = (who: 'closer' | 'leader') => (who === 'closer'
  ? { 'employee.findUnique': { id: 'e-cl', teamId: null, position: 'closer' } }
  : {
    'employee.findUnique': { id: 'e-ld', teamId: 't1', position: 'closer' },
    'team.findMany': ({ where }: any) => (where?.leaderId === 'e-ld' ? [{ id: 't1' }] : []),
    'employee.findMany': ({ where }: any) => (where?.teamId ? [{ id: 'e-ld', userId: 'u-ld' }, { id: 'e-mia', userId: 'u-mia' }] : []),
  });

const SELLER_SIGHT: Sight = { all: false, employeeIds: ['e-cl'], userIds: ['u-cl'], teamIds: [], dealLeadIds: ['l-deal'], dealAgencyIds: [] };

describe('the deal rule (deals/deal-sight.ts)', () => {
  it('a manager has no limit; anybody else gets their deals and the deals of their customers', async () => {
    const { db } = fakeDb({ 'customerLead.findMany': [{ id: 'l-own' }] });
    expect(await dealSightWhere(db, { all: true })).toBeNull();
    const where = await dealSightWhere(db, SELLER_SIGHT);
    expect(where!.OR).toEqual([
      { saleId: { in: ['u-cl'] } }, { closerId: { in: ['u-cl'] } }, { createdById: { in: ['u-cl'] } },
      { leadId: { in: ['l-deal', 'l-own'] } },
    ]);
  });

  it('one deal: named on it, or its customer is theirs; nobody else', async () => {
    const other = { id: 'l-x', ownerIds: ['e-other'], closerIds: [], teamId: null };
    const { db, calls } = fakeDb({ 'customerLead.findUnique': other });
    expect(await dealInSight(db, SELLER_SIGHT, { saleId: null, closerId: 'u-cl', createdById: 'u-x', leadId: 'l-x' })).toBe(true);
    expect(calls).toHaveLength(0); // named on the deal: nothing read
    expect(await dealInSight(db, SELLER_SIGHT, { saleId: 'u-x', closerId: null, createdById: 'u-x', leadId: 'l-x' })).toBe(false);
    expect(await dealInSight(db, SELLER_SIGHT, { saleId: 'u-x', closerId: null, createdById: 'u-x', leadId: null })).toBe(false);
    const teamLead: Sight = { ...SELLER_SIGHT, teamIds: ['t1'] };
    const { db: db2 } = fakeDb({ 'customerLead.findUnique': { ...other, teamId: 't1' } });
    expect(await dealInSight(db2, teamLead, { saleId: 'u-x', closerId: null, createdById: 'u-x', leadId: 'l-x' })).toBe(true);
  });

  it('attaching: a customer outside the sight, or an agency outside it, is refused in words', async () => {
    const { db } = fakeDb({
      'customerLead.findUnique': ({ where }: any) => (where.id === 'l-mine'
        ? { id: 'l-mine', ownerIds: ['e-cl'], closerIds: [], teamId: null, agencyId: 'ag-lead' }
        : { id: where.id, ownerIds: ['e-other'], closerIds: [], teamId: null, agencyId: null }),
    });
    await expect(assertMayAttach(db, SELLER_SIGHT, { leadId: 'l-x' })).rejects.toThrow(NOT_YOUR_CUSTOMER);
    await expect(assertMayAttach(db, SELLER_SIGHT, { leadId: 'l-x' }, { leadId: 'l-x' })).resolves.toBeUndefined(); // kept
    await expect(assertMayAttach(db, SELLER_SIGHT, { leadId: 'l-mine', agencyId: 'ag-lead' })).resolves.toBeUndefined(); // the customer's own
    await expect(assertMayAttach(db, SELLER_SIGHT, { leadId: 'l-mine', agencyId: 'ag-other' })).rejects.toThrow(NOT_YOUR_AGENCY);
    await expect(assertMayAttach(db, { all: true }, { leadId: 'l-x', agencyId: 'ag-other' })).resolves.toBeUndefined();
  });
});

const dealsService = (db: unknown) => new DealsService(
  db as never, { log: async () => {} } as never, { emitChange: () => {} } as never, {} as never, {} as never,
);

describe('the deals board and its pickers', () => {
  it('a closer no longer sees every deal; a manager still does', async () => {
    const closer = fakeDb(people('closer'));
    await dealsService(closer.db).meta(CLOSER);
    const where = closer.whereOf('booking.findMany', 1); // the first read is the closer's own deals
    expect(where.AND[0].OR).toContainEqual({ saleId: { in: ['u-cl'] } });

    const boss = fakeDb();
    await dealsService(boss.db).meta(MANAGER);
    expect(boss.whereOf('booking.findMany').AND).toBeUndefined();
  });

  it('the customer search on a deal lists only the customers in sight', async () => {
    const { db, calls } = fakeDb(people('closer'));
    await dealsService(db).leadSearch(CLOSER, 'anna');
    const search = calls.filter((c) => c.key === 'customerLead.findMany').pop()!.args.where;
    expect(search.AND[0].OR).toContainEqual({ ownerIds: { hasSome: ['e-cl'] } });
  });

  it('a deal on somebody else\'s customer is refused, from a lead and from the form', async () => {
    const theirs = { id: 'l-x', ownerIds: ['e-other'], closerIds: [], teamId: null, agencyId: null };
    const { db, calls } = fakeDb({ ...people('closer'), 'customerLead.findUnique': theirs });
    await expect(dealsService(db).convertLeadToDeal(CLOSER, 'l-x')).rejects.toThrow(NOT_YOUR_CUSTOMER);
    await expect(dealsService(db).create(CLOSER, { leadId: 'l-x', customerName: 'Anna' })).rejects.toThrow(ForbiddenException);
    expect(calls.some((c) => c.key === 'booking.create')).toBe(false);
  });

  it('a request cannot claim the server\'s own `_system` pass', async () => {
    const create = jest.fn(async () => ({}));
    const ctl = new DealsController({ create } as never, {} as never, {} as never);
    await ctl.create(CLOSER, { leadId: 'l-x', _system: true });
    expect(create).toHaveBeenCalledWith(CLOSER, { leadId: 'l-x' });
  });

  it('the Sold Deal wizard offers the agencies in sight and the deal\'s own, not every agency', async () => {
    const deal = { id: 'd1', saleId: 'u-cl', closerId: null, createdById: 'u-cl', leadId: null, agencyId: 'ag-deal', deletedAt: null, projectName: null };
    const { db, whereOf } = fakeDb({ ...people('closer'), 'booking.findUnique': deal, 'agency.findMany': [{ id: 'ag-deal', name: 'D', code: 'D' }] });
    await dealsService(db).soldDealContext(CLOSER, 'd1', 'ag-elsewhere');
    expect(whereOf('agency.findMany').OR).toContainEqual({ id: 'ag-deal' });
    expect(whereOf('agencyStaff.findMany')).toBeUndefined(); // an agency not offered: its people are not read
  });
});

describe('the Booking page (the same deals)', () => {
  const bookings = (db: unknown) => new BookingService(db as never, { log: async () => {} } as never, { emitChange: () => {} } as never, {} as never, {} as never);

  it('lists the bookings in sight for a closer, and every one for a manager', async () => {
    const closer = fakeDb(people('closer'));
    await bookings(closer.db).list(CLOSER, {});
    // #15 (2026-12-15): the Booking page keeps a person to the deals they are ON, as seller or
    // closer - no longer the wider board rule, which read their deals first to widen the list to
    // their customers' deals. So the list is now the first deal read, and it names no customer.
    // booking/booking-seller-sight.spec.ts holds the rule against real rows.
    expect(closer.whereOf('booking.findMany').AND[0].OR).toEqual([{ saleId: { in: ['u-cl'] } }, { closerId: { in: ['u-cl'] } }]);
    expect(JSON.stringify(closer.whereOf('booking.findMany'))).not.toContain('leadId');
    const boss = fakeDb();
    await bookings(boss.db).list(MANAGER, {});
    expect(boss.whereOf('booking.findMany').AND).toBeUndefined();
  });

  it('editing, advancing or cancelling somebody else\'s booking is refused, and nothing is written', async () => {
    const theirs = { saleId: 'u-x', closerId: null, createdById: 'u-x', leadId: null, agencyId: null };
    const { db, calls } = fakeDb({ ...people('closer'), 'booking.findUnique': theirs });
    await expect(bookings(db).update('b1', { saleId: 'u-cl' }, 'u-cl', CLOSER)).rejects.toThrow(NOT_YOUR_DEAL);
    await expect(bookings(db).advance('b1', 'u-cl', CLOSER)).rejects.toThrow(NOT_YOUR_DEAL);
    await expect(bookings(db).cancel('b1', 'x', 'u-cl', CLOSER)).rejects.toThrow(NOT_YOUR_DEAL);
    expect(calls.some((c) => c.key === 'booking.update')).toBe(false);
  });
});

describe('agency deposits', () => {
  const deposits = (db: unknown) => new DepositsService(db as never, {} as never, {} as never);

  it('a closer gets the deposits of the agency leads that are theirs; a manager all of them', async () => {
    const closer = fakeDb(people('closer'));
    await deposits(closer.db).listDeposits(CLOSER);
    expect(closer.whereOf('agencyDeposit.findMany')).toEqual({
      lead: { OR: [{ assignedToId: { in: ['e-cl'] } }, { recordedById: { in: ['u-cl'] } }] },
    });
    const boss = fakeDb();
    await deposits(boss.db).listDeposits(MANAGER);
    expect(boss.whereOf('agencyDeposit.findMany')).toEqual({});
  });

  it('a deposit of an agency lead outside the sight is refused', async () => {
    const { db, calls } = fakeDb(people('closer'));
    await expect(deposits(db).getDeposit('al-x', CLOSER)).rejects.toThrow(NOT_YOUR_AGENCY);
    expect(calls.some((c) => c.key === 'agencyDeposit.findUnique')).toBe(false);
  });
});

describe('the dashboard', () => {
  it('a closer\'s filters hold themselves; a manager\'s hold everybody', async () => {
    const closer = fakeDb(people('closer'));
    await new DashboardService(closer.db).filters(CLOSER);
    expect(closer.whereOf('team.findMany', 1)).toEqual({ id: { in: [] } });
    expect(closer.whereOf('employee.findMany', 0).id).toEqual({ in: ['e-cl'] });
    const boss = fakeDb();
    await new DashboardService(boss.db).filters(MANAGER);
    expect(boss.whereOf('team.findMany')).toBeUndefined();
  });
});

describe('the manager report', () => {
  const report = (db: unknown, ledger: unknown = {}) => new ManagerReportService(db as never, {} as never, {} as never, ledger as never);
  const DAYS = { from: '2026-12-01', to: '2026-12-08' };

  it('a closer reads their own calls, and is refused anybody else\'s', async () => {
    const { db, whereOf } = fakeDb(people('closer'));
    await report(db).callLog(CLOSER, DAYS);
    expect(whereOf('callHistory.count').employeeId).toBe('e-cl');
    await expect(report(db).callLog(CLOSER, { ...DAYS, employeeId: 'e-other' })).rejects.toThrow(NOT_ALLOWED_MESSAGE);
  });

  it('a team leader reads the team\'s, and is refused somebody off it', async () => {
    const { db, whereOf } = fakeDb(people('leader'));
    await report(db).callLog(LEADER, DAYS);
    expect(whereOf('callHistory.count').employeeId).toEqual({ in: ['e-ld', 'e-mia'] });
    await report(db).callLog(LEADER, { ...DAYS, employeeId: 'e-mia' });
    expect(whereOf('callHistory.count', 1).employeeId).toBe('e-mia');
    await expect(report(db).callLog(LEADER, { ...DAYS, employeeId: 'e-other' })).rejects.toThrow(NOT_YOUR_TEAM_MESSAGE);
  });

  it('the work behind a figure: the ledger is asked for the reader\'s own', async () => {
    const list = jest.fn(async () => ({ total: 0, rows: [] }));
    const { db } = fakeDb(people('closer'));
    await report(db, { list }).work(CLOSER, { ...DAYS, kind: 'visit_agency' });
    expect(list).toHaveBeenCalledWith({ ...DAYS, kind: 'visit_agency', employeeId: 'e-cl' }, ['e-cl']);
  });
});
