import {
  actionError,
  basisAmount,
  buildPromotionBreakdown,
  editError,
  entryAmount,
  isRecalculable,
  netPrice,
  reducesBasisForType,
  snapshotIsStale,
  totals,
} from './commission.rules';

// The worked example from the Commission sheet, used throughout:
// Sale Price 3,500,000 − discount 50,000 − promotion value 100,000 = Net Price 3,350,000
const DEAL = { sellingPrice: 3500000, discount: 50000, promotionValue: 100000 };

describe('the basis — the arithmetic the sheet locks down', () => {
  it('Net Price = Sale Price − Discount − Promotion value, with no tax taken out', () => {
    expect(netPrice(DEAL)).toBe(3350000);
  });

  it('gives the agency 105,000 at 3% of Sale Price', () => {
    const basis = basisAmount('sale_price', { deal: DEAL });
    expect(basis).toBe(3500000);
    expect(entryAmount({ basisAmount: basis, ratePct: 3 })).toBe(105000);
  });

  it('gives the seller and the closer 33,500 each at 1% of Net Price', () => {
    const basis = basisAmount('net_price', { deal: DEAL });
    expect(entryAmount({ basisAmount: basis, ratePct: 1 })).toBe(33500);
  });

  it('gives the agent 21,000 at 20% of the agency commission', () => {
    const basis = basisAmount('agency_commission', { deal: DEAL, agencyCommission: 105000 });
    expect(entryAmount({ basisAmount: basis, ratePct: 20 })).toBe(21000);
  });

  it('treats a null promotion value as 0 — never as "skip the deal"', () => {
    const deal = { sellingPrice: 3500000, discount: 50000, promotionValue: null };
    expect(netPrice(deal)).toBe(3450000);
    expect(entryAmount({ basisAmount: netPrice(deal), ratePct: 1 })).toBe(34500);
  });

  it('never returns a negative basis', () => {
    expect(netPrice({ sellingPrice: 100, discount: 500, promotionValue: 0 })).toBe(0);
  });

  it('rounds per entry, then sums — not the other way round', () => {
    const basis = 3333333.33;
    const a = entryAmount({ basisAmount: basis, ratePct: 1.5 });
    const b = entryAmount({ basisAmount: basis, ratePct: 0.75 });
    expect(a).toBe(50000);
    expect(b).toBe(25000);
    expect(totals([{ amount: a, status: 'calculated' }, { amount: b, status: 'calculated' }]).total).toBe(75000);
  });

  it('takes a fixed amount as it is, ignoring the rate', () => {
    expect(entryAmount({ basisAmount: 3500000, ratePct: 3, fixedAmount: 20000 })).toBe(20000);
  });
});

describe('promotion value is a breakdown, not one number', () => {
  const lines = [
    { source: 'deal.cashback', label: 'Cashback', amount: 60000, reducesBasis: true },
    { source: 'deal.cash_bonus', label: 'Cash bonus', amount: 40000, reducesBasis: true },
    { source: 'agency_promotion:p1', label: 'Extra commission', amount: 30000, reducesBasis: false, promotionType: 'additional_commission' },
  ];

  it('adds up only the lines that reduce the basis — 60,000 + 40,000 = 100,000', () => {
    const b = buildPromotionBreakdown(lines);
    expect(b.total).toBe(100000);
    expect(b.items.filter((i) => i.included).map((i) => i.label)).toEqual(['Cashback', 'Cash bonus']);
  });

  it('excludes an additional-commission promotion and says why', () => {
    const b = buildPromotionBreakdown(lines);
    const extra = b.items.find((i) => i.promotionType === 'additional_commission')!;
    expect(extra.included).toBe(false);
    expect(extra.reason).toMatch(/twice/);
  });

  it('excludes an undecided line and flags it, rather than assuming false', () => {
    const b = buildPromotionBreakdown([
      ...lines,
      { source: 'agency_promotion:p2', label: 'Marketing support', amount: 25000, reducesBasis: null, promotionType: 'marketing_support' },
    ]);
    expect(b.total).toBe(100000);
    expect(b.undecided.map((i) => i.label)).toEqual(['Marketing support']);
    expect(b.undecided[0].reason).toMatch(/Nobody has decided/);
  });

  it('seeds the flag from the promotion type (owner, 2026-09-24); only Custom is asked each time', () => {
    expect(reducesBasisForType('cash_back')).toBe(true);
    // a Cash Bonus is paid to the agency on top of its commission — not a price cut
    expect(reducesBasisForType('cash_bonus')).toBe(false);
    expect(reducesBasisForType('additional_commission')).toBe(false);
    expect(reducesBasisForType('fixed_commission')).toBe(false);
    expect(reducesBasisForType('marketing_support')).toBe(false);
    expect(reducesBasisForType('special_unit')).toBe(false);
    expect(reducesBasisForType('custom')).toBeNull();
    expect(reducesBasisForType(null)).toBeNull();
  });

  it('notices when the deal has moved away from the stored snapshot', () => {
    const b = buildPromotionBreakdown(lines);
    expect(snapshotIsStale(b.items, { cashback: 60000, cashBonus: 40000 })).toBe(false);
    expect(snapshotIsStale(b.items, { cashback: 80000, cashBonus: 40000 })).toBe(true);
  });
});

describe('the workflow', () => {
  const manager = { role: 'manager' };
  const admin = { role: 'admin' };
  const sales = { role: 'sales' };

  it('lets a manager submit AND approve — managers and above, as the owner decided', () => {
    expect(actionError('submit', { status: 'calculated' }, manager)).toBeNull();
    expect(actionError('approve', { status: 'pending_approval' }, manager)).toBeNull();
    expect(actionError('approve', { status: 'pending_approval' }, admin)).toBeNull();
    expect(actionError('pay', { status: 'ready_for_payment' }, manager)).toBeNull();
  });

  it('lets nobody in Sales change anything', () => {
    expect(actionError('submit', { status: 'calculated' }, sales)).toMatch(/Only a manager or an administrator/);
    expect(editError({ status: 'calculated' }, 'sales')).toMatch(/Only a manager or an administrator/);
  });

  it('refuses an impossible jump and says what the entry is', () => {
    expect(actionError('pay', { status: 'calculated' }, admin)).toMatch(/Draft entry cannot become Paid/);
  });

  it('demands a reason for anything that loses or moves money', () => {
    expect(actionError('reject', { status: 'pending_approval' }, admin)).toMatch(/reason/);
    expect(actionError('reject', { status: 'pending_approval' }, { ...admin, reason: 'rate disputed' })).toBeNull();
    expect(actionError('reverse', { status: 'paid' }, { ...admin, reason: 'deal cancelled' })).toBeNull();
  });

  it('only a Draft can be edited — once submitted it is locked (owner, 2026-09-24)', () => {
    expect(editError({ status: 'approved' }, 'admin')).toMatch(/Issue an adjustment instead/);
    expect(editError({ status: 'pending_approval' }, 'manager')).toMatch(/only a Draft can be edited/);
    expect(editError({ status: 'calculated' }, 'manager')).toBeNull();
  });

  it('recalculates Draft entries only', () => {
    expect(isRecalculable('calculated')).toBe(true);
    expect(isRecalculable('pending_approval')).toBe(false);
    expect(isRecalculable('approved')).toBe(false);
    expect(isRecalculable('paid')).toBe(false);
  });
});

describe('the totals on the sheet', () => {
  const entries = [
    { amount: 105000, status: 'approved' },
    { amount: 33500, status: 'pending_approval' },
    { amount: 33500, status: 'pending_approval' },
    { amount: 21000, status: 'on_hold' },
  ];

  it('add up to 193,000 total, 105,000 approved, 67,000 pending and 21,000 on hold', () => {
    const t = totals(entries);
    expect(t.total).toBe(193000);
    expect(t.approved).toBe(105000);
    expect(t.pending).toBe(67000);
    expect(t.onHold).toBe(21000);
  });

  it('drop cancelled, rejected and reversed entries out of the total', () => {
    const t = totals([...entries, { amount: 50000, status: 'cancelled' }, { amount: 10000, status: 'reversed' }]);
    expect(t.total).toBe(193000);
  });
});
