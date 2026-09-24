import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CommissionService } from './commission.service';

const ADMIN = { id: 'u1', name: 'Admin', role: 'admin', activeRole: 'admin' } as never;
const MANAGER = { id: 'u2', name: 'Manager', role: 'manager', activeRole: 'manager' } as never;
const SALES = { id: 'u3', name: 'Sales', role: 'sales', activeRole: 'sales' } as never;

// The worked example from the sheet: 3,500,000 − 50,000 − 100,000 = Net Price 3,350,000
const DEAL = {
  id: 'd1', bookingNo: 'SD-1', dealName: null, customerName: 'A', projectName: 'P', projectId: 'p1',
  sellingPrice: 3500000, discount: 50000, promotionValue: 100000, promotionValueItems: null,
  cashback: 60000, cashBonus: 40000, promotion: 'Cashback + bonus', commissionPct: 3,
  agencyId: 'ag1', agencyStaffId: 'st1', saleId: 'u9', closerId: 'u8', status: 'completed', soldAt: new Date(),
};

function prismaMock(over: Record<string, any> = {}) {
  const base: any = {
    booking: { findFirst: jest.fn().mockResolvedValue(DEAL), findUnique: jest.fn().mockResolvedValue(DEAL), findMany: jest.fn().mockResolvedValue([]), update: jest.fn().mockResolvedValue(DEAL) },
    agency: { findUnique: jest.fn().mockResolvedValue({ id: 'ag1', name: 'ABC Property' }) },
    agencyStaff: { findUnique: jest.fn().mockResolvedValue({ id: 'st1', name: 'John Tan' }) },
    agencyPromotion: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn().mockResolvedValue({}) },
    promotion: { update: jest.fn().mockResolvedValue({}) },
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'u9', name: 'John Smith' }) },
    dealCommission: {
      findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), count: jest.fn().mockResolvedValue(0),
    },
    dealCommissionEvent: { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]) },
  };
  return Object.assign(base, over);
}

const auditLog = jest.fn().mockResolvedValue(undefined);
const audit = { log: auditLog } as never;
const realtime = { emitChange: jest.fn() } as never;

describe('adding entries', () => {
  it('works the agency entry out as 3% of the sale price — 105,000', async () => {
    const db = prismaMock();
    db.dealCommission.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'c1', ...data }));
    const svc = new CommissionService(db, audit, realtime);

    await svc.addEntries(ADMIN, 'd1', {
      entries: [{ recipientType: 'agency', recipientId: 'ag1', recipientName: 'ABC Property', basisType: 'sale_price', ratePct: 3 }],
    });

    const data = db.dealCommission.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ basisAmount: 3500000, amount: 105000 });
    // nothing sets a status — the entry takes the table's default, Calculated
    expect(data.status).toBeUndefined();
  });

  it('works the seller entry out as 1% of the net price — 33,500', async () => {
    const db = prismaMock();
    db.dealCommission.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'c2', ...data }));
    const svc = new CommissionService(db, audit, realtime);

    await svc.addEntries(ADMIN, 'd1', {
      entries: [{ recipientType: 'seller', recipientId: 'u9', recipientName: 'John Smith', basisType: 'net_price', ratePct: 1 }],
    });

    expect(db.dealCommission.create.mock.calls[0][0].data).toMatchObject({ basisAmount: 3350000, amount: 33500 });
  });

  it('runs the agent percentage on the agency commission — 20% of 105,000 = 21,000', async () => {
    const db = prismaMock();
    db.dealCommission.findFirst.mockResolvedValue({ id: 'c1', amount: 105000 });
    db.dealCommission.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'c4', ...data }));
    const svc = new CommissionService(db, audit, realtime);

    await svc.addEntries(ADMIN, 'd1', {
      entries: [{ recipientType: 'agent', recipientId: 'st1', recipientName: 'John Tan', basisType: 'agency_commission', ratePct: 20 }],
    });

    const data = db.dealCommission.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ basisAmount: 105000, amount: 21000, parentId: 'c1' });
  });

  it('refuses an agent percentage when there is no agency commission to run it on', async () => {
    const db = prismaMock();
    const svc = new CommissionService(db, audit, realtime);
    await expect(svc.addEntries(ADMIN, 'd1', {
      entries: [{ recipientType: 'agent', recipientName: 'John Tan', basisType: 'agency_commission', ratePct: 20 }],
    })).rejects.toThrow(/no agency commission/);
  });

  it('refuses an entry with neither a rate nor an amount', async () => {
    const db = prismaMock();
    const svc = new CommissionService(db, audit, realtime);
    await expect(svc.addEntries(ADMIN, 'd1', { entries: [{ recipientName: 'X', basisType: 'net_price' }] }))
      .rejects.toThrow(BadRequestException);
  });

  it('is not something Sales can do', async () => {
    const svc = new CommissionService(prismaMock(), audit, realtime);
    await expect(svc.addEntries(SALES, 'd1', { entries: [] })).rejects.toThrow(ForbiddenException);
  });
});

describe('a price change', () => {
  const entries = [
    { id: 'c1', bookingId: 'd1', recipientType: 'agency', basisType: 'sale_price', ratePct: 3, fixedAmount: null, amount: 105000, basisAmount: 3500000, status: 'calculated', isAdjustment: false },
    { id: 'c2', bookingId: 'd1', recipientType: 'seller', basisType: 'net_price', ratePct: 1, fixedAmount: null, amount: 33500, basisAmount: 3350000, status: 'approved', isAdjustment: false },
  ];

  it('recalculates the unapproved entry and leaves the approved one exactly where it was', async () => {
    const db = prismaMock();
    db.booking.findUnique.mockResolvedValue({ sellingPrice: 3600000, discount: 50000, promotionValue: 100000 });
    db.dealCommission.findMany.mockResolvedValue(entries);
    db.dealCommission.update.mockResolvedValue({});
    const svc = new CommissionService(db, audit, realtime);

    const changed = await svc.recalculate('d1', ADMIN, 'Sale price changed');

    expect(changed).toBe(1);
    expect(db.dealCommission.update).toHaveBeenCalledTimes(1);
    expect(db.dealCommission.update.mock.calls[0][0]).toMatchObject({ where: { id: 'c1' } });
    expect(db.dealCommission.update.mock.calls[0][0].data).toMatchObject({ amount: 108000 });
  });

  it('writes an event and an audit entry for every figure it moves', async () => {
    const db = prismaMock();
    db.booking.findUnique.mockResolvedValue({ sellingPrice: 3600000, discount: 50000, promotionValue: 100000 });
    db.dealCommission.findMany.mockResolvedValue([entries[0]]);
    db.dealCommission.update.mockResolvedValue({});
    const svc = new CommissionService(db, audit, realtime);

    await svc.recalculate('d1', ADMIN, 'Sale price changed');

    expect(db.dealCommissionEvent.create.mock.calls[0][0].data).toMatchObject({
      action: 'recalculated', oldAmount: 105000, newAmount: 108000,
    });
    expect(auditLog).toHaveBeenCalled();
  });
});

describe('the approval chain', () => {
  const entry = { id: 'c1', bookingId: 'd1', status: 'pending_approval', amount: 105000, recipientName: 'ABC Property' };

  it('lets an administrator approve, and records who and when', async () => {
    const db = prismaMock();
    db.dealCommission.findUnique.mockResolvedValue(entry);
    db.dealCommission.update.mockResolvedValue({ ...entry, status: 'approved' });
    const svc = new CommissionService(db, audit, realtime);

    await svc.act(ADMIN, 'c1', 'approve', {});

    expect(db.dealCommission.update.mock.calls[0][0].data).toMatchObject({ status: 'approved', approvedById: 'u1' });
  });

  it('lets a manager approve too, and still refuses Sales', async () => {
    const db = prismaMock();
    db.dealCommission.findUnique.mockResolvedValue(entry);
    db.dealCommission.update.mockResolvedValue({ ...entry, status: 'approved' });
    db.booking.findFirst.mockResolvedValue(DEAL);
    await new CommissionService(db, audit, realtime).act(MANAGER, 'c1', 'approve', {});
    expect(db.dealCommission.update.mock.calls[0][0].data).toMatchObject({ status: 'approved', approvedById: 'u2' });

    const db2 = prismaMock();
    db2.dealCommission.findUnique.mockResolvedValue(entry);
    await expect(new CommissionService(db2, audit, realtime).act(SALES, 'c1', 'approve', {}))
      .rejects.toThrow(/Only a manager or an administrator/);
  });

  it('refuses a rejection with no reason', async () => {
    const db = prismaMock();
    db.dealCommission.findUnique.mockResolvedValue(entry);
    const svc = new CommissionService(db, audit, realtime);
    await expect(svc.act(ADMIN, 'c1', 'reject', {})).rejects.toThrow(/reason/);
  });

  it('refuses any edit once the entry is approved, and points at the adjustment', async () => {
    const db = prismaMock();
    db.dealCommission.findUnique.mockResolvedValue({ ...entry, status: 'approved' });
    const svc = new CommissionService(db, audit, realtime);
    await expect(svc.updateEntry(ADMIN, 'c1', { ratePct: 5 })).rejects.toThrow(/adjustment/);
  });
});

describe('correcting a committed entry', () => {
  it('adds a new entry carrying the difference and never touches the original', async () => {
    const db = prismaMock();
    db.dealCommission.findUnique.mockResolvedValue({
      id: 'c1', bookingId: 'd1', recipientType: 'agency', recipientId: 'ag1', recipientName: 'ABC Property',
      status: 'approved', amount: 105000,
    });
    db.dealCommission.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'c9', ...data }));
    const svc = new CommissionService(db, audit, realtime);

    await svc.adjust(ADMIN, 'c1', { newAmount: 108000, reason: 'unit upgraded after approval' });

    expect(db.dealCommission.create.mock.calls[0][0].data).toMatchObject({
      isAdjustment: true, adjustmentOfId: 'c1', amount: 3000,
    });
    expect(db.dealCommission.update).not.toHaveBeenCalled();
  });

  it('refuses an adjustment without a reason, and one that changes nothing', async () => {
    const db = prismaMock();
    db.dealCommission.findUnique.mockResolvedValue({ id: 'c1', bookingId: 'd1', status: 'approved', amount: 105000, recipientName: 'X' });
    const svc = new CommissionService(db, audit, realtime);
    await expect(svc.adjust(ADMIN, 'c1', { newAmount: 108000 })).rejects.toThrow(/reason/);
    await expect(svc.adjust(ADMIN, 'c1', { newAmount: 105000, reason: 'no change' })).rejects.toThrow(/changes nothing/);
  });
});

describe('the promotion value snapshot', () => {
  it('saves only the lines that reduce the basis, and records the answers on the promotion master', async () => {
    const db = prismaMock();
    const svc = new CommissionService(db, audit, realtime);

    const out = await svc.savePromotionValue(ADMIN, 'd1', {
      items: [
        { source: 'deal.cashback', label: 'Cashback', amount: 60000, reducesBasis: true },
        { source: 'deal.cash_bonus', label: 'Cash bonus', amount: 40000, reducesBasis: true },
        { source: 'agency_promotion:p1', label: 'Extra commission', amount: 30000, reducesBasis: false, promotionId: 'p1', promotionType: 'additional_commission' },
        { source: 'agency_promotion:p2', label: 'Marketing support', amount: 25000, reducesBasis: null, promotionId: 'p2', promotionType: 'marketing_support' },
      ],
    });

    expect(out.promotionValue).toBe(100000);
    expect(out.undecided).toBe(1);
    expect(db.booking.update.mock.calls[0][0].data.promotionValue).toBe(100000);
    // the decided answer is written back to the master; the undecided one is not invented
    expect(db.agencyPromotion.update).toHaveBeenCalledTimes(1);
    expect(db.agencyPromotion.update.mock.calls[0][0]).toMatchObject({ where: { id: 'p1' }, data: { reducesCommissionBasis: false } });
  });

  it('is the only thing that moves promotion_value — Sales cannot', async () => {
    const svc = new CommissionService(prismaMock(), audit, realtime);
    await expect(svc.savePromotionValue(SALES, 'd1', { items: [{ source: 'manual', amount: 1, reducesBasis: true }] }))
      .rejects.toThrow(ForbiddenException);
  });
});

describe('when a deal becomes a Sold Deal', () => {
  it('creates the agency entry from the rate already on the deal, and its Cash Bonus on top, in Draft', async () => {
    const db = prismaMock();
    db.dealCommission.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'c1', ...data }));
    const svc = new CommissionService(db, audit, realtime);

    const made = await svc.onDealSold('d1', ADMIN);

    expect(made).toBe(2);
    // owner, 2026-09-24: on the Net Price — 3,500,000 − 50,000 − 100,000 = 3,350,000 × 3% = 100,500
    expect(db.dealCommission.create.mock.calls[0][0].data).toMatchObject({
      recipientType: 'agency', basisType: 'net_price', basisAmount: 3350000, ratePct: 3, amount: 100500,
    });
    expect(db.dealCommission.create.mock.calls[1][0].data).toMatchObject({
      recipientType: 'agency', lineKind: 'cash_bonus', fixedAmount: 40000, amount: 40000, basisType: 'custom',
    });
    // nothing advances on its own — the entry is left where a person must move it
    expect(db.dealCommission.create.mock.calls[0][0].data.status).toBeUndefined();
  });

  it('creates nothing twice; without a rate only the Cash Bonus; with neither, nothing', async () => {
    const db = prismaMock();
    db.dealCommission.count.mockResolvedValue(1);
    expect(await new CommissionService(db, audit, realtime).onDealSold('d1', ADMIN)).toBe(0);

    const db2 = prismaMock();
    db2.booking.findFirst.mockResolvedValue({ ...DEAL, commissionPct: null });
    db2.dealCommission.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'c2', ...data }));
    expect(await new CommissionService(db2, audit, realtime).onDealSold('d1', ADMIN)).toBe(1);
    expect(db2.dealCommission.create.mock.calls[0][0].data.lineKind).toBe('cash_bonus');

    const db3 = prismaMock();
    db3.booking.findFirst.mockResolvedValue({ ...DEAL, commissionPct: null, cashBonus: 0 });
    expect(await new CommissionService(db3, audit, realtime).onDealSold('d1', ADMIN)).toBe(0);
    expect(db3.dealCommission.create).not.toHaveBeenCalled();
  });
});

describe('the commission list', () => {
  it('leaves out entries whose deal is deleted or a legacy import', async () => {
    const db = prismaMock();
    db.dealCommission.findMany.mockResolvedValue([
      { id: 'c1', bookingId: 'live', amount: 105000, status: 'approved', recipientName: 'ABC' },
      { id: 'c2', bookingId: 'deleted', amount: 999999, status: 'approved', recipientName: 'Ghost' },
    ]);
    db.booking.findMany.mockResolvedValue([{ id: 'live', bookingNo: 'SD-1', dealName: null, customerName: 'A', projectName: 'P', sellingPrice: 1 }]);
    const svc = new CommissionService(db, audit, realtime);

    const out = await svc.list(ADMIN, {});

    expect(out.rows.map((r: any) => r.id)).toEqual(['c1']);
    expect(out.totals.total).toBe(105000);
    expect(db.booking.findMany.mock.calls[0][0].where).toMatchObject({ deletedAt: null, dataScope: { not: 'legacy' } });
  });

  it('is for managers and administrators — a salesperson is told where to look instead', async () => {
    const svc = new CommissionService(prismaMock(), audit, realtime);
    await expect(svc.list(SALES, {})).rejects.toThrow(/your own deals/);
  });

  it('is closed to agency accounts entirely', async () => {
    const svc = new CommissionService(prismaMock(), audit, realtime);
    const agencyUser = { id: 'u9', name: 'Agency', role: 'agency_user', activeRole: 'agency_user' } as never;
    await expect(svc.list(agencyUser, {})).rejects.toThrow(/agency accounts/);
  });
});
