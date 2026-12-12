import { CommissionService } from './commission.service';
import { actionError, adjustError, allowedActions, canRoleFor, snapshotIsStale } from './commission.rules';

// Commission PR 3 (owner, 2026-09-24): Cash Bonus to the agency on top · staff rows no longer suggested ·
// a submitted entry is locked (changes are adjustments) · closers approve the agency's lines.

const DEAL = {
  id: 'd1', bookingNo: 'SD-1', dealName: null, customerName: 'A', projectName: 'P', projectId: 'p1',
  sellingPrice: 3500000, discount: 50000, promotionValue: 100000, promotionValueItems: null,
  cashback: 60000, cashBonus: 40000, promotion: null, commissionPct: 8,
  agencyId: 'ag1', agencyStaffId: 'st1', saleId: 'u9', closerId: 'u8', status: 'completed', soldAt: new Date(),
};

function db(over: { deal?: any; entries?: any[] } = {}) {
  return {
    booking: { findFirst: jest.fn().mockResolvedValue(over.deal ?? DEAL) },
    agency: { findUnique: jest.fn().mockResolvedValue({ id: 'ag1', name: 'ABC Property' }) },
    agencyStaff: { findUnique: jest.fn().mockResolvedValue({ id: 'st1', name: 'John Tan' }) },
    agencyPromotion: { findMany: jest.fn().mockResolvedValue([]) },
    customerLead: { findMany: jest.fn().mockResolvedValue([]) }, // deal visibility for non-managers
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'u9', name: 'Staff' }) },
    dealCommission: {
      findMany: jest.fn().mockResolvedValue(over.entries ?? []),
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn(),
      create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'new', ...data })),
      update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'x', ...data })),
      count: jest.fn().mockResolvedValue(0),
    },
    dealCommissionEvent: { create: jest.fn().mockResolvedValue({}) },
  } as any;
}
const audit = { log: jest.fn().mockResolvedValue(undefined) } as never;
const realtime = { emitChange: jest.fn() } as never;
const user = (role: string) => ({ id: 'u1', name: 'X', role, activeRole: role }) as never;
const entry = (over: Record<string, unknown> = {}) => ({
  id: 'e1', bookingId: 'd1', recipientType: 'agency', recipientId: 'ag1', recipientName: 'ABC Property',
  basisType: 'custom', basisAmount: 40000, ratePct: null, fixedAmount: 40000, amount: 40000, status: 'calculated',
  isAdjustment: false, lineKind: 'cash_bonus', note: null, ...over,
});

describe('the agency commission basis (owner, 2026-09-24)', () => {
  it('is the Net Price, not the Sale Price', async () => {
    const rows = await new CommissionService(db(), audit, realtime).suggestions('d1');
    expect(rows[0]).toMatchObject({ recipientType: 'agency', lineKind: 'commission', basisType: 'net_price' });
  });
});

describe('suggestions', () => {
  it('no seller or closer row any more; the agency commission, its Cash Bonus, and the agency salesperson', async () => {
    const rows = await new CommissionService(db(), audit, realtime).suggestions('d1');
    expect(rows.map((r: any) => `${r.recipientType}:${r.lineKind}`)).toEqual(['agency:commission', 'agency:cash_bonus', 'agent:commission']);
    expect(rows[0]).toMatchObject({ ratePct: 8 });
    expect(rows[1]).toMatchObject({ basisType: 'custom', fixedAmount: 40000, ratePct: null });
  });

  it('a line already on the deal is not suggested again — but a cancelled one does not count', async () => {
    const d = db();
    d.dealCommission.findMany.mockResolvedValue([{ recipientType: 'agency', recipientId: 'ag1', lineKind: 'cash_bonus' }]);
    const rows = await new CommissionService(d, audit, realtime).suggestions('d1');
    expect(rows.map((r: any) => r.lineKind)).toEqual(['commission', 'commission']);
    expect(d.dealCommission.findMany.mock.calls[0][0].where.status).toEqual({ notIn: ['cancelled', 'rejected', 'reversed'] });
  });

  it('no Cash Bonus on the deal → no bonus row', async () => {
    const rows = await new CommissionService(db({ deal: { ...DEAL, cashBonus: 0 } }), audit, realtime).suggestions('d1');
    expect(rows.some((r: any) => r.lineKind === 'cash_bonus')).toBe(false);
  });
});

describe('the Cash Bonus line', () => {
  it('is a fixed amount to the agency; a rate or a basis sent with it is ignored', async () => {
    const d = db();
    await new CommissionService(d, audit, realtime).addEntries(user('manager'), 'd1', {
      entries: [{ recipientType: 'agency', recipientId: 'ag1', recipientName: 'ABC Property', lineKind: 'cash_bonus', fixedAmount: 40000, ratePct: 5, basisType: 'sale_price' }],
    });
    expect(d.dealCommission.create.mock.calls[0][0].data).toMatchObject({ lineKind: 'cash_bonus', basisType: 'custom', ratePct: null, amount: 40000 });
  });

  it('only the agency receives it', async () => {
    await expect(new CommissionService(db(), audit, realtime).addEntries(user('manager'), 'd1', {
      entries: [{ recipientType: 'seller', recipientName: 'S', lineKind: 'cash_bonus', fixedAmount: 1 }],
    })).rejects.toThrow(/paid to the agency/);
  });

  it("an agent's percentage runs on the agency COMMISSION, never on its Cash Bonus", async () => {
    const d = db();
    await (new CommissionService(d, audit, realtime) as any).agencyEntryAmount('d1');
    expect(d.dealCommission.findFirst.mock.calls[0][0].where).toMatchObject({ lineKind: 'commission', isAdjustment: false });
  });

  it('is no longer part of the promotion breakdown', async () => {
    const ctx = await new CommissionService(db(), audit, realtime).promotionContext('d1');
    expect(ctx.preview.items.map((i: any) => i.source)).toEqual(['deal.cashback']);
    expect(snapshotIsStale([{ source: 'deal.cashback', amount: 60000 } as any], { cashback: 60000, cashBonus: 99999 })).toBe(false);
  });

  describe('when the Cash Bonus on the deal changes', () => {
    it('a Draft line follows it', async () => {
      const d = db({ deal: { ...DEAL, cashBonus: 50000 }, entries: [entry()] });
      expect(await new CommissionService(d, audit, realtime).syncCashBonus('d1', user('sales'))).toBe('updated');
      expect(d.dealCommission.update.mock.calls[0][0].data).toEqual({ fixedAmount: 50000, basisAmount: 50000, amount: 50000 });
    });

    it('set to zero → the Draft line is cancelled, not deleted', async () => {
      const d = db({ deal: { ...DEAL, cashBonus: 0 }, entries: [entry()] });
      expect(await new CommissionService(d, audit, realtime).syncCashBonus('d1', null)).toBe('cancelled');
      expect(d.dealCommission.update.mock.calls[0][0].data).toEqual({ status: 'cancelled' });
    });

    it('a submitted line is locked — left alone, and the panel shows the difference', async () => {
      const d = db({ deal: { ...DEAL, cashBonus: 50000 }, entries: [entry({ status: 'pending_approval' })] });
      const svc = new CommissionService(d, audit, realtime);
      expect(await svc.syncCashBonus('d1', null)).toBe('locked');
      expect(d.dealCommission.update).not.toHaveBeenCalled();
      const view = await svc.deal('d1', user('manager'));
      expect(view.cashBonus).toEqual({ onDeal: 50000, onLines: 40000, mismatch: true });
    });

    it('a sold deal without a bonus line gets one; a deal with no entries yet waits for Sold', async () => {
      const d = db({ deal: { ...DEAL, cashBonus: 50000 }, entries: [entry({ lineKind: 'commission', status: 'approved' })] });
      expect(await new CommissionService(d, audit, realtime).syncCashBonus('d1', null)).toBe('created');
      expect(d.dealCommission.create.mock.calls[0][0].data).toMatchObject({ lineKind: 'cash_bonus', amount: 50000 });
      expect(await new CommissionService(db({ entries: [] }), audit, realtime).syncCashBonus('d1', null)).toBe('none');
    });
  });
});

describe('locked once submitted — changes are adjustments', () => {
  it('an adjustment is for a locked entry; a Draft is edited; money not owed is not adjusted', () => {
    expect(adjustError({ status: 'pending_approval' }, 'manager')).toBeNull();
    expect(adjustError({ status: 'approved' }, 'admin')).toBeNull();
    expect(adjustError({ status: 'calculated' }, 'manager')).toMatch(/still a Draft/);
    expect(adjustError({ status: 'cancelled' }, 'manager')).toMatch(/not owed/);
    expect(adjustError({ status: 'approved', isAdjustment: true }, 'manager')).toMatch(/original entry/);
    expect(adjustError({ status: 'approved' }, 'sales')).toMatch(/manager or an administrator/);
  });

  it('a manager can now issue one (it used to say administrator only); it keeps the line kind and starts as a Draft', async () => {
    const d = db();
    d.dealCommission.findUnique.mockResolvedValue(entry({ status: 'approved' }));
    await new CommissionService(d, audit, realtime).adjust(user('manager'), 'e1', { newAmount: 45000, reason: 'Bonus raised to 45,000' });
    expect(d.dealCommission.create.mock.calls[0][0].data).toMatchObject({
      isAdjustment: true, adjustmentOfId: 'e1', lineKind: 'cash_bonus', amount: 5000, status: 'calculated', note: 'Bonus raised to 45,000',
    });
  });

  it('editing a submitted entry is refused', async () => {
    const d = db();
    d.dealCommission.findUnique.mockResolvedValue(entry({ lineKind: 'commission', status: 'pending_approval' }));
    await expect(new CommissionService(d, audit, realtime).updateEntry(user('admin'), 'e1', { ratePct: 9 }))
      .rejects.toThrow(/only a Draft can be edited/);
  });
});

describe('closers approve the agency lines', () => {
  it('approve / reject on agency and agency-salesperson lines; nothing else', () => {
    expect(canRoleFor('approve', 'closer', 'agency')).toBe(true);
    expect(canRoleFor('reject', 'closer', 'agent')).toBe(true);
    expect(canRoleFor('approve', 'closer', 'seller')).toBe(false);
    expect(canRoleFor('approve', 'closer', 'closer')).toBe(false);
    expect(canRoleFor('pay', 'closer', 'agency')).toBe(false);
    expect(canRoleFor('submit', 'closer', 'agency')).toBe(false);
  });

  it('the refusal says why', () => {
    expect(actionError('approve', { status: 'pending_approval', recipientType: 'closer' }, { role: 'closer' }))
      .toMatch(/only the agency and agency-salesperson lines/);
    expect(actionError('approve', { status: 'pending_approval', recipientType: 'agency' }, { role: 'closer' })).toBeNull();
  });

  it('the panel is told exactly what each person may do to each entry', async () => {
    // the closer is this deal's closer: a deal's commission opens for the people on it (the deals
    // board's rule since 2026-12-10 - deals/deal-sight.ts through common/deal-visibility.ts, which now
    // reads who is on the deal instead of handing the query a clause this mock ignored)
    const d = db({ deal: { ...DEAL, closerId: 'u1' }, entries: [
      entry({ id: 'a', lineKind: 'commission', status: 'pending_approval' }),
      entry({ id: 'b', recipientType: 'seller', lineKind: 'commission', status: 'pending_approval' }),
    ] });
    const view = await new CommissionService(d, audit, realtime).deal('d1', user('closer'));
    expect(view.entries[0].actions).toEqual(['approve', 'reject']);
    expect(view.entries[1].actions).toEqual([]);
    expect(view.entries[0].canEdit).toBe(false);
    expect(view.permissions.canAdd).toBe(false);
    expect(allowedActions({ status: 'calculated', recipientType: 'agency' }, 'manager')).toEqual(['submit', 'hold', 'cancel']);
  });
});
