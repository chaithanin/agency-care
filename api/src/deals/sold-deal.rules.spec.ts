import {
  QUOTA_CATEGORIES, agentMismatch, clearAgencyWhenDirect, conversionError, missingForSoldDeal, unitBlockedBy,
} from './sold-deal.rules';

const complete = {
  customerName: 'David Wong',
  unitId: 'u1',
  sellingPrice: 3_500_000,
  leadSource: 'agency' as const,
  saleId: 's1',
  closerId: 'c1',
  agencyId: 'a1',
  agencyStaffId: 'st1',
  contractDate: '2026-09-18',
  quotaCategory: 'Foreign Quota',
  confirmed: true,
};

describe('missingForSoldDeal', () => {
  it('passes a complete agency sale', () => {
    expect(missingForSoldDeal(complete)).toEqual([]);
  });

  it('names what is missing, with the step to fix it', () => {
    const missing = missingForSoldDeal({ ...complete, contractDate: null, saleId: '', quotaCategory: undefined });
    expect(missing).toEqual([
      { field: 'saleId', label: 'Seller', step: 2 },
      { field: 'contractDate', label: 'Contract Date', step: 3 },
      { field: 'quotaCategory', label: 'Quota', step: 3 },
    ]);
  });

  it('requires Agency and Agent only for an agency sale', () => {
    const direct = { ...complete, leadSource: 'direct' as const, agencyId: null, agencyStaffId: null };
    expect(missingForSoldDeal(direct)).toEqual([]);
    const agency = { ...complete, agencyId: null, agencyStaffId: null };
    expect(missingForSoldDeal(agency).map((m) => m.field)).toEqual(['agencyId', 'agencyStaffId']);
  });

  it('refuses a zero or missing price, and an unconfirmed review', () => {
    expect(missingForSoldDeal({ ...complete, sellingPrice: 0 }).map((m) => m.field)).toEqual(['sellingPrice']);
    expect(missingForSoldDeal({ ...complete, confirmed: false }).map((m) => m.field)).toEqual(['confirmed']);
  });

  it('accepts a free-text unit when the project has no unit master', () => {
    expect(missingForSoldDeal({ ...complete, unitId: null, unitLabel: 'A2508' })).toEqual([]);
    expect(missingForSoldDeal({ ...complete, unitId: null, unitLabel: '' }).map((m) => m.field)).toEqual(['unitId']);
  });

  it('keeps the quota list production already stores', () => {
    expect(QUOTA_CATEGORIES).toContain('Foreign Quota');
    expect(QUOTA_CATEGORIES).toHaveLength(5);
  });
});

describe('clearAgencyWhenDirect', () => {
  it('clears agency and agent for a direct sale, and leaves an agency sale alone', () => {
    expect(clearAgencyWhenDirect({ leadSource: 'direct', agencyId: 'a1', agencyStaffId: 'st1' }))
      .toEqual({ leadSource: 'direct', agencyId: null, agencyStaffId: null });
    const agency = { leadSource: 'agency' as const, agencyId: 'a1', agencyStaffId: 'st1' };
    expect(clearAgencyWhenDirect(agency)).toEqual(agency);
  });
});

describe('unitBlockedBy', () => {
  it('blocks a unit held by another deal', () => {
    expect(unitBlockedBy({ id: 'u1', status: 'booked', bookingId: 'other' }, 'deal1')).toMatch(/another deal/);
  });
  it('allows the deal that already holds it (re-running the wizard)', () => {
    expect(unitBlockedBy({ id: 'u1', status: 'booked', bookingId: 'deal1' }, 'deal1')).toBeNull();
  });
  it('blocks an unheld unit that is already sold/booked/reserved', () => {
    for (const s of ['sold', 'booked', 'Reserved']) {
      expect(unitBlockedBy({ id: 'u1', status: s, bookingId: null }, 'deal1')).toBeTruthy();
    }
  });
  it('allows an available unit, and copes with no unit at all', () => {
    expect(unitBlockedBy({ id: 'u1', status: 'available', bookingId: null }, 'deal1')).toBeNull();
    expect(unitBlockedBy(null, 'deal1')).toBeNull();
  });
});

describe('agentMismatch', () => {
  it('rejects an agent from another agency', () => {
    expect(agentMismatch('a1', { id: 'st1', agencyId: 'a2' })).toMatch(/different agency/);
  });
  it('accepts an agent of the same agency, and is quiet when there is nothing to check', () => {
    expect(agentMismatch('a1', { id: 'st1', agencyId: 'a1' })).toBeNull();
    expect(agentMismatch(null, { id: 'st1', agencyId: 'a1' })).toBeNull();
    expect(agentMismatch('a1', null)).toBeNull();
  });
});

describe('conversionError', () => {
  it('says what is missing instead of "something went wrong"', () => {
    const e = conversionError([{ field: 'contractDate', label: 'Contract Date', step: 3 }]);
    expect(e.message).toContain('Contract Date');
    expect(e.missing[0].step).toBe(3);
  });
});
