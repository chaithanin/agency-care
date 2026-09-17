import { checkReject, isEditable, planReceipts, requiresReason, shouldPostStock } from './pr-workflow';

/** QA — PR module-2 workflow rules, including the error paths, no database. */
describe('pr workflow — reject requires a reason', () => {
  it('rejects an empty reason', () => {
    expect(checkReject('').ok).toBe(false);
    expect(checkReject('   ').ok).toBe(false);
    expect(checkReject(undefined).ok).toBe(false);
    expect(checkReject(null).ok).toBe(false);
  });
  it('accepts a real reason', () => {
    expect(checkReject('over budget').ok).toBe(true);
  });
  it('reject and cancel are the reason-bearing transitions', () => {
    expect(requiresReason('rejected')).toBe(true);
    expect(requiresReason('cancelled')).toBe(true);
    expect(requiresReason('approved')).toBe(false);
  });
});

describe('pr workflow — a rejected PR is editable again', () => {
  it('draft / submitted / rejected are editable', () => {
    expect(isEditable('draft')).toBe(true);
    expect(isEditable('submitted')).toBe(true);
    expect(isEditable('rejected')).toBe(true);
  });
  it('approved / ordered / received are not', () => {
    expect(isEditable('approved')).toBe(false);
    expect(isEditable('received')).toBe(false);
  });
});

describe('pr workflow — stock is posted once, on receipt', () => {
  it('posts when moving into received the first time', () => {
    expect(shouldPostStock('ordered', 'received', null)).toBe(true);
  });
  it('does not post again if already received', () => {
    expect(shouldPostStock('received', 'received', new Date())).toBe(false);
    expect(shouldPostStock('ordered', 'received', new Date())).toBe(false);
  });
  it('does not post on other transitions', () => {
    expect(shouldPostStock('draft', 'approved', null)).toBe(false);
  });
});

describe('pr workflow — planReceipts skips bad lines instead of receiving into nowhere', () => {
  it('keeps lines that have a location and a positive qty', () => {
    const plan = planReceipts([
      { itemId: 'a', stockLocationId: 'loc1', qty: 10 },
      { itemId: 'b', stockLocationId: null, qty: 5 },
      { itemId: 'c', stockLocationId: 'loc2', qty: 0 },
      { itemId: 'd', stockLocationId: 'loc3', qty: 3.6 },
    ]);
    expect(plan.postable).toEqual([
      { stockLocationId: 'loc1', qty: 10, prItemId: 'a' },
      { stockLocationId: 'loc3', qty: 4, prItemId: 'd' }, // rounded
    ]);
    expect(plan.skipped.map((s) => s.prItemId).sort()).toEqual(['b', 'c']);
  });
});
