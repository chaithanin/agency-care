import { reportComplete, reportMissing } from '../../src/office-visit/old-customer.rules';

// The entry tokens OfficeVisitService treats as the visit's type, not as a purpose.
const ENTRY = ['old_customer', 'agency_appointment', 'agency_no_appointment', 'new_agency', 'online', 'direct_call', 'walk_in', 'repeat_customer', 'agency_brings', 'agency'];

describe('why a visit is still Pending (owner, 2026-12-10)', () => {
  const written = { purpose: 'agency_no_appointment,collect_cheque', note: 'payment already', result: 'payment already' };

  it('a written report that is still open is waiting for its follow-up day and time', () => {
    expect(reportComplete(written, ENTRY)).toBe(true);
    expect(reportMissing({ ...written, status: 'checked_in' }, ENTRY)).toEqual(['follow-up date and time']);
    // the screenshot's visit: a Next Plan Date with no time
    expect(reportMissing({ ...written, status: 'checked_in', nextVisitDate: new Date('2027-01-09T00:00:00Z') }, ENTRY)).toEqual(['follow-up time']);
    expect(reportMissing({ ...written, status: 'checked_in', nextVisitTime: '10:00' }, ENTRY)).toEqual(['follow-up date']);
    expect(reportMissing({ ...written, status: 'checked_in', nextVisitDate: '2027-01-09', nextVisitTime: '10:00' }, ENTRY))
      .toEqual(['save again to finish']);
  });

  it('names each part that is not written yet', () => {
    expect(reportMissing({ purpose: 'agency_no_appointment', note: '', result: null, status: 'checked_in' }, ENTRY))
      .toEqual(['purpose', 'visit report', 'result']);
  });

  it("an old customer needs no Result, and a 'No follow-up' only needs saving again", () => {
    const old = { purpose: 'old_customer', customerKind: 'existing', customerPurposes: ['make_payment'], note: 'paid', status: 'checked_in' };
    expect(reportMissing(old, ENTRY)).toEqual(['follow-up date and time']);
    expect(reportMissing({ ...old, followUpRequired: false }, ENTRY)).toEqual(['save again to finish']);
    expect(reportMissing({ ...old, note: '' }, ENTRY)).toEqual(['visit report']);
  });

  it('a Completed visit lacks nothing', () => {
    expect(reportMissing({ ...written, status: 'completed' }, ENTRY)).toEqual([]);
  });
});
