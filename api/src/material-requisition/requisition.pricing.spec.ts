import {
  balanceDue, fromSatang, paymentStatusOf, parseVatRate, priceLine, priceRequest, toSatang, unitPriceExVat, PriceableItem,
} from './requisition.pricing';

const paid = (unitPrice: number, o: Partial<PriceableItem> = {}): PriceableItem => ({ pricingType: 'PAID', unitPrice, includesVat: false, vatApplicable: true, ...o });
const free: PriceableItem = { pricingType: 'FREE', unitPrice: null, includesVat: false, vatApplicable: true };
const V7 = 700;

describe('toSatang / fromSatang', () => {
  it.each([['1200', 120000], ['1200.5', 120050], ['1200.50', 120050], [1200.5, 120050], ['0.07', 7], ['0', 0], [' 12 ', 1200]])('reads %p as %p satang', (v, s) => expect(toSatang(v)).toBe(s));
  it.each(['-1', '1.234', '1,200', 'abc', '', null, undefined, NaN, Infinity, '1e3', '9999999999999'])('refuses %p', (v) => expect(toSatang(v as never)).toBeNull());
  it('is exact where a double is not', () => {
    expect(toSatang('0.1') as number + (toSatang('0.2') as number)).toBe(30);
    expect(toSatang(19.99)).toBe(1999);
    expect(toSatang(1.005)).toBeNull(); // a price finer than a satang is an error, not something to round away
  });
  it('round-trips to the two-decimal text the database takes', () => {
    for (const s of [0, 1, 7, 99, 100, 120050, 123456789]) expect(toSatang(fromSatang(s))).toBe(s);
    expect(fromSatang(7)).toBe('0.07');
    expect(fromSatang(120050)).toBe('1200.50');
  });
});

describe('parseVatRate', () => {
  it('reads a percent with up to two decimals as basis points', () => {
    expect(parseVatRate('7.00')).toBe(700);
    expect(parseVatRate('7')).toBe(700);
    expect(parseVatRate(10)).toBe(1000);
    expect(parseVatRate('0')).toBe(0);
    expect(parseVatRate('100')).toBe(10000);
  });
  it('refuses nonsense, negatives, over 100% and finer than 0.01%', () => {
    for (const bad of ['-1', '100.01', '7.005', 'x', '', null]) expect(parseVatRate(bad as never)).toBeNull();
  });
});

describe('a Paid line', () => {
  it('price WITHOUT VAT: VAT is added on top', () => {
    expect(priceLine(paid(100000), 12, V7)).toEqual({ unitExVat: 100000, lineExVat: 1200000, lineVat: 84000 });
  });
  it('price WITH VAT: the VAT is taken out first (1070.00 incl. 7% = 1000.00 + 70.00)', () => {
    expect(unitPriceExVat(paid(107000, { includesVat: true }), V7)).toBe(100000);
    expect(priceLine(paid(107000, { includesVat: true }), 1, V7)).toEqual({ unitExVat: 100000, lineExVat: 100000, lineVat: 7000 });
  });
  it('a price with VAT that does not divide evenly is rounded once, half-up, per unit', () => {
    // 100.00 incl 7% → 93.457… → 93.46
    expect(unitPriceExVat(paid(10000, { includesVat: true }), V7)).toBe(9346);
    // then the line is unit × qty exactly, and its VAT rounded once: 93.46 × 3 = 280.38 → VAT 19.6266 → 19.63
    expect(priceLine(paid(10000, { includesVat: true }), 3, V7)).toEqual({ unitExVat: 9346, lineExVat: 28038, lineVat: 1963 });
  });
  it('rounds half-up at exactly a half satang', () => {
    // 0.50 baht × 1 line at 1%… pick numbers: ex 50 satang, rate 1% → 0.5 satang → 1
    expect(priceLine(paid(50), 1, 100).lineVat).toBe(1);
    expect(priceLine(paid(49), 1, 100).lineVat).toBe(0); // 0.49
    expect(priceLine(paid(150), 1, 100).lineVat).toBe(2); // 1.5 → 2
  });
  it('an item marked no-VAT has none whatever the rate, and an entered "with VAT" price is the price', () => {
    expect(priceLine(paid(100000, { vatApplicable: false }), 2, V7)).toEqual({ unitExVat: 100000, lineExVat: 200000, lineVat: 0 });
    expect(unitPriceExVat(paid(107000, { includesVat: true, vatApplicable: false }), V7)).toBe(107000);
  });
  it('rate 0 means no VAT', () => {
    expect(priceLine(paid(100000), 5, 0)).toEqual({ unitExVat: 100000, lineExVat: 500000, lineVat: 0 });
    expect(unitPriceExVat(paid(107000, { includesVat: true }), 0)).toBe(107000);
  });
  it('quantity zero is a zero line; a negative or fractional quantity is refused', () => {
    expect(priceLine(paid(100000), 0, V7)).toEqual({ unitExVat: 100000, lineExVat: 0, lineVat: 0 });
    expect(() => priceLine(paid(100), -1, V7)).toThrow(RangeError);
    expect(() => priceLine(paid(100), 1.5, V7)).toThrow(RangeError);
  });
  it('a Paid item with no price is priced at zero (the caller refuses to send it; this does not invent one)', () => {
    expect(priceLine({ ...paid(0), unitPrice: null }, 3, V7)).toEqual({ unitExVat: 0, lineExVat: 0, lineVat: 0 });
  });
});

describe('a Free line', () => {
  it('is always zero, even if a price was left on the item', () => {
    expect(priceLine({ ...free, unitPrice: 99999 }, 40, V7)).toEqual({ unitExVat: 0, lineExVat: 0, lineVat: 0 });
  });
});

describe('priceRequest', () => {
  it('totals are the sum of the lines, so they always agree with them', () => {
    const lines = [{ item: paid(10000, { includesVat: true }), qty: 3 }, { item: paid(2575), qty: 7 }, { item: paid(1000, { vatApplicable: false }), qty: 1 }];
    const r = priceRequest(lines, V7);
    expect(r.totals.subtotalExVat).toBe(r.lines.reduce((n, l) => n + l.lineExVat, 0));
    expect(r.totals.vatAmount).toBe(r.lines.reduce((n, l) => n + l.lineVat, 0));
    expect(r.totals.grandTotal).toBe(r.totals.subtotalExVat + r.totals.vatAmount);
    // 280.38 + 180.25 + 10.00 = 470.63 ; VAT 19.63 + 12.62 + 0 = 32.25 (180.25 × 7% = 12.6175)
    expect(r.totals).toEqual({ subtotalExVat: 47063, vatAmount: 3225, grandTotal: 50288 });
  });
  it('an all-Free request is all zero', () => {
    expect(priceRequest([{ item: free, qty: 100 }, { item: free, qty: 5 }], V7).totals).toEqual({ subtotalExVat: 0, vatAmount: 0, grandTotal: 0 });
    expect(priceRequest([], V7).totals).toEqual({ subtotalExVat: 0, vatAmount: 0, grandTotal: 0 });
  });
  it('does not drift on large quantities (no floating point)', () => {
    const r = priceRequest([{ item: paid(9999999), qty: 99999 }], V7);
    expect(r.totals.subtotalExVat).toBe(9999999 * 99999);
    expect(Number.isSafeInteger(r.totals.grandTotal)).toBe(true);
    expect(r.totals.vatAmount).toBe(Math.floor((9999999 * 99999 * 7) / 100 + 0.5));
  });
  it('changing the rate later changes nothing already priced: the rate is an input, not a lookup', () => {
    const lines = [{ item: paid(100000), qty: 1 }];
    expect(priceRequest(lines, 700).totals.vatAmount).toBe(7000);
    expect(priceRequest(lines, 1000).totals.vatAmount).toBe(10000);
  });
});

describe('paymentStatusOf', () => {
  it('Free is not applicable', () => expect(paymentStatusOf('FREE', 0, 0, false)).toBe('NA'));
  it('a Paid request with nothing owed is not applicable', () => expect(paymentStatusOf('PAID', 0, 0, false)).toBe('NA'));
  it('goes unpaid → partial → paid, and refunded when everything paid was given back', () => {
    expect(paymentStatusOf('PAID', 100000, 0, false)).toBe('UNPAID');
    expect(paymentStatusOf('PAID', 100000, 40000, true)).toBe('PARTIAL');
    expect(paymentStatusOf('PAID', 100000, 100000, true)).toBe('PAID');
    expect(paymentStatusOf('PAID', 100000, 120000, true)).toBe('PAID'); // overpaid is still paid; balanceDue says by how much
    expect(paymentStatusOf('PAID', 100000, 0, true)).toBe('REFUNDED');
  });
  it('balanceDue is what is left, negative when overpaid', () => {
    expect(balanceDue(100000, 40000)).toBe(60000);
    expect(balanceDue(100000, 120000)).toBe(-20000);
  });
});
