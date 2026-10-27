import { groupBySeller, SaleStatusRow } from '../../../web/src/utils/saleStatusGroups';
import {
  buildSaleStatusRows, saleStatusNotes, SALE_STATUS_HEADERS, MONEY_COLS, COUNT_COLS,
  ExportableAgencyRow,
} from '../../../web/src/utils/saleStatusExport';

/**
 * Sale Status export (owner, 2026-10-27): "export excel and pdf", then "เปลี่ยนจาก xlsx เป็น csv".
 *
 * The rows are built by a pure function shared by the CSV and the PDF, so the two cannot drift —
 * and so the arithmetic is tested here rather than only existing inside a Blob nobody can assert
 * on. What the PDF adds is formatting; what the CSV adds is quoting. Neither adds a number.
 */

type Row = SaleStatusRow & ExportableAgencyRow;

const row = (over: Partial<Row> & { saleId: string; saleName: string; agencyId: string }): Row => ({
  agencyName: 'Agency ' + over.agencyId,
  agencyCode: 'AG-' + over.agencyId,
  agencyStatus: 'active',
  ctn: { rooms: 0, booked: 0, latestStatus: null, latestAt: null },
  deal: { total: 0, open: 0, won: 0, value: 0, latestStage: null, latestAt: null },
  mango: { sales: 0, value: 0 },
  disagreement: [],
  ...over,
});

const fmt = (iso: string) => iso.slice(0, 10);
const build = (rows: Row[]) => buildSaleStatusRows(groupBySeller(rows), fmt);

describe('the exported rows mirror the screen', () => {
  it('puts a salesperson row first, then that salesperson\'s agencies', () => {
    const out = build([
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a1' }),
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a2' }),
      row({ saleId: 's2', saleName: 'Somchai', agencyId: 'a3' }),
    ]);
    expect(out.map((r) => r.level)).toEqual(['seller', 'agency', 'agency', 'seller', 'agency']);
    expect(out.map((r) => r.cells[0])).toEqual(['Salesperson', 'Agency', 'Agency', 'Salesperson', 'Agency']);
  });

  it('every row has exactly one cell per header', () => {
    // a row one cell short silently shifts every column after it, which is unreadable and
    // completely plausible to miss by eye in a 14-column file
    const out = build([
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a1', disagreement: ['x'] }),
    ]);
    expect(out).not.toHaveLength(0);
    for (const r of out) expect(r.cells).toHaveLength(SALE_STATUS_HEADERS.length);
  });

  it('repeats the salesperson on each agency row, so a filtered sheet still knows whose it is', () => {
    const out = build([row({ saleId: 's1', saleName: 'Anong', agencyId: 'a1' })]);
    expect(out[1].cells[1]).toBe('Anong');
  });

  it('the salesperson row carries the group totals and the status breakdown', () => {
    const out = build([
      row({
        saleId: 's1', saleName: 'Anong', agencyId: 'a1', agencyStatus: 'active',
        ctn: { rooms: 4, booked: 2, latestStatus: null, latestAt: null },
        deal: { total: 3, open: 1, won: 2, value: 1_000_000, latestStage: null, latestAt: null },
        mango: { sales: 1, value: 900_000 },
      }),
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a2', agencyStatus: 'prospect' }),
    ]);
    const seller = out[0].cells;
    expect(seller[2]).toBe('2 agencies');
    expect(seller[4]).toBe('active 1 · prospect 1');
    expect(seller[5]).toBe(4);          // CTN rooms
    expect(seller[6]).toBe(2);          // Booked
    expect(seller[9]).toBe(1_000_000);  // Deal value
    expect(seller[11]).toBe(900_000);   // Mango value
  });
});

describe('numbers stay numbers', () => {
  it('counts and money are numeric, not formatted text', () => {
    // a column of "฿1.2M" strings cannot be summed, which is most of why a report is exported
    const out = build([
      row({
        saleId: 's1', saleName: 'Anong', agencyId: 'a1',
        ctn: { rooms: 3, booked: 1, latestStatus: null, latestAt: null },
        deal: { total: 2, open: 0, won: 1, value: 2_500_000, latestStage: null, latestAt: null },
        mango: { sales: 1, value: 2_400_000 },
      }),
    ]);
    for (const r of out) {
      for (const c of [...MONEY_COLS, ...COUNT_COLS]) expect(typeof r.cells[c]).toBe('number');
    }
    expect(out[1].cells[9]).toBe(2_500_000);
  });
});

describe('the detail an export must not lose', () => {
  it('lists EVERY disagreement, where the screen truncates to "+2"', () => {
    const out = build([
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a1', disagreement: ['first thing', 'second thing'] }),
    ]);
    expect(out[1].cells[13]).toBe('first thing · second thing');
  });

  it('says "agree" when the three sources agree', () => {
    const out = build([row({ saleId: 's1', saleName: 'Anong', agencyId: 'a1' })]);
    expect(out[1].cells[13]).toBe('agree');
    expect(out[0].cells[13]).toBe('all agree');
  });

  it('counts disagreeing agencies on the salesperson row', () => {
    const out = build([
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a1', disagreement: ['x'] }),
      row({ saleId: 's1', saleName: 'Anong', agencyId: 'a2' }),
    ]);
    expect(out[0].cells[13]).toBe('1 of 2 disagree');
  });

  it('prefers the room status for "Latest", falls back to the deal stage, blank when neither', () => {
    const [, ctn] = build([row({
      saleId: 's1', saleName: 'A', agencyId: 'a1',
      ctn: { rooms: 1, booked: 1, latestStatus: 'Booked', latestAt: '2026-10-20T00:00:00Z' },
      deal: { total: 1, open: 0, won: 1, value: 0, latestStage: 'Won', latestAt: '2026-10-01T00:00:00Z' },
    })]);
    expect(ctn.cells[12]).toBe('Booked 2026-10-20');

    const [, dealOnly] = build([row({
      saleId: 's1', saleName: 'A', agencyId: 'a1',
      deal: { total: 1, open: 0, won: 1, value: 0, latestStage: 'Won', latestAt: '2026-10-01T00:00:00Z' },
    })]);
    expect(dealOnly.cells[12]).toBe('Won 2026-10-01');

    const [, nothing] = build([row({ saleId: 's1', saleName: 'A', agencyId: 'a1' })]);
    expect(nothing.cells[12]).toBe('');
  });
});

describe('the notes printed with the file', () => {
  const basis = ['counting rule', 'sources rule'];

  it('warn FIRST, and unmistakably, when the export was filtered', () => {
    // the file outlives the screen that explained which filter was on; without this a seller's
    // subtotal gets quoted in a meeting as their whole book
    const [first] = saleStatusNotes({ filtered: true, sellers: 3, agencyRows: 7, basis });
    expect(first).toContain('FILTERED EXPORT');
    expect(first).toContain('3 salespeople');
    expect(first).toContain('7 matching agencies');
    expect(first).toContain('NOT their whole book');
  });

  it('say so plainly when no filter was applied', () => {
    const [first] = saleStatusNotes({ filtered: false, sellers: 3, agencyRows: 7, basis });
    expect(first).toContain('no filter applied');
    expect(first).not.toContain('FILTERED');
  });

  it('carry the server\'s own counting rules rather than restating them', () => {
    expect(saleStatusNotes({ filtered: false, sellers: 1, agencyRows: 1, basis })).toEqual(
      expect.arrayContaining(basis),
    );
  });
});
