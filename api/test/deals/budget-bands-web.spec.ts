import { BUDGET_BANDS, isBudgetBand } from '../../src/common/budget-bands';
import { BUDGET_BANDS as WEB_BANDS, isBudgetBand as webIsBand } from '../../../web/src/utils/budgetBands';

// The deal dialog and customer form offer the web list; the server rejects anything outside its own.
// If the two ever drift apart, people would be offered a range the server refuses.
describe('budget ranges — web and server agree', () => {
  it('the web offers exactly the list the server accepts', () => {
    expect([...WEB_BANDS]).toEqual([...BUDGET_BANDS]);
  });

  it('both recognise the same values', () => {
    for (const b of BUDGET_BANDS) {
      expect(webIsBand(b)).toBe(true);
      expect(isBudgetBand(b)).toBe(true);
    }
    for (const x of ['5 MB', '5-8 MB', '', '3M THB']) {
      expect(webIsBand(x)).toBe(false);
      expect(isBudgetBand(x)).toBe(false);
    }
  });
});
