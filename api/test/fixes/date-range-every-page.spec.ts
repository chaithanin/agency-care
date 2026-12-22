import { BadRequestException } from '@nestjs/common';
import { AgencyTransferService } from '../../src/agency-transfer/agency-transfer.service';
import {
  andAlso, bookingListWhere, bookingProjectWhere, idList,
} from '../../src/booking/booking-list.rules';
import { BookingService } from '../../src/booking/booking.service';
import { HelpRequestService, helpRequestDays } from '../../src/help-request/help-request.service';
import { MaterialRequestService } from '../../src/material-request/material-request.service';
import { PaymentsService } from '../../src/payments/payments.service';
import { runningOnDays } from '../../src/promotion/promotion.service';
import { sellersWhere } from '../../src/sale-assessment/sale-assessment.rules';

/**
 * #40 (owner, 2026-12-16): "From–to date search on every page; filter by project or seller", on every
 * list page that lacked one. These are the server's halves: the endpoints whose list is capped (the
 * newest 100, 200 or 500) take the dates, and the project and sellers where they were added, so a
 * page never narrows only the rows it happened to receive.
 *
 * Every new date pair goes through `dayRangeFilter`, the repo's strict reader: an unreal day or a
 * backwards range is a 400, never a list quietly wider or emptier than asked. A timestamp column
 * reads Bangkok days (`businessInstants`), a `@db.Date` column its own day keys.
 */

const utc = (s: string) => new Date(s);
const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;

describe('help requests: the day a request was made', () => {
  it('nothing chosen narrows nothing', () => {
    expect(helpRequestDays()).toBeUndefined();
    expect(helpRequestDays('', '')).toBeUndefined();
  });

  it('Bangkok days on the createdAt timestamp, each end counted in full, either end open', () => {
    expect(helpRequestDays('2026-12-01', '2026-12-15')).toEqual({ gte: utc('2026-11-30T17:00:00.000Z'), lt: utc('2026-12-15T17:00:00.000Z') });
    expect(helpRequestDays('2026-12-01')).toEqual({ gte: utc('2026-11-30T17:00:00.000Z') });
    expect(helpRequestDays(undefined, '2026-12-15')).toEqual({ lt: utc('2026-12-15T17:00:00.000Z') });
  });

  it('an unreal day, a word, or a backwards range is refused', () => {
    expect(() => helpRequestDays('2026-02-30')).toThrow(BadRequestException);
    expect(() => helpRequestDays('soon')).toThrow(/real calendar dates/);
    expect(() => helpRequestDays('2026-12-15', '2026-12-01')).toThrow(/starts after it ends/);
  });

  function helpDb() {
    const calls: { list: any[]; counts: any[] } = { list: [], counts: [] };
    const prisma: any = {
      helpRequest: {
        findMany: jest.fn(async (q: any) => { calls.list.push(q); return []; }),
        count: jest.fn(async (q: any) => { calls.counts.push(q.where); return 0; }),
      },
      user: { findMany: jest.fn(async () => []) },
      agency: { findMany: jest.fn(async () => []) },
      agencyRequestType: { findMany: jest.fn(async () => []) },
      employee: { findFirst: jest.fn(async () => null) },
    };
    const svc = new HelpRequestService(prisma, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    return { svc, calls };
  }

  it('the list asks the database for those days, beside its other filters, and still reads 200 at most', async () => {
    const { svc, calls } = helpDb();
    await svc.list(MGR, { status: 'pending', category: 'general_support', limit: '500', from: '2026-12-01', to: '2026-12-15' });
    expect(calls.list[0].where).toEqual({
      createdAt: { gte: utc('2026-11-30T17:00:00.000Z'), lt: utc('2026-12-15T17:00:00.000Z') },
      status: { in: ['pending'] },
      category: 'general_support',
    });
    expect(calls.list[0].take).toBe(200);
  });

  it('a seller is still kept to their own requests with dates chosen', async () => {
    const { svc, calls } = helpDb();
    await svc.list({ id: 'u-sam', role: 'sales', activeRole: 'sales' } as never, { from: '2026-12-01' });
    expect(calls.list[0].where).toEqual({ createdAt: { gte: utc('2026-11-30T17:00:00.000Z') }, requesterId: 'u-sam' });
  });

  it('the counters above the list count the same days', async () => {
    const { svc, calls } = helpDb();
    await svc.dashboard(MGR, undefined, { from: '2026-12-01', to: '2026-12-15' });
    expect(calls.counts.length).toBeGreaterThan(0);
    for (const where of calls.counts) {
      expect(where.createdAt).toEqual({ gte: utc('2026-11-30T17:00:00.000Z'), lt: utc('2026-12-15T17:00:00.000Z') });
    }
  });

  it('without dates, the list and the counters are what they were', async () => {
    const { svc, calls } = helpDb();
    await svc.list(MGR, {});
    await svc.dashboard(MGR);
    expect(calls.list[0].where).toEqual({});
    for (const where of calls.counts) expect(where.createdAt).toBeUndefined();
  });

  it('a backwards range is a 400 before any query', async () => {
    const { svc, calls } = helpDb();
    await expect(svc.list(MGR, { from: '2026-12-15', to: '2026-12-01' })).rejects.toThrow(BadRequestException);
    expect(calls.list).toHaveLength(0);
  });
});

describe('marketing material requests: the day a request was made', () => {
  function materialDb() {
    const wheres: any[] = [];
    const prisma: any = {
      materialRequest: { findMany: jest.fn(async (q: any) => { wheres.push(q.where); return []; }) },
    };
    return { svc: new MaterialRequestService(prisma, {} as never, {} as never), wheres };
  }
  const admin = { userId: 'u-admin', role: 'admin' };

  it('asks the database for the days, a Bangkok day on the timestamp', async () => {
    const { svc, wheres } = materialDb();
    await svc.list(admin, { from: '2026-12-01', to: '2026-12-01' });
    expect(wheres[0]).toEqual({ createdAt: { gte: utc('2026-11-30T17:00:00.000Z'), lt: utc('2026-12-01T17:00:00.000Z') } });
  });

  it('keeps a seller to their own, dates or not', async () => {
    const { svc, wheres } = materialDb();
    await svc.list({ userId: 'u-sam', role: 'sales' }, { to: '2026-12-01' });
    expect(wheres[0]).toEqual({ createdAt: { lt: utc('2026-12-01T17:00:00.000Z') }, createdById: 'u-sam' });
  });

  it('no dates: no date condition; a bad day: a 400', async () => {
    const { svc, wheres } = materialDb();
    await svc.list(admin, {});
    expect(wheres[0]).toEqual({});
    await expect(svc.list(admin, { from: '2026-13-01' })).rejects.toThrow(BadRequestException);
  });
});

describe('agency transfers: the day a request was made', () => {
  function transferDb() {
    const wheres: any[] = [];
    const prisma: any = {
      agencyTransferRequest: { findMany: jest.fn(async (q: any) => { wheres.push(q); return []; }) },
      employee: { findFirst: jest.fn(async () => ({ id: 'emp-me' })), findMany: jest.fn(async () => []) },
      user: { findMany: jest.fn(async () => []) },
    };
    return { svc: new AgencyTransferService(prisma, { log: async () => {} } as never, { emitChange: () => {} } as never, {} as never), wheres };
  }

  it('narrows the newest 200 at the database, beside the status', async () => {
    const { svc, wheres } = transferDb();
    await svc.list(MGR, 'approved', { from: '2026-12-01', to: '2026-12-15' });
    expect(wheres[0].where).toEqual({ status: 'approved', createdAt: { gte: utc('2026-11-30T17:00:00.000Z'), lt: utc('2026-12-15T17:00:00.000Z') } });
    expect(wheres[0].take).toBe(200);
  });

  it('a seller keeps their own rule with dates chosen', async () => {
    const { svc, wheres } = transferDb();
    await svc.list({ id: 'u-sam', role: 'sales', activeRole: 'sales' } as never, '', { from: '2026-12-01' });
    expect(wheres[0].where.OR).toEqual([
      { requestedById: 'u-sam' }, { toEmployeeId: 'emp-me' }, { fromEmployeeId: 'emp-me' },
      { agency: { assignments: { some: { employeeId: 'emp-me', isActive: true } } } }, // an agency they look after (2026-12-22)
    ]);
    expect(wheres[0].where.createdAt).toEqual({ gte: utc('2026-11-30T17:00:00.000Z') });
  });

  it('no dates as before; backwards refused', async () => {
    const { svc, wheres } = transferDb();
    await svc.list(MGR, 'pending');
    expect(wheres[0].where).toEqual({ status: 'pending' });
    await expect(svc.list(MGR, '', { from: '2026-12-02', to: '2026-12-01' })).rejects.toThrow(/starts after it ends/);
  });
});

describe('promotions: running on any of the days', () => {
  it('nothing chosen adds nothing', () => {
    expect(runningOnDays()).toEqual([]);
  });

  it('starts by the last day, and has not ended before the first - or never ends', () => {
    expect(runningOnDays('2026-12-01', '2026-12-31')).toEqual([
      { OR: [{ endDate: null }, { endDate: { gte: utc('2026-12-01T00:00:00.000Z') } }] },
      { startDate: { lt: utc('2027-01-01T00:00:00.000Z') } },
    ]);
  });

  it('either end open; date columns, so the day keys themselves, not Bangkok instants', () => {
    expect(runningOnDays('2026-12-01')).toEqual([{ OR: [{ endDate: null }, { endDate: { gte: utc('2026-12-01T00:00:00.000Z') } }] }]);
    expect(runningOnDays(undefined, '2026-12-31')).toEqual([{ startDate: { lt: utc('2027-01-01T00:00:00.000Z') } }]);
  });

  it('30 February is refused, not read as 2 March', () => {
    expect(() => runningOnDays('2026-02-30')).toThrow(BadRequestException);
    expect(() => runningOnDays('2026-12-31', '2026-12-01')).toThrow(BadRequestException);
  });
});

describe('sale assessments: one seller or several, for a reviewer', () => {
  it('reads a comma list, each id once; nothing named narrows nothing', () => {
    expect(sellersWhere('u1')).toEqual({ saleOwnerId: { in: ['u1'] } });
    expect(sellersWhere('u1, u2,,u1')).toEqual({ saleOwnerId: { in: ['u1', 'u2'] } });
    expect(sellersWhere('')).toBeUndefined();
    expect(sellersWhere(undefined)).toBeUndefined();
  });
});

describe('Booking: the project and the sellers', () => {
  it('a comma list of ids', () => {
    expect(idList('a,b,,a, c ')).toEqual(['a', 'b', 'c']);
    expect(idList(undefined)).toEqual([]);
  });

  it('a project is found wherever a deal keeps it', () => {
    expect(bookingProjectWhere({ name: 'The Title', projectIds: ['p1'], unitIds: ['u1', 'u2'] })).toEqual({
      OR: [
        { projectId: { in: ['p1'] } },
        { projectName: { equals: 'The Title', mode: 'insensitive' } },
        { unitIds: { hasSome: ['u1', 'u2'] } },
        { interestedProjects: { has: 'The Title' } },
      ],
    });
    // a name with no master row and no rooms still matches the deals that typed it
    expect(bookingProjectWhere({ name: 'Other', projectIds: [], unitIds: [] }).OR).toHaveLength(2);
  });

  it('the list narrows by seller and project; without them it is what it was', () => {
    const w = bookingListWhere({ sellerIds: ['u-a', 'u-b'], project: { name: 'X', projectIds: [], unitIds: [] } });
    expect(w.saleId).toEqual({ in: ['u-a', 'u-b'] });
    expect(w.AND).toEqual([bookingProjectWhere({ name: 'X', projectIds: [], unitIds: [] })]);
    expect(bookingListWhere({ sellerIds: [] })).toEqual({ deletedAt: null, dataScope: { not: 'legacy' } });
  });

  it('the sight is added beside the project, never in its place', () => {
    const w: Record<string, unknown> = { AND: [{ a: 1 }] };
    andAlso(w, { b: 2 });
    expect(w.AND).toEqual([{ a: 1 }, { b: 2 }]);
    const empty: Record<string, unknown> = {};
    andAlso(empty, { b: 2 });
    expect(empty.AND).toEqual([{ b: 2 }]);
  });

  function bookingDb() {
    const booking = {
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    };
    const prisma: any = {
      booking,
      dealsSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      agency: { findMany: jest.fn().mockResolvedValue([]) },
      project: { findMany: jest.fn().mockResolvedValue([{ id: 'p-title' }]) },
      unit: { findMany: jest.fn().mockResolvedValue([{ id: 'unit-1' }]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      customerLead: { findMany: jest.fn().mockResolvedValue([]) },
      leadStatusHistory: { groupBy: jest.fn().mockResolvedValue([]) },
      employee: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
      team: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return { svc: new BookingService(prisma, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, {} as never, {} as never), booking, prisma };
  }

  it('the list and its chips read the project by name with its master rows and rooms, and the sellers', async () => {
    const { svc, booking, prisma } = bookingDb();
    await svc.list(MGR, { project: ' The Title ', sellers: 'u-a,u-b' });
    await svc.summary(MGR, { project: 'The Title', sellers: 'u-a,u-b' });
    expect(prisma.project.findMany.mock.calls[0][0].where).toEqual({ name: { equals: 'The Title', mode: 'insensitive' } });
    expect(prisma.unit.findMany.mock.calls[0][0].where).toEqual({ project: { equals: 'The Title', mode: 'insensitive' } });
    const listWhere = booking.findMany.mock.calls[0][0].where;
    const chipWhere = booking.groupBy.mock.calls[0][0].where;
    expect(listWhere.saleId).toEqual({ in: ['u-a', 'u-b'] });
    expect(listWhere.AND).toEqual([bookingProjectWhere({ name: 'The Title', projectIds: ['p-title'], unitIds: ['unit-1'] })]);
    expect(chipWhere).toEqual(listWhere);
  });

  it('no project asked: nothing is looked up', async () => {
    const { svc, prisma } = bookingDb();
    await svc.list(MGR, {});
    expect(prisma.unit.findMany).not.toHaveBeenCalled();
  });

  it('a seller who names another seller still reads only the deals they are on', async () => {
    const { svc, booking } = bookingDb();
    await svc.list({ id: 'u-sam', role: 'sales', activeRole: 'sales' } as never, { sellers: 'u-boss', project: 'The Title' });
    const where = booking.findMany.mock.calls[0][0].where;
    expect(where.saleId).toEqual({ in: ['u-boss'] });
    // the project's condition and the seller's own sight, both
    expect(where.AND).toHaveLength(2);
    expect(where.AND[1]).toEqual({ OR: [{ saleId: { in: ['u-sam'] } }, { closerId: { in: ['u-sam'] } }] });
  });
});

describe('Payments: each deal names its seller, for the Seller filter', () => {
  it('the seller of each deal in sight, by name; a deal with none says so', async () => {
    const prisma: any = {
      dealPaymentSchedule: {
        findMany: jest.fn(async () => [
          { id: 's1', bookingId: 'b1', amount: 100, dueDate: utc('2026-12-20T00:00:00.000Z'), cancelledAt: null, transactions: [], label: 'Down', seq: 1 },
          { id: 's2', bookingId: 'b2', amount: 50, dueDate: utc('2026-12-25T00:00:00.000Z'), cancelledAt: null, transactions: [], label: 'Down', seq: 1 },
        ]),
      },
      booking: {
        findMany: jest.fn(async () => [
          { id: 'b1', bookingNo: 'BK1', dealName: null, customerName: 'A', projectName: 'X', saleId: 'u-ann', status: 'booking' },
          { id: 'b2', bookingNo: 'BK2', dealName: null, customerName: 'B', projectName: 'Y', saleId: null, status: 'booking' },
        ]),
      },
      user: { findMany: jest.fn(async () => [{ id: 'u-ann', name: 'Ann' }]) },
    };
    const rows = await new PaymentsService(prisma, {} as never, {} as never).outstanding(MGR);
    const byId = Object.fromEntries(rows.map((r: any) => [r.dealId, r]));
    expect(byId.b1).toMatchObject({ sellerId: 'u-ann', sellerName: 'Ann', projectName: 'X' });
    expect(byId.b2).toMatchObject({ sellerId: null, sellerName: null });
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['u-ann'] } });
  });

  it('names that cannot be read leave the sellers unnamed, not the page empty', async () => {
    const prisma: any = {
      dealPaymentSchedule: { findMany: jest.fn(async () => [{ id: 's1', bookingId: 'b1', amount: 100, dueDate: null, cancelledAt: null, transactions: [], label: 'Down', seq: 1 }]) },
      booking: { findMany: jest.fn(async () => [{ id: 'b1', bookingNo: 'BK1', dealName: null, customerName: 'A', projectName: 'X', saleId: 'u-ann', status: 'booking' }]) },
      user: { findMany: jest.fn(() => { throw new Error('down'); }) },
    };
    const rows = await new PaymentsService(prisma, {} as never, {} as never).outstanding(MGR);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sellerId: 'u-ann', sellerName: null });
  });
});
