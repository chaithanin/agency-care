import * as fs from 'fs';
import * as path from 'path';
import {
  VIEW_LABEL, holdsCsv, holdsPicked, monthLabel, outcomePie, salesCsv, seesSalesHolding, shareOf, sqmText,
  type HoldingPart, type PeriodHold, type SalesPart,
} from '../../../web/src/utils/salesHolding';
import { HOLD_REFUND_LABEL as WEB_REFUND } from '../../../web/src/utils/salesHolding';
import { HOLD_REFUND_LABEL as API_REFUND } from '../../src/sales-holding/sales-holding.rules';

/**
 * The Sales & Holding page (owner, 2027-01-02): Reports › Sales › Sales & Holding. It opens for the
 * same people the server lets in, offers sales + holding, sales only or holding only, prints the
 * report's own columns, and every summary figure opens the holds it counts.
 */
const page = fs.readFileSync(path.join(__dirname, '../../../web/src/pages/SalesHoldingPage.tsx'), 'utf8');
const hub = fs.readFileSync(path.join(__dirname, '../../../web/src/pages/ReportsHub.tsx'), 'utf8');

describe('who sees the tab', () => {
  it('is management and closers by role, the Agency Support Manager and the Businessman by position', () => {
    expect(seesSalesHolding({ role: 'manager' } as never)).toBe(true);
    expect(seesSalesHolding({ role: 'closer' } as never)).toBe(true);
    expect(seesSalesHolding({ role: 'sales', activeRole: 'sales', employee: { position: 'agency_support_manager' } } as never)).toBe(true);
    expect(seesSalesHolding({ role: 'sales', activeRole: 'sales', employee: { position: 'businessman' } } as never)).toBe(true);
    expect(seesSalesHolding({ role: 'sales', activeRole: 'sales', employee: { position: 'sales' } } as never)).toBe(false);
    expect(seesSalesHolding(null)).toBe(false);
  });

  it('is a Reports tab, behind that rule', () => {
    expect(hub).toContain("key: 'sales-holding', label: 'Sales & Holding'");
    expect(hub).toContain('seesSalesHolding(user)');
  });
});

describe('the page', () => {
  it('offers sales and holding together, or one of them', () => {
    expect(VIEW_LABEL).toEqual({ both: 'Sales + Holding', sales: 'Sales only', holding: 'Holding only' });
    expect(page).toContain("'/sales-holding'");
    expect(page).toContain('DateRangeFilter');
    expect(page).toContain('usePageScope');
  });

  it('exports only for the accounts that may export', () => {
    expect(page.match(/<ExportOnly>/g)?.length).toBe(2);
    expect(page).not.toMatch(/exportCsv\([^)]*\)[^;]*;\s*<\/Button>\s*\)/); // no export button outside ExportOnly
  });

  it('keeps the refund words the same as the server\'s', () => {
    expect(WEB_REFUND).toEqual(API_REFUND);
  });
});

describe('the helpers', () => {
  it('prints months, square metres and shares as the owner\'s report does', () => {
    expect(monthLabel('2026-12')).toBe('Dec 2026');
    expect(sqmText(106.11)).toBe('106.11');
    expect(sqmText(0)).toBe('');
    expect(sqmText(null)).toBe('');
    expect(shareOf(79, 150)).toBe('53%');
    expect(shareOf(1, 0)).toBe('—');
    expect(outcomePie({ active: 9, booked: 79, cancelled: 0, total: 88 }).map((s) => s.name)).toEqual(['Active', 'Booked']);
  });

  it('opens the holds a figure counts', () => {
    const h = (over: Partial<PeriodHold>): PeriodHold => ({
      dealId: 'd', bookingNo: null, project: 'P', unit: 'U', customer: 'C', closerKey: 'u1', closer: 'Lennie', day: '2026-12-01', month: '2026-12',
      leftDay: null, outcome: 'active', ...over, stage: null,
    });
    const all = [h({}), h({ month: '2026-11', outcome: 'booked' }), h({ closerKey: 'resigned', outcome: 'booked' })];
    expect(holdsPicked(all, { title: 'x', month: '2026-12' })).toHaveLength(2);
    expect(holdsPicked(all, { title: 'x', outcome: 'booked' })).toHaveLength(2);
    expect(holdsPicked(all, { title: 'x', closer: 'resigned', outcome: 'booked' })).toHaveLength(1);
    expect(holdsPicked(all, { title: 'x' })).toHaveLength(3);
  });

  it('exports the report\'s own columns', () => {
    const sales = {
      projects: [{ project: 'Love It', units: 1, value: 5, rows: [{
        id: 'a', project: 'Love It', area: 'A', room: '101', customer: 'Tom', customerKind: 'Foreign customer', agency: 'Sea', agencyId: null, agencyFrom: 'mango_report',
        bookDate: '2026-12-05', contractDate: null, price: 5, seller: 'Ann', remark: 'Make new contract', number: null, dealId: null,
      }] }],
    } as unknown as SalesPart;
    const s = salesCsv(sales);
    expect(s.headers).toContain('Sale (Agent)');
    expect(s.rows[0]).toEqual(['Love It', 1, 'Sea', "Mango's report", 'Tom', 'Foreign customer', 'A', '101', '2026-12-05', '', 5, 'Ann', 'Make new contract']);
    const holds = {
      projects: [{ project: 'LIWB', thSqm: 0, fqSqm: 47, otherSqm: 0, paid: 1, rows: [{
        dealId: 'd', bookingNo: null, project: 'LIWB', building: 'A', unit: '101', quota: 'Foreign', quotaSide: 'fq', sqm: 47, from: '2026-12-05', until: null,
        expired: false, customer: 'C', agency: 'Ag', seller: 'S', closer: 'L', paid: 1, refund: 'refundable', remark: 'Refundable', side: 'holding',
      }] }],
    } as unknown as HoldingPart;
    const c = holdsCsv(holds);
    expect(c.headers.slice(5, 7)).toEqual(['TH SQM', 'FQ SQM']);
    expect(c.rows[0].slice(5, 7)).toEqual(['', 47]);
  });
});
