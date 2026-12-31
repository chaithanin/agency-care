import { COLUMNS } from '../../src/intelligence/intelligence.rows';
import { REPORT_COLUMN, hasReportColumn, reportLine, rowReportOf, withReports } from '../../src/intelligence/intelligence.reports';
import type { IntelRow } from '../../src/intelligence/intelligence.contract';
import type { LeadBrief } from '../../src/common/lead-brief';

/**
 * The "Latest report" column (owner, 2026-12-27: "show the report data keyed by sales person, here and
 * in every place in this page, we need to see the data of the customer in the report").
 */

const brief = (over: Partial<LeadBrief> = {}): LeadBrief => ({
  nationality: null, purpose: null, assigned: {} as LeadBrief['assigned'], restricted: false, contact: null,
  discussed: [{ at: '2026-12-26T09:30:00.000Z', how: 'Phone call', by: 'Jason', text: 'Wants a 2-bed\nCall back Monday' }],
  discussedTotal: 4, next: null, deal: null, appointments: [], ...over,
});
const row = (id: string, leadId: string | null): IntelRow => ({
  id, entity: 'customer', cells: { customer: id }, to: null, agencyId: null, agencyName: null, sellerId: null, leadId, dealId: null, taskId: null, chat: null,
});

describe('the Latest report column', () => {
  it('is on every list that names a customer, and on no other', () => {
    for (const [name, cols] of Object.entries(COLUMNS)) {
      expect([name, hasReportColumn(cols)]).toEqual([name, cols.some((c) => c.key === 'customer')]);
    }
    expect(COLUMNS.customer.find((c) => c.key === REPORT_COLUMN)).toMatchObject({ label: 'Latest report', kind: 'report' });
  });

  it('carries the newest report and how many there are', () => {
    expect(rowReportOf(brief())).toEqual({ at: '2026-12-26T09:30:00.000Z', how: 'Phone call', by: 'Jason', text: 'Wants a 2-bed\nCall back Monday', total: 4 });
    expect(rowReportOf(brief({ discussed: [], discussedTotal: 0 }))).toBeNull();
    expect(rowReportOf(undefined)).toBeNull();
  });

  it('says nothing about a customer the reader may not read', () => {
    expect(rowReportOf(brief({ restricted: true }))).toBeNull();
  });

  it('shortens long words on the page, and keeps them whole in the file', () => {
    const long = brief({ discussed: [{ at: '2026-12-26T09:30:00.000Z', how: 'Note', by: null, text: 'x'.repeat(900) }] });
    expect(rowReportOf(long, 400)!.text).toHaveLength(400);
    expect(rowReportOf(long)!.text).toHaveLength(900);
  });

  it('puts the report on the rows, in one line in the cell', () => {
    const [a, b] = withReports([row('a', 'l1'), row('b', null)], new Map([['l1', brief()]]));
    expect(a.report?.total).toBe(4);
    expect(a.cells[REPORT_COLUMN]).toBe('26 Dec 2026 · Jason · Phone call: Wants a 2-bed / Call back Monday');
    expect(a.cells.customer).toBe('a');
    expect(b.report).toBeNull();
    expect(b.cells[REPORT_COLUMN]).toBeNull();
  });

  it('the line leaves out a person it does not know', () => {
    expect(reportLine({ at: '2026-12-26T20:30:00.000Z', how: 'Registration', by: null, text: 'Came from Facebook' })).toBe('27 Dec 2026 · Registration: Came from Facebook');
  });
});
