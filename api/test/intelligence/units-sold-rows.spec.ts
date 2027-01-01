import { readFileSync } from 'fs';
import { join } from 'path';
import { NO_FACT } from '../../src/intelligence/intelligence.rules';
import { COLUMNS, NOT_ENTERED, mangoRow, saleRow, totalsOf, type MangoFact, type SaleFact } from '../../src/intelligence/intelligence.rows';
import { REPORT_COLUMN, dealReportIds, dealReportOf, withReports } from '../../src/intelligence/intelligence.reports';
import { DEAL_NOTE_HOW, readDealTalks, type DealTalks, type LeadBrief } from '../../src/common/lead-brief';
import { dealSightWhere } from '../../src/common/sight-ids';
import type { IntelRow } from '../../src/intelligence/intelligence.contract';

/**
 * The Units sold box, one agency's records (owner, 2026-12-30, on a "Deal board only" row of dashes:
 * "Please fix here the data not showing correct figure. Missing data Missing reports. Need to see
 * information of the customers report until price others").
 */

const sale = (over: Partial<SaleFact> = {}): SaleFact => ({
  ...NO_FACT, id: 'd9', source: 'deal', date: '2026-12-15', basis: 'won', dealId: 'd9', number: null, bookingNo: 'BK-9', project: 'Unio',
  floor: '12', roomType: '1BR', size: '30', units: 1, value: 3_000_000, rentalValue: 0, rental: false, agencyName: 'Asset Management Property Co., Ltd.',
  agentName: 'Khun Nok', agencyFrom: 'deal', sellerName: 'Anna', closerName: 'Cara', customerName: 'Mr. Lee', leadId: null, stage: 'Won', sellerId: 'anna',
  building: 'B', unit: '1205', customer: 'Mr. Lee', phone: '0899990000', ...over,
});
const room = (over: Partial<MangoFact> = {}): MangoFact => ({
  ...NO_FACT, id: 'mango:m1', date: '2026-12-10', project: 'Unio', floor: '3', roomType: '1BR', size: 30, value: 3_200_000, sellerName: 'Anna',
  agencyName: 'Siam Homes', agentName: null, agencyFrom: 'booking', number: 'CT-1', bookingId: 'd1', leadId: 'l1', unit: 'B · 320', customer: 'Somchai',
  phone: '0811112222', ...over,
});
const brief = (over: Partial<LeadBrief> = {}): LeadBrief => ({
  nationality: null, purpose: null, assigned: {} as LeadBrief['assigned'], restricted: false, contact: null,
  discussed: [{ at: '2026-12-20T03:00:00.000Z', how: 'Phone call', by: 'Anna', text: 'Signs on Friday' }], discussedTotal: 3, next: null, deal: null, appointments: [],
  ...over,
});
const talks = (text: string, total = 1): DealTalks => ({ discussed: [{ at: '2026-12-16T02:00:00.000Z', how: DEAL_NOTE_HOW, by: 'Anna', text }], discussedTotal: total });

describe('the columns of the Units sold and Mango rooms lists', () => {
  it('put who bought what, for how much, through whom and the latest report first', () => {
    expect(COLUMNS.sale.slice(0, 10).map((c) => c.label)).toEqual([
      'Sale date', 'Customer', 'Phone', 'Project', 'Unit', 'Sales value', 'Agency', 'Agent', 'Salesperson', 'Latest report',
    ]);
    expect(COLUMNS.mango.slice(0, 10).map((c) => c.label)).toEqual([
      'Book date', 'Customer', 'Phone', 'Project', 'Room', 'Net price', 'Agency', 'Agent', 'Salesperson', 'Latest report',
    ]);
  });

  it('keep every column they had, after the first ones, and add Floor and Phone', () => {
    expect(COLUMNS.sale.slice(10).map((c) => c.label)).toEqual([
      'Building', 'Floor', 'Type', 'Size', 'Units', 'Rental value', 'Closer', 'Contract / book no.', 'Stage', 'Dated by', 'Recorded in', 'Agency from',
    ]);
    expect(COLUMNS.mango.slice(10).map((c) => c.label)).toEqual(['Floor', 'Type', 'Size (sq.m.)', 'Rooms', 'Contract / book no.', 'Agency from']);
    expect(new Set(COLUMNS.sale.map((c) => c.key)).size).toBe(COLUMNS.sale.length);
    expect(new Set(COLUMNS.mango.map((c) => c.key)).size).toBe(COLUMNS.mango.length);
  });

  it('keep the kinds the totals depend on', () => {
    const kind = (cols: typeof COLUMNS.sale, key: string) => cols.find((c) => c.key === key)?.kind;
    expect([kind(COLUMNS.sale, 'value'), kind(COLUMNS.sale, 'rentalValue'), kind(COLUMNS.sale, 'units')]).toEqual(['money', 'money', 'number']);
    expect([kind(COLUMNS.mango, 'value'), kind(COLUMNS.mango, 'units')]).toEqual(['money', 'number']);
    expect(COLUMNS.mango.find((c) => c.key === 'size')?.sum).toBe(false);
    expect(kind(COLUMNS.sale, REPORT_COLUMN)).toBe('report');
  });
});

describe('a row of the Units sold list', () => {
  it('shows the floor and the customer\'s phone', () => {
    const r = saleRow(sale());
    expect(r.cells).toMatchObject({ customer: 'Mr. Lee', phone: '0899990000', floor: '12', project: 'Unio', unit: '1205', value: 3_000_000 });
    expect(mangoRow(room()).cells).toMatchObject({ customer: 'Somchai', phone: '0811112222', floor: '3', room: 'B · 320', value: 3_200_000 });
  });

  it('a "Deal board only" deal says which details were never entered on the deal', () => {
    const r = saleRow(sale({ project: null, building: null, floor: null, unit: null, roomType: null, size: null }));
    expect(r.cells).toMatchObject({ project: NOT_ENTERED, building: NOT_ENTERED, floor: NOT_ENTERED, unit: NOT_ENTERED, type: NOT_ENTERED, size: NOT_ENTERED });
    expect(NOT_ENTERED).toBe('Not entered on the deal');
    expect(saleRow(sale({ unit: '  ' })).cells.unit).toBe(NOT_ENTERED);
  });

  it('a room Mango sold is not "not entered on the deal": a gap there is Mango\'s', () => {
    const r = saleRow(sale({ source: 'mango', building: null, floor: null, roomType: null }));
    expect([r.cells.building, r.cells.floor, r.cells.type]).toEqual([null, null, null]);
  });

  it('a deal nobody priced leaves the value empty instead of ฿0, and the totals stay the same', () => {
    const priced = sale({ id: 'a', dealId: 'a' });
    const unpriced = sale({ id: 'b', dealId: 'b', value: 0, priceMissing: true, project: null });
    const rows = [saleRow(priced), saleRow(unpriced)];
    expect(rows[1].cells.value).toBeNull();
    expect(totalsOf(COLUMNS.sale, rows)).toMatchObject({ value: 3_000_000, rentalValue: 0, units: 2 });
    const rental = saleRow(sale({ value: 0, rental: true, rentalValue: 0, priceMissing: true }));
    expect([rental.cells.value, rental.cells.rentalValue]).toEqual([0, null]);
  });

  it('NEGATIVE: never puts words into a money or number cell', () => {
    const empty = sale({ project: null, building: null, floor: null, unit: null, roomType: null, size: null, value: 0, priceMissing: true });
    for (const f of [empty, sale(), sale({ source: 'mango', priceMissing: true })]) {
      const r = saleRow(f);
      for (const c of COLUMNS.sale.filter((x) => x.kind === 'money' || x.kind === 'number')) {
        const v = r.cells[c.key];
        expect([c.key, v === null || typeof v === 'number']).toEqual([c.key, true]);
      }
    }
    // a Mango room keeps its price whatever the deal says
    expect(saleRow(sale({ source: 'mango', value: 2_500_000, priceMissing: true })).cells.value).toBe(2_500_000);
  });
});

describe('the Latest report of a deal that names no customer', () => {
  const dealRow = (id: string, dealId: string | null, leadId: string | null, entity: IntelRow['entity'] = 'deal'): IntelRow => ({
    id, entity, cells: { customer: id }, to: null, agencyId: null, agencyName: null, sellerId: null, leadId, dealId, taskId: null, chat: null,
  });

  it('comes from what was written on the deal itself', () => {
    const [r] = withReports([dealRow('a', 'd9', null)], new Map(), Infinity, new Map([['d9', talks('Paid the deposit in cash', 2)]]));
    expect(r.report).toEqual({ at: '2026-12-16T02:00:00.000Z', how: DEAL_NOTE_HOW, by: 'Anna', text: 'Paid the deposit in cash', total: 2 });
    expect(r.cells[REPORT_COLUMN]).toBe('16 Dec 2026 · Anna · Note on the deal: Paid the deposit in cash');
  });

  it('a row with a customer keeps the customer\'s report, not the deal\'s', () => {
    const [r] = withReports([dealRow('a', 'd1', 'l1')], new Map([['l1', brief()]]), Infinity, new Map([['d1', talks('Old deal note')]]));
    expect(r.report?.text).toBe('Signs on Friday');
  });

  it('NEGATIVE: a customer the reader may not read gives no report, from the customer or from the deal', () => {
    const [r] = withReports([dealRow('a', 'd1', 'l1')], new Map([['l1', brief({ restricted: true })]]), Infinity, new Map([['d1', talks('Price agreed at 4.1M')]]));
    expect(r.report).toBeNull();
    expect(r.cells[REPORT_COLUMN]).toBeNull();
  });

  it('only deal and Mango-room rows with no customer ask for the deal\'s notes', () => {
    const rows = [dealRow('a', 'd1', null), dealRow('b', 'd2', 'l2'), dealRow('c', 'd3', null, 'task'), dealRow('d', null, null), dealRow('e', 'd1', null, 'mango')];
    expect(dealReportIds(rows)).toEqual(['d1']);
  });

  it('shortens long words on the page, and keeps them whole in the file', () => {
    expect(dealReportOf(talks('x'.repeat(900)), 400)!.text).toHaveLength(400);
    expect(dealReportOf(talks('x'.repeat(900)))!.text).toHaveLength(900);
    expect(dealReportOf(undefined)).toBeNull();
    expect(dealReportOf({ discussed: [], discussedTotal: 0 })).toBeNull();
  });
});

describe('readDealTalks: what was written on a deal with no customer', () => {
  type Deal = {
    id: string; leadId: string | null; deletedAt: Date | null; note: string | null; createdAt: Date; createdById: string | null;
    holdNote: string | null; holdNoteAt: Date | null; holdNoteById: string | null; saleId: string | null;
  };
  const at = (iso: string) => new Date(iso);
  const DEALS: Deal[] = [
    { id: 'd9', leadId: null, deletedAt: null, note: 'Paid the deposit in cash', createdAt: at('2026-12-10T02:00:00Z'), createdById: 'u-anna',
      holdNote: 'Waiting for the bank', holdNoteAt: at('2026-12-12T02:00:00Z'), holdNoteById: 'u-ben', saleId: 'u-anna' },
    { id: 'd1', leadId: 'l1', deletedAt: null, note: 'About Somchai', createdAt: at('2026-12-10T02:00:00Z'), createdById: 'u-anna',
      holdNote: null, holdNoteAt: null, holdNoteById: null, saleId: 'u-anna' },
    { id: 'd8', leadId: null, deletedAt: null, note: '   ', createdAt: at('2026-12-10T02:00:00Z'), createdById: 'u-anna', holdNote: null, holdNoteAt: null,
      holdNoteById: null, saleId: 'u-anna' },
    { id: 'd7', leadId: null, deletedAt: null, note: 'Ben\'s own deal', createdAt: at('2026-12-10T02:00:00Z'), createdById: 'u-ben', holdNote: null,
      holdNoteAt: null, holdNoteById: null, saleId: 'u-ben' },
  ];
  const FOLLOW_UPS = [
    { bookingId: 'd9', channel: 'LINE', note: 'Contract signed, keys on the 20th', byId: 'u-anna', createdAt: at('2026-12-14T02:00:00Z') },
    { bookingId: 'd1', channel: null, note: 'Somchai follow-up', byId: 'u-anna', createdAt: at('2026-12-14T02:00:00Z') },
  ];
  type Where = { AND: [{ id: { in: string[] }; leadId: null; deletedAt: null }, { OR: Array<Record<string, { in: string[] }>> }?] };
  function db() {
    const booking = {
      findMany: jest.fn(async ({ where }: { where: Where }) => {
        const [base, sight] = where.AND;
        const users = sight ? sight.OR.flatMap((o) => Object.values(o)[0].in) : null;
        return DEALS.filter((d) => base.id.in.includes(d.id) && d.leadId === base.leadId && !d.deletedAt
          && (!users || [d.saleId, d.createdById].some((u) => !!u && users.includes(u))));
      }),
    };
    const dealFollowUp = { findMany: jest.fn(async ({ where }: { where: { bookingId: { in: string[] } } }) => FOLLOW_UPS.filter((f) => where.bookingId.in.includes(f.bookingId))) };
    const user = { findMany: jest.fn(async () => [{ id: 'u-anna', name: 'Anna' }, { id: 'u-ben', name: 'Ben' }]) };
    return { booking, dealFollowUp, user };
  }

  it('reads the note, the hold note and the follow-ups, newest first, in the words of a customer\'s brief', async () => {
    const got = await readDealTalks(db() as never, ['d9']);
    expect(got.get('d9')).toEqual({
      discussed: [
        { at: '2026-12-14T02:00:00.000Z', how: 'Follow-up, LINE', by: 'Anna', text: 'Contract signed, keys on the 20th' },
        { at: '2026-12-12T02:00:00.000Z', how: 'On hold', by: 'Ben', text: 'Waiting for the bank' },
        { at: '2026-12-10T02:00:00.000Z', how: DEAL_NOTE_HOW, by: 'Anna', text: 'Paid the deposit in cash' },
      ],
      discussedTotal: 3,
    });
    expect((await readDealTalks(db() as never, ['d9'], { talks: 1 })).get('d9')).toMatchObject({ discussed: [{ how: 'Follow-up, LINE' }], discussedTotal: 3 });
  });

  it('a deal with nothing written has no entry', async () => {
    expect((await readDealTalks(db() as never, ['d8'])).has('d8')).toBe(false);
    expect((await readDealTalks(db() as never, [])).size).toBe(0);
  });

  it('NEGATIVE: never reads a deal that names a customer, even one in sight', async () => {
    const d = db();
    const got = await readDealTalks(d as never, ['d1', 'd9']);
    expect(got.has('d1')).toBe(false);
    expect(d.booking.findMany.mock.calls[0][0].where.AND[0]).toMatchObject({ leadId: null, deletedAt: null });
    expect(d.dealFollowUp.findMany.mock.calls[0][0].where.bookingId.in).toEqual(['d9']);
  });

  it('NEGATIVE: a deal outside the reader\'s deal sight is not read', async () => {
    const anna = dealSightWhere({ all: false, leadIds: [], agencyIds: [], userIds: ['u-anna'], employeeIds: ['anna'] });
    const got = await readDealTalks(db() as never, ['d7', 'd9'], { where: anna });
    expect([...got.keys()]).toEqual(['d9']);
    expect((await readDealTalks(db() as never, ['d7'], { where: null })).has('d7')).toBe(true);
  });
});

describe('the page shows the same words', () => {
  const web = (f: string) => readFileSync(join(__dirname, '../../../web/src/components/intelligence', f), 'utf8');

  it('the web says "Not entered on the deal" as the API does, and a phone card gathers them into one line', () => {
    expect(web('intelModel.ts')).toContain(`export const NOT_ENTERED = '${NOT_ENTERED}';`);
    const records = web('IntelRecords.tsx');
    expect(records).toMatch(/const notEntered = fields\.filter\(\(c\) => r\.cells\[c\.key\] === NOT_ENTERED\)/);
    expect(records).toMatch(/r\.cells\[c\.key\] !== NOT_ENTERED/);
  });

  it('a report written on a deal with no customer opens that deal', () => {
    expect(web('IntelRecords.tsx')).toMatch(/else if \(r\.dealId\) nav\(`\/deals\?open=\$\{encodeURIComponent\(r\.dealId\)\}`\)/);
    expect(web('IntelReports.tsx')).toContain("row.leadId ? (r.total > 1 ? `All ${num(r.total)} reports` : 'Open the report') : r.total > 1 ? `All ${num(r.total)} notes on the deal` : 'Open the deal'");
  });

  it('the hover box shows the price among its seven columns', () => {
    const peek = web('IntelPeek.tsx');
    for (const [figure, place] of [['sales', 'unit'], ['mango_sales', 'room']]) {
      const keys = JSON.parse(peek.match(new RegExp(`\\n  ${figure}: (\\[[^\\]]*\\])`))![1].replace(/'/g, '"')) as string[];
      expect(keys.slice(0, 7)).toEqual(['date', 'customer', 'project', place, 'value', 'agency', 'lastReport']);
    }
  });
});
