import { checkDistribution, isAllowedEvidence } from './distribution.rules';

/** QA — module 4, the evidence gate and its error paths. No database. */
describe('distribution rules — evidence is mandatory', () => {
  const base = { agencyId: 'a', itemId: 'i', locationId: 'l', qty: 5 };
  it('saving with no file is rejected', () => {
    const r = checkDistribution({ ...base, fileCount: 0 });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/evidence file/);
  });
  it('one file is enough', () => {
    expect(checkDistribution({ ...base, fileCount: 1 }).ok).toBe(true);
  });
  it('missing agency / item / location is rejected', () => {
    expect(checkDistribution({ ...base, agencyId: '', fileCount: 1 }).ok).toBe(false);
    expect(checkDistribution({ ...base, itemId: '', fileCount: 1 }).ok).toBe(false);
    expect(checkDistribution({ ...base, locationId: '', fileCount: 1 }).ok).toBe(false);
  });
  it('non-positive / fractional qty is rejected', () => {
    expect(checkDistribution({ ...base, qty: 0, fileCount: 1 }).ok).toBe(false);
    expect(checkDistribution({ ...base, qty: -3, fileCount: 1 }).ok).toBe(false);
    expect(checkDistribution({ ...base, qty: 1.5, fileCount: 1 }).ok).toBe(false);
  });
});

describe('distribution rules — evidence types', () => {
  it('images and pdf are allowed', () => {
    expect(isAllowedEvidence('image/jpeg')).toBe(true);
    expect(isAllowedEvidence('application/pdf')).toBe(true);
  });
  it('other types are refused', () => {
    expect(isAllowedEvidence('application/zip')).toBe(false);
    expect(isAllowedEvidence(undefined)).toBe(false);
  });
});
