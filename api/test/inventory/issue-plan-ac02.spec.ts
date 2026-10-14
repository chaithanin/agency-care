/**
 * AC-02 — one source of truth for marketing-material stock.
 *
 * The rules decide WHERE a handout or a correction lands in the ledger. The cases
 * that matter are the ones that used to be answered by writing the mirror column:
 * stock spread across locations, a correction that would take a location negative,
 * and a company with no locations at all.
 */
import {
  divergenceNote, ledgerIsAuthority, pickDefaultLocation, planAdjustment, planIssue,
} from '../../src/inventory/issue-plan.rules';

const LOCS = [
  { id: 'wh', isActive: true, isDefault: true },
  { id: 'show', isActive: true, isDefault: false },
  { id: 'off', isActive: true, isDefault: false },
];

describe('AC-02 · when the ledger is the authority', () => {
  it('is not, for a company that has never set up a location', () => {
    expect(ledgerIsAuthority(0)).toBe(false);
  });

  it('is, as soon as one location exists', () => {
    expect(ledgerIsAuthority(1)).toBe(true);
    expect(ledgerIsAuthority(4)).toBe(true);
  });
});

describe('AC-02 · the default location', () => {
  it('is the one marked default', () => {
    expect(pickDefaultLocation(LOCS)?.id).toBe('wh');
  });

  it('falls back to the first active one when none is marked', () => {
    expect(pickDefaultLocation([
      { id: 'a', isActive: false },
      { id: 'b', isActive: true },
      { id: 'c', isActive: true },
    ])?.id).toBe('b');
  });

  it('is null when every location is archived', () => {
    expect(pickDefaultLocation([{ id: 'a', isActive: false }])).toBeNull();
  });
});

describe('AC-02 · planning a handout', () => {
  it('takes it all from the default location when that holds enough', () => {
    const r = planIssue(LOCS, [{ locationId: 'wh', qty: 50 }, { locationId: 'show', qty: 10 }], 20);
    expect(r).toEqual({ ok: true, legs: [{ locationId: 'wh', qty: 20 }] });
  });

  it('spills to the fullest remaining location rather than refusing', () => {
    // The old code only checked the item total, so this handout used to succeed.
    // It still does - as two ledger rows, one per cupboard it really left.
    const r = planIssue(LOCS, [{ locationId: 'wh', qty: 5 }, { locationId: 'show', qty: 30 }, { locationId: 'off', qty: 9 }], 12);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.legs).toEqual([{ locationId: 'wh', qty: 5 }, { locationId: 'show', qty: 7 }]);
    expect(r.legs.reduce((s, l) => s + l.qty, 0)).toBe(12);
  });

  it('never takes a location negative', () => {
    const r = planIssue(LOCS, [{ locationId: 'wh', qty: 2 }, { locationId: 'show', qty: 3 }], 5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const leg of r.legs) expect(leg.qty).toBeGreaterThan(0);
    expect(r.legs).toEqual([{ locationId: 'wh', qty: 2 }, { locationId: 'show', qty: 3 }]);
  });

  it('refuses when the company total is short, and says what it has', () => {
    const r = planIssue(LOCS, [{ locationId: 'wh', qty: 3 }], 10, { itemLabel: 'A4 leaflet', unit: 'pcs' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain('A4 leaflet');
    expect(r.error).toContain('3');
    expect(r.error).toContain('10');
  });

  it('ignores stock sitting at an archived location', () => {
    const locs = [{ id: 'wh', isActive: true, isDefault: true }, { id: 'old', isActive: false }];
    const r = planIssue(locs, [{ locationId: 'wh', qty: 1 }, { locationId: 'old', qty: 99 }], 5);
    expect(r.ok).toBe(false);
  });

  it('refuses a quantity that is zero, negative or fractional', () => {
    const bal = [{ locationId: 'wh', qty: 50 }];
    expect(planIssue(LOCS, bal, 0).ok).toBe(false);
    expect(planIssue(LOCS, bal, -3).ok).toBe(false);
    expect(planIssue(LOCS, bal, 1.5).ok).toBe(false);
  });
});

describe('AC-02 · planning a correction', () => {
  it('puts found stock at the default location', () => {
    const r = planAdjustment(LOCS, [{ locationId: 'show', qty: 4 }], 10);
    expect(r).toEqual({ ok: true, legs: [{ locationId: 'wh', qty: 10 }] });
  });

  it('plans a reduction the same way a handout is planned', () => {
    const r = planAdjustment(LOCS, [{ locationId: 'wh', qty: 2 }, { locationId: 'show', qty: 8 }], -6);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.legs).toEqual([{ locationId: 'wh', qty: 2 }, { locationId: 'show', qty: 4 }]);
  });

  it('refuses a reduction larger than the company holds', () => {
    expect(planAdjustment(LOCS, [{ locationId: 'wh', qty: 2 }], -9).ok).toBe(false);
  });

  it('refuses zero and fractions', () => {
    expect(planAdjustment(LOCS, [{ locationId: 'wh', qty: 9 }], 0).ok).toBe(false);
    expect(planAdjustment(LOCS, [{ locationId: 'wh', qty: 9 }], 2.5).ok).toBe(false);
  });

  it('refuses to add stock when there is no active location to add it to', () => {
    const r = planAdjustment([{ id: 'old', isActive: false }], [], 5);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain('location');
  });
});

describe('AC-02 · saying so when the two numbers disagree', () => {
  it('says nothing when they agree', () => {
    expect(divergenceNote(12, 12, 'pcs')).toBeNull();
  });

  it('names both numbers and which one is the record', () => {
    const note = divergenceNote(100, 95, 'pcs');
    expect(note).toContain('100');
    expect(note).toContain('95');
    expect(note).toContain('locations are the record');
  });
});
