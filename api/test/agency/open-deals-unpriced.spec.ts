import { readFileSync } from 'fs';
import { join } from 'path';
import { unpricedOpenDeals } from '../../src/agency/relationship.rules';
import { openDealsHint } from '../../../web/src/utils/agencyHistory';

/**
 * "Open deals: ฿0 in progress" (owner, 2026-11-18). Royal Property Pro has two open deals and
 * nobody has entered their price, so the figure read as "worth nothing". It now says the price
 * is missing.
 */
const money = (n: number) => `฿${n.toLocaleString()}`;

describe('open sale deals with no price', () => {
  it('counts sale deals with no price or a zero price; never a rental', () => {
    expect(unpricedOpenDeals([
      { dealType: 'sale', sellingPrice: null },
      { dealType: null, sellingPrice: '0' },
      { dealType: 'sale', sellingPrice: '3700000' },
      { dealType: 'rental', sellingPrice: null },
      { dealType: ' rental ', sellingPrice: null },
    ])).toBe(2);
    expect(unpricedOpenDeals([])).toBe(0);
  });
});

describe('the hint under Open deals', () => {
  it('all unpriced - says so instead of ฿0 (the Royal Property case)', () => {
    expect(openDealsHint({ openDeals: 2, openValue: 0, openUnpriced: 2 }, money)).toBe('Price not entered yet');
  });

  it('some priced, some not - the value and how many lack a price', () => {
    expect(openDealsHint({ openDeals: 3, openValue: 7400000, openUnpriced: 1 }, money)).toBe('฿7,400,000 in progress · 1 without a price');
  });

  it('all priced - just the value (control: no "price" wording)', () => {
    expect(openDealsHint({ openDeals: 2, openValue: 5000000, openUnpriced: 0 }, money)).toBe('฿5,000,000 in progress');
  });

  it('rentals are counted beside it, never valued', () => {
    expect(openDealsHint({ openDeals: 1, openValue: 0, openUnpriced: 0, openRentalDeals: 1 }, money)).toBe('1 rental');
    expect(openDealsHint({ openDeals: 0 }, money)).toBe('Nothing in progress');
  });

  it('the server sends it and the page uses it', () => {
    const svc = readFileSync(join(__dirname, '../../src/agency/agency.service.ts'), 'utf8');
    expect(svc).toContain('openUnpriced: unpricedOpenDeals(openDealRows),');
    const page = readFileSync(join(__dirname, '../../../web/src/pages/AgencyDetailPage.tsx'), 'utf8');
    expect(page).toContain('hint: openDealsHint(r, money),');
  });
});
