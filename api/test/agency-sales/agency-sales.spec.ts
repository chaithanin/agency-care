import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  COLUMNS, mangoDate, parseMangoSalesReport, satang, totalTolerance, unitCount,
} from '../../src/agency-sales/mango-sales-report.parse';
import {
  AGENCY_SALES_DEFINITION, NO_AGENT_LABEL, displayAgentName, linkerFor, nameKey, summarise,
} from '../../src/agency-sales/agency-sales.rules';
import { AgencySalesService } from '../../src/agency-sales/agency-sales.service';

/**
 * Agency Sales - the Mango sales report by agency (owner, 2026-11-20).
 *
 * The fixture is built in the shape of Mango's real export (checked against the Love It and
 * Harmonia files of 2026-11-19): an HTML page named .xls, a BOM, Angular comments everywhere, a
 * 3-column "Project / plot / room recommended" heading, a project group row, Total and Grand Total.
 * The real files are not committed - they carry customer names.
 */
const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');

type Row = Partial<Record<keyof typeof COLUMNS, string>>;
const ORDER: (keyof typeof COLUMNS)[] = [
  'no', 'agentCode', 'agentName', 'customerName', 'customerType', 'unitStatus', 'project', 'building', 'unit',
  'bookDate', 'contractDate', 'transferDate', 'price', 'saleStaff', 'paidAmount', 'cancelStatus', 'originalUnit',
];
const td = (v: string) => `<td class="ng-binding"><!-- ngIf: x --><span ng-bind="x.v">${v}</span></td>`;
function mango(rows: Row[], opts: { grandTotal?: string | null; header1?: string[] } = {}) {
  const h1 = opts.header1 ?? [
    'No.', 'Sale Code (Agent)', 'Sale (Agent)', 'Customer Name', COLUMNS.customerType, COLUMNS.unitStatus,
    'Project / plot / room recommended', 'Book Date', 'Contract Date(by Receipt)', 'Transfer Date(by Receipt)',
    'Price by contract', 'Sale (Old)', COLUMNS.paidAmount, 'Cancel Status', 'Unit/Room (Original)',
  ];
  const head = `<tr align="center" class="active">${h1.map((h) => (h === 'Project / plot / room recommended'
    ? `<th colspan="3"><span>${h}</span></th>` : `<th rowspan="2"><span ng-bind="ui.x || 'y'">${h}</span></th>`)).join('')}</tr>
    <tr align="center" class="active"><th>Project</th><th>Area / Building</th><th>Unit/Room</th></tr>`;
  const sum = rows.reduce((s, r) => s + Number((r.price ?? '0').replace(/,/g, '')), 0);
  const gt = opts.grandTotal === undefined ? sum.toLocaleString('en-US', { minimumFractionDigits: 2 }) : opts.grandTotal;
  const body = rows.map((r) => `<tr ng-repeat="x in z.group_data" class="data_row">${ORDER.map((k) => td(r[k] ?? '')).join('\n')}</tr>`).join('\n');
  const totals = gt === null ? '' : `<tr class="text-bold"><td colspan="9">Total</td><td></td><td></td><td></td><td>${gt}</td><td></td></tr>
    <tr class="text-bold"><td colspan="9"><span>Grand Total</span></td><!-- ngIf: a --><td class="active"></td><td></td><td></td><td align="right">${gt}</td><td></td></tr>`;
  return `﻿<html><head><meta http-equiv="Content-type" content="text/html;charset=utf-8" /></head><body>
    <table class="data_t"><thead>${head}</thead><tbody>
    <tr ng-repeat-start="z in data"><td colspan="17">Love It Wongamat Beach Pattaya</td><td></td></tr>
    ${body}${totals}</tbody></table></body></html>`;
}
const row = (over: Row = {}): Row => ({
  no: '1', agentCode: 'AG24000051', agentName: 'At Home Real Estate Co., Ltd. (Agency)', customerName: 'Mr.Test Buyer',
  customerType: 'foreign', unitStatus: 'Down', project: 'Love It Wongamat Beach Pattaya', building: 'A', unit: '512',
  bookDate: '04/05/2026', contractDate: '15/05/2026', transferDate: '', price: '4,100,000.00', saleStaff: 'MRS ANNA (ANNA)',
  paidAmount: '1,230,557.00', cancelStatus: '', originalUnit: '', ...over,
});

describe('reading the Mango export', () => {
  it('reads every field of a row, by column name', () => {
    const r = parseMangoSalesReport(Buffer.from(mango([row()]), 'utf8'));
    expect(r.projects).toEqual(['Love It Wongamat Beach Pattaya']);
    expect(r.rows).toEqual([{
      rowNo: 1, agentCode: 'AG24000051', agentName: 'At Home Real Estate Co., Ltd. (Agency)', customerName: 'Mr.Test Buyer',
      customerType: 'foreign', unitStatus: 'Down', project: 'Love It Wongamat Beach Pattaya', building: 'A', unit: '512', units: 1,
      bookDate: '2026-05-04', contractDate: '2026-05-15', transferDate: null, priceSatang: 410000000, saleStaff: 'MRS ANNA (ANNA)',
      paidSatang: 123055700, cancelStatus: null, originalUnit: null,
    }]);
  });
  it('skips the project group row and the Total lines; reads the Grand Total', () => {
    const r = parseMangoSalesReport(mango([row(), row({ no: '2', unit: '513', price: '1,000.50' })]));
    expect(r.rows.map((x) => x.rowNo)).toEqual([1, 2]);
    expect(r.grandTotalSatang).toBe(410000000 + 100050);
  });
  it('keeps a row with no agent - it is counted, not dropped', () => {
    const r = parseMangoSalesReport(mango([row({ agentCode: '', agentName: '' })]));
    expect(r.rows[0].agentCode).toBeNull();
  });
  it('a cancelled row is still a row', () => {
    const r = parseMangoSalesReport(mango([row({ cancelStatus: 'cancelled' })]));
    expect(r.rows[0].cancelStatus).toBe('cancelled');
  });
});

describe('refusing a file that is not the whole report', () => {
  it('rows that do not add up to the Grand Total', () => {
    expect(() => parseMangoSalesReport(mango([row()], { grandTotal: '9,100,000.00' }))).toThrow(/Rows are missing/);
  });
  it('but Mango rounding of half a satang a row is allowed (Harmonia: .50 against .48)', () => {
    expect(totalTolerance(518)).toBe(259);
    expect(() => parseMangoSalesReport(mango([row(), row({ no: '2', unit: '9' })], { grandTotal: '8,199,999.99' }))).not.toThrow();
    expect(() => parseMangoSalesReport(mango([row(), row({ no: '2', unit: '9' })], { grandTotal: '8,199,999.97' }))).toThrow(/Grand Total/);
  });
  it('no Grand Total line at all', () => {
    expect(() => parseMangoSalesReport(mango([row()], { grandTotal: null }))).toThrow(/no Grand Total/);
  });
  it('an .xlsx saved from Excel', () => {
    expect(() => parseMangoSalesReport(Buffer.from([0x50, 0x4b, 3, 4, 0]))).toThrow(/\.xlsx/);
  });
  it('some other table', () => {
    expect(() => parseMangoSalesReport('<table><tr><td>a</td></tr></table>')).toThrow(/not the Mango sales report/);
  });
  it('a missing required column is named', () => {
    const h = ['No.', 'Sale Code (Agent)', 'Sale (Agent)', 'Customer Name', 'x', 'y', 'Project / plot / room recommended', 'Book Date', 'a', 'b', 'Contract price', 'c', 'd', 'e', 'f'];
    expect(() => parseMangoSalesReport(mango([row()], { header1: h }))).toThrow(/"Price by contract"/);
  });
  it('a bad date is refused with its row number, not stored as a guess', () => {
    expect(() => parseMangoSalesReport(mango([row({ no: '7', bookDate: '31/02/2026' })]))).toThrow(/Row 7: Book Date "31\/02\/2026" is not a real date/);
  });
});

describe('the small rules', () => {
  it('two adjoining rooms on one booking are two units', () => {
    expect(unitCount('408-409')).toBe(2);
    expect(unitCount('819-820')).toBe(2);
    expect(unitCount('512')).toBe(1);
  });
  it('controls: a dash that is not a short run of rooms stays one unit', () => {
    expect(unitCount('A-12')).toBe(1);
    expect(unitCount('409-408')).toBe(1);
    expect(unitCount('100-900')).toBe(1);
    expect(unitCount('99-100')).toBe(1);
  });
  it('dates are dd/mm/yyyy; amounts are exact in satang', () => {
    expect(mangoDate('04/05/2026', 'd', 1)).toBe('2026-05-04');
    expect(mangoDate('', 'd', 1)).toBeNull();
    expect(satang('1,131,748,368.48', 'p', 1)).toBe(113174836848);
    expect(satang('2,708,340', 'p', 1)).toBe(270834000);
    expect(() => satang('abc', 'p', 1)).toThrow();
  });
});

describe('matching a Mango agent to the agency register', () => {
  const link = linkerFor([
    { id: 'a1', code: 'C001', name: 'At Home Real Estate Co.,Ltd' },
    { id: 'a2', code: 'C002', name: 'TL&J Real Estate Co., Ltd.' },
    { id: 'a3', code: 'C003', name: 'TL and J Real Estate' },
  ]);
  it('by name, ignoring the (Agency) suffix, company suffixes and punctuation', () => {
    expect(displayAgentName('At Home Real Estate Co., Ltd. (Agency)')).toBe('At Home Real Estate Co., Ltd.');
    expect(nameKey('At Home Real Estate Co., Ltd. (Agency)')).toBe(nameKey('At Home Real Estate Co.,Ltd'));
    expect(link('At Home Real Estate Co., Ltd. (Agency)')).toEqual({ status: 'linked', agency: { id: 'a1', code: 'C001', name: 'At Home Real Estate Co.,Ltd' } });
  });
  it('two register agencies with the name: no link, and it says how many', () => {
    expect(link('TL&J Real Estate Co.,Ltd. (Agency)')).toEqual({ status: 'ambiguous', count: 2 });
  });
  it('not in the register', () => {
    expect(link('Walk In-Online Team (Agency)')).toEqual({ status: 'not_found' });
    expect(link('')).toEqual({ status: 'not_found' });
  });
});

describe('the summary: every row counts (owner, 2026-11-20)', () => {
  const s = (agentCode: string | null, units: number, bookDate: string, extra: Partial<{ agentName: string; cancelStatus: string; project: string; priceSatang: number }> = {}) => ({
    agentCode, agentName: extra.agentName ?? `${agentCode} name (Agency)`, project: extra.project ?? 'Love It', units, bookDate,
    priceSatang: extra.priceSatang ?? 100, cancelStatus: extra.cancelStatus ?? null,
  });
  const rows = [
    s('AG1', 1, '2026-05-04'),
    s('AG1', 2, '2026-06-01', { cancelStatus: 'cancelled', agentName: 'New spelling (Agency)', project: 'Harmonia' }),
    s('AG2', 1, '2026-07-01'),
    s(null, 1, '2026-08-01'),
  ];
  const { lines, totals } = summarise(rows);
  it('cancelled rows are inside the units and bookings, and counted beside them', () => {
    const ag1 = lines.find((l) => l.agentCode === 'AG1')!;
    expect(ag1).toMatchObject({ units: 3, bookings: 2, cancelled: 1, firstSale: '2026-05-04', lastSale: '2026-06-01', projects: ['Harmonia', 'Love It'] });
    expect(AGENCY_SALES_DEFINITION).toMatch(/including bookings later cancelled/);
  });
  it('grouped by Mango code; the line carries the name on the latest booking', () => {
    expect(lines.find((l) => l.agentCode === 'AG1')!.name).toBe('New spelling');
  });
  it('rows with no agent have their own line - and the total is the total of every row', () => {
    expect(lines.find((l) => l.agentCode === '')!.name).toBe(NO_AGENT_LABEL);
    expect(totals).toEqual({ agencies: 2, units: 5, bookings: 4, cancelled: 1, valueSatang: 400 });
    expect(lines.reduce((n, l) => n + l.units, 0)).toBe(totals.units);
  });
  it('most units first', () => {
    expect(lines[0].agentCode).toBe('AG1');
  });
});

describe('the service', () => {
  const imports = [
    { id: 'i3', project: 'Love It', createdAt: new Date('2026-11-20T03:00:00Z'), rowCount: 2, units: 2 },
    { id: 'i2', project: 'Harmonia', createdAt: new Date('2026-11-20T02:00:00Z'), rowCount: 5, units: 5 },
    { id: 'i1', project: 'Love It', createdAt: new Date('2026-11-19T02:00:00Z'), rowCount: 9, units: 9 },
  ];
  const prisma = () => {
    const p: any = {
      agencySaleImport: { findMany: jest.fn(async () => imports), create: jest.fn(async ({ data }: any) => ({ id: `new-${data.project}`, ...data })) },
      agencySale: { findMany: jest.fn(async () => []), createMany: jest.fn(async () => ({ count: 1 })) },
      agency: { findMany: jest.fn(async () => []) },
      agencySaleLink: { findMany: jest.fn(async () => []) },
      $queryRaw: jest.fn(async () => []),
    };
    p.$transaction = jest.fn(async (fn: any) => fn(p));
    return p;
  };
  it('shows each project\'s most recent upload only', async () => {
    const p = prisma();
    await new AgencySalesService(p).summary({});
    expect(p.agencySale.findMany.mock.calls[0][0].where.importId).toEqual({ in: ['i3', 'i2'] });
  });
  it('a project filter narrows to that project\'s upload; a backwards range is refused', async () => {
    const p = prisma();
    await new AgencySalesService(p).summary({ project: 'Harmonia', from: '2026-01-01', to: '2026-01-31' });
    expect(p.agencySale.findMany.mock.calls[0][0].where).toMatchObject({ importId: { in: ['i2'] }, bookDate: { gte: new Date('2026-01-01T00:00:00Z'), lt: new Date('2026-02-01T00:00:00Z') } });
    await expect(new AgencySalesService(prisma()).summary({ from: '2026-02-01', to: '2026-01-01' })).rejects.toThrow(/starts after it ends/);
  });
  it('an upload adds a new upload per project and never deletes the old one', async () => {
    const p = prisma();
    const res = await new AgencySalesService(p).upload({ buffer: Buffer.from(mango([row(), row({ no: '2', unit: '408-409' })])), originalname: 'r.xls' }, { id: 'u1', name: 'Owner' } as any);
    expect(res.imports).toEqual([{ id: 'new-Love It Wongamat Beach Pattaya', project: 'Love It Wongamat Beach Pattaya', rows: 2, units: 3 }]);
    expect(p.agencySaleImport.create.mock.calls[0][0].data).toMatchObject({ rowCount: 2, units: 3, uploadedById: 'u1', uploadedByName: 'Owner', fileName: 'r.xls' });
    const data = p.agencySale.createMany.mock.calls[0][0].data;
    expect(data[1]).toMatchObject({ unit: '408-409', units: 2, bookDate: new Date('2026-05-04T00:00:00Z') });
    expect(String(data[0].price)).toBe('4100000');
    expect(p.agencySale.deleteMany).toBeUndefined();
  });
  it('a bad file is a 400 with the reason, and nothing is written', async () => {
    const p = prisma();
    await expect(new AgencySalesService(p).upload({ buffer: Buffer.from('<p>no</p>'), originalname: 'x' }, { id: 'u' } as any)).rejects.toThrow(/No table found/);
    expect(p.agencySaleImport.create).not.toHaveBeenCalled();
  });
});

describe('wiring', () => {
  const ctl = read('api', 'src', 'agency-sales', 'agency-sales.controller.ts');
  it('managers and admins only, for every route (owner)', () => {
    expect(ctl).toContain("@Controller('agency-sales')\n@Roles('manager', 'super_admin', 'admin')");
    expect(ctl).not.toMatch(/@Roles\(\)/);
  });
  it('the module is registered and the tables are created at boot', () => {
    expect(read('api', 'src', 'app.module.ts')).toContain('AgencySalesModule,');
    const boot = read('api', 'src', 'prisma', 'prisma.service.ts');
    expect(boot).toContain('CREATE TABLE IF NOT EXISTS "agency_sale_imports"');
    expect(boot).toContain('REFERENCES "agency_sale_imports"("id") ON DELETE CASCADE');
  });
});
