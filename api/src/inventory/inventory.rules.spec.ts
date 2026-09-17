import { resolveMove, resolveTransfer, totalOnHand, isStockTxnType } from './inventory.rules';

/**
 * QA — every state path of the inventory workflow, including the error paths the
 * brief calls out ("transfer more than on hand -> rejected, not negative").
 * Pure functions, no database.
 */
describe('inventory rules — resolveMove', () => {
  it('receive adds to the balance', () => {
    expect(resolveMove({ type: 'receive', qty: 100, currentBalance: 50 }))
      .toMatchObject({ ok: true, delta: 100, balanceAfter: 150 });
  });

  it('issue subtracts from the balance', () => {
    expect(resolveMove({ type: 'issue', qty: 20, currentBalance: 50 }))
      .toMatchObject({ ok: true, delta: -20, balanceAfter: 30 });
  });

  it('return adds back', () => {
    expect(resolveMove({ type: 'return', qty: 5, currentBalance: 10 }))
      .toMatchObject({ ok: true, delta: 5, balanceAfter: 15 });
  });

  it('issuing more than on hand is rejected, not driven negative', () => {
    const r = resolveMove({ type: 'issue', qty: 80, currentBalance: 50 });
    expect(r.ok).toBe(false);
    expect(r.balanceAfter).toBe(50); // unchanged
    expect(r.error).toMatch(/Not enough stock/);
  });

  it('adjustment takes a signed value and may reduce', () => {
    expect(resolveMove({ type: 'adjustment', qty: -3, currentBalance: 10 }))
      .toMatchObject({ ok: true, delta: -3, balanceAfter: 7 });
  });

  it('adjustment cannot push below zero', () => {
    expect(resolveMove({ type: 'adjustment', qty: -20, currentBalance: 10 }).ok).toBe(false);
  });

  it('adjustment of zero is rejected', () => {
    expect(resolveMove({ type: 'adjustment', qty: 0, currentBalance: 10 }).ok).toBe(false);
  });

  it('non-adjustment quantity must be positive', () => {
    expect(resolveMove({ type: 'receive', qty: 0, currentBalance: 0 }).ok).toBe(false);
    expect(resolveMove({ type: 'issue', qty: -5, currentBalance: 50 }).ok).toBe(false);
  });

  it('fractional quantity is rejected', () => {
    expect(resolveMove({ type: 'receive', qty: 1.5, currentBalance: 0 }).ok).toBe(false);
  });

  it('unknown transaction type is rejected', () => {
    expect(resolveMove({ type: 'magic' as never, qty: 1, currentBalance: 0 }).ok).toBe(false);
  });
});

describe('inventory rules — resolveTransfer', () => {
  it('produces two legs: out of source, into destination', () => {
    const r = resolveTransfer({ qty: 30, sourceBalance: 100, sourceLocationId: 'A', destLocationId: 'B' }, 5);
    expect(r.ok).toBe(true);
    expect(r.legs).toEqual([
      { locationId: 'A', delta: -30, balanceAfter: 70 },
      { locationId: 'B', delta: 30, balanceAfter: 35 },
    ]);
  });

  it('transferring more than the source holds is rejected', () => {
    const r = resolveTransfer({ qty: 200, sourceBalance: 100, sourceLocationId: 'A', destLocationId: 'B' });
    expect(r.ok).toBe(false);
    expect(r.legs).toBeUndefined();
    expect(r.error).toMatch(/Not enough stock at the source/);
  });

  it('transfer to the same location is rejected', () => {
    expect(resolveTransfer({ qty: 10, sourceBalance: 100, sourceLocationId: 'A', destLocationId: 'A' }).ok).toBe(false);
  });

  it('non-positive transfer is rejected', () => {
    expect(resolveTransfer({ qty: 0, sourceBalance: 100, sourceLocationId: 'A', destLocationId: 'B' }).ok).toBe(false);
  });

  it('legs net to zero — a transfer never creates or destroys stock', () => {
    const r = resolveTransfer({ qty: 40, sourceBalance: 100, sourceLocationId: 'A', destLocationId: 'B' }, 0);
    const net = r.legs!.reduce((s, l) => s + l.delta, 0);
    expect(net).toBe(0);
  });
});

describe('inventory rules — totals & guards', () => {
  it('totalOnHand sums every location', () => {
    expect(totalOnHand([{ qty: 500 }, { qty: 100 }, { qty: 50 }])).toBe(650);
  });
  it('isStockTxnType guards the six known types', () => {
    for (const t of ['receive', 'issue', 'transfer', 'adjustment', 'distribution', 'return']) {
      expect(isStockTxnType(t)).toBe(true);
    }
    expect(isStockTxnType('nope')).toBe(false);
  });
});
