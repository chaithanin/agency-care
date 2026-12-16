import { readFileSync } from 'fs';
import { join } from 'path';
import { eventText, sellerIdsIn, withSellerNames } from '../../src/agency-onboarding/onboarding-work.rules';

// Owner, 2026-12-15: the Onboarding page showed "Assigned Seller: cmuslhka20070qy2so63wi5e8" -
// the automatic start logged the new seller's employee id instead of the name.
describe('onboarding "Assigned Seller" events name the seller', () => {
  const id = 'cmuslhka20070qy2so63wi5e8';
  const names = (x: string) => (x === id ? 'Nicky' : null);

  it('finds the employee ids an Assigned Seller event carries', () => {
    expect(sellerIdsIn({ kind: 'assigned', field: 'Assigned Seller', before: null, after: id })).toEqual([id]);
    expect(sellerIdsIn({ kind: 'assigned', field: 'Assigned Seller (agency transferred)', before: id, after: 'Nicky' })).toEqual([id]);
  });

  it('leaves names and other events alone', () => {
    expect(sellerIdsIn({ kind: 'assigned', field: 'Assigned Seller', before: 'Lennie', after: 'Nicky' })).toEqual([]);
    expect(sellerIdsIn({ kind: 'changed', field: 'Checklist · LINE group created', after: id })).toEqual([]);
    expect(sellerIdsIn(null)).toEqual([]);
  });

  it('shows the name in the last-activity line', () => {
    const m = { kind: 'assigned', field: 'Assigned Seller', before: null, after: id };
    expect(eventText(withSellerNames(m, names))).toBe('Assigned Seller: Nicky');
  });

  it('keeps an id nobody can name rather than dropping it', () => {
    const other = 'cabcdefghijklmnopqrstuvwx';
    const m = { kind: 'assigned', field: 'Assigned Seller', before: null, after: other };
    expect(eventText(withSellerNames(m, names))).toBe(`Assigned Seller: ${other}`);
  });

  it('the automatic start logs the name, and both readers name old rows', () => {
    const src = readFileSync(join(__dirname, '../../src/agency-onboarding/agency-onboarding.service.ts'), 'utf8');
    expect(src).not.toMatch(/'Assigned Seller', null, seller\)/);
    expect(src).toMatch(/'Assigned Seller', null, name \|\| seller\)/);
    expect(src).toMatch(/eventText\(withSellerNames\(l\.metadata, sellerNameOf\)\)/);
    expect(src).toMatch(/withSellerNames\(r\.metadata, sellerNameOf\)/);
  });
});
