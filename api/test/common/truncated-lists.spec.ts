import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';
import { LIST_CAP } from '../../src/common/capped-list';

/**
 * A capped list has to say it was capped.
 *
 * The deal board read 2,000 rows, Closed Deals and the leads list 3,000, the deal report 5,000 —
 * and none of them said so. Two of those do not merely draw the rows, they sum them: the board's
 * headline "N deals · M units · ฿X" and every column of the report were computed from whatever
 * survived the cap and presented as the whole pipeline. The leads list worked its `total` and its
 * page count out from the capped rows too.
 *
 * These drive the services with a fake Prisma that can return more rows than the cap, and check
 * both halves: the flag is raised, and the rows handed back are still trimmed to the cap.
 */

function deals(count: number) {
  const row = (i: number) => ({
    id: `d${i}`, status: 'open', subStatus: null, unitCount: 1, dealType: 'sale',
    sellingPrice: 100, discount: 0, labels: [], interestedProjects: [], leadId: null,
    saleId: null, closerId: null, agencyId: null, projectName: 'P', bookingNo: `B${i}`,
    customerName: 'C', dealName: 'D', updatedAt: new Date(), nextFollowUpAt: null,
    probability: null, rentMonthly: null, rentMonths: null, createdById: null,
    stageChangedAt: new Date(), bookingDate: null, expireDate: null, customerPhone: null,
    isRepeat: false, customerSource: null, source: 'manual', quotaCategory: null,
  });
  return Array.from({ length: count }, (_, i) => row(i));
}

function makeDeals(rowCount: number) {
  const takes: number[] = [];
  const prisma = {
    dealStage: {
      findMany: async ({ where }: { where?: { isWon?: boolean; isLost?: boolean } } = {}) => {
        if (where?.isWon) return [{ key: 'open' }];
        if (where?.isLost) return [];
        return [{ key: 'open', label: 'Open', color: '#888', sortOrder: 1, isActive: true }];
      },
    },
    dealsSetting: { findUnique: async () => null },
    booking: {
      findMany: async ({ take }: { take?: number }) => {
        takes.push(take ?? -1);
        return deals(Math.min(rowCount, take ?? rowCount));
      },
    },
    customerLead: { findMany: async () => [] },
    employee: { findFirst: async () => null },
    user: { findMany: async () => [] },
    agency: { findMany: async () => [] },
    task: { findMany: async () => [] },
  };
  const service = new DealsService(
    prisma as never, { log: async () => {} } as never, { emitChange: () => {} } as never,
    {} as never, {} as never,
  );
  const manager = { id: 'u1', role: 'manager', activeRole: 'manager' } as never;
  return { service, manager, takes };
}

describe('the deal board', () => {
  it('asks for one row more than its cap', async () => {
    const { service, manager, takes } = makeDeals(10);
    await service.board(manager, {});
    expect(takes[0]).toBe(LIST_CAP.board + 1);
  });

  it('says nothing when the deals fit', async () => {
    const { service, manager } = makeDeals(10);
    const board = await service.board(manager, {});
    expect(board.truncated).toBe(false);
    expect(board.totals.count).toBe(10);
  });

  it('says so when they do not, and still hands back only the cap', async () => {
    // the totals are summed from these rows, so this flag is the only thing standing between a
    // reader and a pipeline figure that is quietly short
    const { service, manager } = makeDeals(LIST_CAP.board + 500);
    const board = await service.board(manager, {});
    expect(board.truncated).toBe(true);
    expect(board.cap).toBe(LIST_CAP.board);
    expect(board.totals.count).toBe(LIST_CAP.board);
  });
});

describe('Closed Deals', () => {
  it('says nothing when the deals fit', async () => {
    const { service, manager } = makeDeals(10);
    const r = await service.closedDeals(manager, {});
    expect(r.truncated).toBe(false);
  });

  it('says so when they do not', async () => {
    const { service, manager } = makeDeals(LIST_CAP.closedDeals + 1);
    const r = await service.closedDeals(manager, {});
    expect(r).toMatchObject({ truncated: true, cap: LIST_CAP.closedDeals });
  });
});

describe('the deal report', () => {
  it('says so when its source rows were cut, because every column is a sum of them', async () => {
    const { service, manager } = makeDeals(LIST_CAP.dealReport + 1);
    const r = await service.report(manager, {} as never);
    expect(r).toMatchObject({ truncated: true, cap: LIST_CAP.dealReport });
  });

  it('says nothing when they fit', async () => {
    const { service, manager } = makeDeals(3);
    const r = await service.report(manager, {} as never);
    expect(r.truncated).toBe(false);
  });
});

function makeLeads(rowCount: number) {
  const takes: number[] = [];
  const lead = (i: number) => ({
    id: `l${i}`, name: `Lead ${i}`, primaryType: 'lead', status: 'active', ownerIds: [], closerIds: [],
    tags: [], dealStages: [], nextFollowUpAt: null, lastContactedAt: null, createdAt: new Date(),
    updatedAt: new Date(), agencyId: null, agencyName: null, quotationStatus: 'none',
    salesOrderStatus: 'none', ongoingAppointments: 0, ongoingDealsClosed: 0,
  });
  const prisma = {
    customerLead: {
      findMany: async ({ take }: { take?: number }) => {
        takes.push(take ?? -1);
        return Array.from({ length: Math.min(rowCount, take ?? rowCount) }, (_, i) => lead(i));
      },
    },
    employee: { findMany: async () => [] },
    agency: { findMany: async () => [] },
    customerRecord: { groupBy: async () => [] },
  };
  const service = new CustomerLeadService(
    prisma as never, {} as never, { log: async () => {} } as never, {} as never, { emit: () => {} } as never,
  );
  return { service, takes };
}

describe('the leads list', () => {
  it('asks for one row more than its cap', async () => {
    const { service, takes } = makeLeads(10);
    await service.list({ primaryType: 'lead' });
    expect(takes[0]).toBe(LIST_CAP.leads + 1);
  });

  it('says nothing when the leads fit, and counts them all', async () => {
    const { service } = makeLeads(10);
    const r = await service.list({ primaryType: 'lead' });
    expect(r.truncated).toBe(false);
    expect(r.total).toBe(10);
  });

  it('says so when they do not — `total` and the page count come from the capped rows', async () => {
    const { service } = makeLeads(LIST_CAP.leads + 42);
    const r = await service.list({ primaryType: 'lead' });
    expect(r).toMatchObject({ truncated: true, cap: LIST_CAP.leads });
    expect(r.total).toBe(LIST_CAP.leads);
  });
});
