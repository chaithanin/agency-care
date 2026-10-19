import {
  AgencyRow, VenioCustomerRow, isAgencyCustomer, planCustomerImport, planSummary,
} from '../../src/venio/venio-import.rules';

const cust = (over: Partial<VenioCustomerRow>): VenioCustomerRow => ({
  customerId: 1, customerCode: 'C000001', customerName: 'Some Agency Co., Ltd.', ...over,
});
const agency = (over: Partial<AgencyRow>): AgencyRow => ({
  id: 'a1', code: 'C000001', name: 'Some Agency Co., Ltd.', ...over,
});

describe('which Venio customers are agencies at all', () => {
  it('keeps a real company', () => {
    expect(isAgencyCustomer('Asset Management Property')).toBe(true);
    expect(isAgencyCustomer('Pearl Property Co.,Ltd.')).toBe(true);
  });

  it('leaves out the placeholders Venio keeps per salesperson', () => {
    // all three kinds were in the dry run against production: 26 of 1,550
    for (const n of ['Walk In - Max', 'Walk in - Nelly', 'WalkIn - Bew', 'Walk In -Chu', 'Walk In',
      'Walk-in From Rental', 'Online Customer - Bew', 'Direct Customer - Apple',
      'Old Customer - Alex', 'Old Customer - Ice']) {
      expect(isAgencyCustomer(n)).toBe(false);
    }
  });

  it('keeps Oldi Global, which is a real agency that begins with those letters', () => {
    // the dry run had "Oldi Global Co., Ltd." one line below "Old Customer - Osman";
    // a rule written as "starts with old" would have thrown the company away
    expect(isAgencyCustomer('Oldi Global Co., Ltd.')).toBe(true);
    expect(isAgencyCustomer('Oldfield Realty')).toBe(true);
  });

  it('leaves out a name that is only punctuation', () => {
    // Venio really has a customer called " -"
    expect(isAgencyCustomer(' -')).toBe(false);
    expect(isAgencyCustomer('')).toBe(false);
    expect(isAgencyCustomer(null)).toBe(false);
  });

  it('does not mistake a company whose name merely contains the word', () => {
    expect(isAgencyCustomer('Walkington Estates')).toBe(true);
    expect(isAgencyCustomer('Online Property Group')).toBe(true);
  });
});

describe('the import plan', () => {
  it('creates an agency that does not exist yet', () => {
    const plan = planCustomerImport([cust({ customerCode: 'C999' })], []);
    expect(plan.create).toHaveLength(1);
    expect(plan.create[0]).toMatchObject({ action: 'create', venioCode: 'C999' });
  });

  it('fills venioCode on an agency matched by our own code', () => {
    // an earlier import put Venio codes in `code`, which is why 1,535 agencies have one
    const plan = planCustomerImport([cust({ customerCode: 'C000001' })], [agency({ venioCode: null })]);
    expect(plan.link).toHaveLength(1);
    expect(plan.link[0]).toMatchObject({ action: 'link', agencyId: 'a1', note: 'venioCode = C000001' });
    expect(plan.create).toEqual([]);
  });

  it('matches on venioCode even when our own code is different', () => {
    const plan = planCustomerImport(
      [cust({ customerCode: 'C000777' })],
      [agency({ id: 'a2', code: 'AG12345678', venioCode: 'C000777' })],
    );
    expect(plan.unchanged).toHaveLength(1);
    expect(plan.create).toEqual([]);
    expect(plan.link).toEqual([]);
  });

  it('leaves an already-linked agency completely alone', () => {
    const plan = planCustomerImport(
      [cust({ customerName: 'A NEW NAME FROM VENIO' })],
      [agency({ venioCode: 'C000001', name: 'The name somebody corrected' })],
    );
    expect(plan.unchanged[0]).toMatchObject({ action: 'unchanged', agencyName: 'The name somebody corrected' });
  });

  it('NEVER plans to touch a note or a source', () => {
    // the whole reason this file exists
    const existing = agency({
      venioCode: null, remark: 'that is not working with us', source: 'Not Interest',
    });
    const plan = planCustomerImport([cust({})], [existing]);
    const written = JSON.stringify(plan.link);
    expect(written).toContain('venioCode');
    expect(written).not.toContain('remark');
    expect(written).not.toContain('source');
    expect(planSummary(plan).overwritten).toBe(0);
  });

  it('skips the walk-in placeholders instead of making agencies of them', () => {
    const plan = planCustomerImport([
      cust({ customerCode: 'C001273', customerName: 'Walk In - Max' }),
      cust({ customerCode: 'C001281', customerName: 'Online Customer - Bew' }),
      cust({ customerCode: 'C000905', customerName: ' -' }),
    ], []);
    expect(plan.create).toEqual([]);
    expect(plan.skipped).toHaveLength(3);
    expect(plan.skipped[0].note).toMatch(/not an agency/);
  });

  it('skips a customer with no code or no name', () => {
    const plan = planCustomerImport([
      cust({ customerCode: '' }), cust({ customerCode: 'C2', customerName: '  ' }),
    ], []);
    expect(plan.skipped).toHaveLength(2);
    expect(plan.create).toEqual([]);
  });

  it('creates one agency when Venio sends the same code twice', () => {
    const plan = planCustomerImport([cust({ customerCode: 'C5' }), cust({ customerCode: 'C5' })], []);
    expect(plan.create).toHaveLength(1);
    expect(plan.skipped).toHaveLength(1);
  });

  it('matches regardless of letter case', () => {
    const plan = planCustomerImport([cust({ customerCode: 'c000001' })], [agency({ venioCode: 'C000001' })]);
    expect(plan.unchanged).toHaveLength(1);
  });

  it('counts everything it was given', () => {
    const plan = planCustomerImport([
      cust({ customerCode: 'C1' }),
      cust({ customerCode: 'C2', customerName: 'Walk In - Max' }),
      cust({ customerCode: 'C3' }),
    ], [agency({ id: 'a3', code: 'C3', venioCode: null })]);
    expect(planSummary(plan)).toEqual({
      fetched: 3, toCreate: 1, toLink: 1, alreadyLinked: 0, skipped: 1, overwritten: 0,
    });
  });

  it('is empty, not broken, with nothing to import', () => {
    expect(planSummary(planCustomerImport([], []))).toMatchObject({ fetched: 0, toCreate: 0 });
  });
});
