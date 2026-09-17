import { canMoveUnit, summarise } from './quota.rules';

/** QA — module 5, quota derivation + the move guard. No DB. */
describe('quota rules — only Available units move between campaigns', () => {
  it('Available can move', () => {
    expect(canMoveUnit('available').ok).toBe(true);
  });
  it('Reserved / Booked / Sold cannot move', () => {
    for (const st of ['reserved', 'booked', 'sold']) {
      const r = canMoveUnit(st);
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/Only Available/);
    }
  });
});

describe('quota rules — dashboard is derived from live unit status', () => {
  it('summarises the mix and Remaining = Available', () => {
    const s = summarise(['available', 'available', 'reserved', 'sold', 'sold', 'booked']);
    expect(s).toEqual({ total: 6, available: 2, reserved: 1, booked: 1, sold: 2, remaining: 2 });
  });
  it('empty quota is all zeros', () => {
    expect(summarise([])).toEqual({ total: 0, available: 0, reserved: 0, booked: 0, sold: 0, remaining: 0 });
  });
});
