import * as ExcelJS from 'exceljs';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  CommissionFileError, fieldScore, guessMapping, mappingProblem, parseCommissionFile, readAmount, readDate, totalMismatch,
} from '../../src/mango-commission/mango-commission.parse';
import { MangoCommissionService, agentKey, readMapping } from '../../src/mango-commission/mango-commission.service';

/**
 * Mango commission, exported from Mango and imported here, per agency and day by day (owner,
 * 2026-12-05: "in all agency need to show the commission amount, connected to the Mango report, to
 * collect and pull the data history, and collect day by day" - "Export then import").
 */

const html = (head: string, body: string) => Buffer.from(`﻿<html><body><table>${head}${body}</table></body></html>`, 'utf8');
const tr = (...cells: string[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
const th = (...cells: string[]) => `<tr>${cells.map((c) => `<th>${c}</th>`).join('')}</tr>`;

const MANGO_HEAD = th('No.', 'Sale Code (Agent)', 'Sale (Agent)', 'Project', 'Unit/Room', 'Customer Name', 'Commission Date', 'Commission Amount', 'Remark');
const MANGO_FILE = html(MANGO_HEAD, [
  tr('Love It Wongamat', '', '', '', '', '', '', '', ''), // a group heading: no amount, not a line
  tr('1', 'AG24000051', 'At Home Real Estate Co., Ltd. (Agency)', 'Love It Wongamat', '408-409', 'Mr A', '01/12/2026', '45,000.00', 'first'),
  tr('2', 'AG24000051', 'At Home Real Estate Co., Ltd. (Agency)', 'Love It Wongamat', '512', 'Ms B', '02/12/2026', '30,000.50', ''),
  tr('3', 'IM20241394', 'Blue Sea Property (Agency)', 'Harmonia City Garden', 'B-201', 'Mr C', '02/12/2026', '(1,000.00)', 'clawback'),
  tr('4', 'IM20241394', 'Blue Sea Property (Agency)', 'Harmonia City Garden', 'B-202', 'Mr D', '', '2,000.00', 'no date'),
  tr('Total', '', '', '', '', '', '', '76,000.50', ''),
  tr('Grand Total', '', '', '', '', '', '', '76,000.50', ''),
].join(''));

describe('reading the export', () => {
  it('Mango’s HTML ".xls": columns found by name, group and total lines left alone, the total checked', async () => {
    const p = await parseCommissionFile(MANGO_FILE);
    expect(p.problem).toBeNull();
    expect(p.mapping).toMatchObject({
      date: 'Commission Date', amount: 'Commission Amount', agentCode: 'Sale Code (Agent)', agentName: 'Sale (Agent)',
      project: 'Project', unit: 'Unit/Room', customer: 'Customer Name', note: 'Remark',
    });
    expect(p.rows.map((r) => [r.date, r.amountSatang, r.agentCode])).toEqual([
      ['2026-12-01', 4500000, 'AG24000051'], ['2026-12-02', 3000050, 'AG24000051'], ['2026-12-02', -100000, 'IM20241394'],
    ]);
    expect(p).toMatchObject({ from: '2026-12-01', to: '2026-12-02', totalSatang: 7400050, fileTotalSatang: 7600050 });
    // the line with no date is not dropped quietly: it is listed, with its amount
    expect(p.skipped).toEqual([expect.objectContaining({ why: 'no date', amountSatang: 200000 })]);
    // and the file's total still agrees, because the skipped line is in it
    expect(totalMismatch(p)).toBeNull();
  });

  it('a file cut short no longer agrees with its own total, and says so', async () => {
    const short = html(MANGO_HEAD, [
      tr('1', 'AG1', 'A (Agency)', 'P', '1', 'X', '01/12/2026', '100.00', ''),
      tr('Grand Total', '', '', '', '', '', '', '500.00', ''),
    ].join(''));
    expect(totalMismatch(await parseCommissionFile(short))).toMatch(/add up to 100.00 but the file's total says 500.00/);
  });

  it('a heading spanning columns takes its names from the row below, as in Mango’s sales report', async () => {
    const f = Buffer.from(`<table>
      <tr><th>No.</th><th>Sale (Agent)</th><th colspan="3">Project / plot / room recommended</th><th>Paid Date</th><th>Commission</th></tr>
      <tr><th>Project</th><th>Area / Building</th><th>Unit/Room</th></tr>
      ${tr('1', 'Alpha (Agency)', 'Love It', 'A', '101', '05/12/2026', '1,500.00')}
    </table>`, 'utf8');
    const p = await parseCommissionFile(f);
    expect(p.headers).toEqual(['No.', 'Sale (Agent)', 'Project', 'Area / Building', 'Unit/Room', 'Paid Date', 'Commission']);
    expect(p.rows).toEqual([expect.objectContaining({ date: '2026-12-05', amountSatang: 150000, project: 'Love It', unit: '101', agentName: 'Alpha (Agency)' })]);
  });

  it('a CSV in Thai: Buddhist years, a rate column never taken for the amount, minus in brackets', async () => {
    const csv = Buffer.from([
      'ลำดับ,รหัสตัวแทน,ชื่อตัวแทน,โครงการ,อัตราค่าคอม %,ค่าคอมมิชชั่น,วันที่จ่าย',
      '1,AG1,"Alpha, Co. Ltd.",Love It,3,"12,000.00",05/12/2569',
      '2,AG2,Beta,Love It,3,(500),06/12/2569',
    ].join('\n'), 'utf8');
    const p = await parseCommissionFile(csv);
    expect(p.mapping).toMatchObject({ amount: 'ค่าคอมมิชชั่น', date: 'วันที่จ่าย', agentCode: 'รหัสตัวแทน', agentName: 'ชื่อตัวแทน', project: 'โครงการ' });
    expect(p.rows.map((r) => [r.date, r.amountSatang, r.agentName])).toEqual([['2026-12-05', 1200000, 'Alpha, Co. Ltd.'], ['2026-12-06', -50000, 'Beta']]);
  });

  it('a real .xlsx: dates and numbers as Excel keeps them', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Commission');
    ws.addRow(['Mango commission report']);
    ws.addRow([]);
    ws.addRow(['Agent Code', 'Agent Name', 'Payment Date', 'Net Commission']);
    ws.addRow(['AG9', 'Gamma (Agency)', new Date(Date.UTC(2026, 11, 3)), 2500.5]);
    ws.addRow(['Total', null, null, 2500.5]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const p = await parseCommissionFile(buf);
    expect(p.rows).toEqual([expect.objectContaining({ date: '2026-12-03', amountSatang: 250050, agentCode: 'AG9' })]);
    expect(p.fileTotalSatang).toBe(250050);
  });

  it('an agency whose name starts with "Total" is still a commission line', async () => {
    const f = Buffer.from(['Agent Name,Commission Date,Commission', 'Total Property Co.,05/12/2026,300', 'Total,,300'].join('\n'), 'utf8');
    const p = await parseCommissionFile(f);
    expect(p.rows).toEqual([expect.objectContaining({ agentName: 'Total Property Co.', amountSatang: 30000 })]);
    expect(p.fileTotalSatang).toBe(30000);
    // a Thai total line ("total" in Thai, no spaces after it) is a total line too
    const th = await parseCommissionFile(Buffer.from(['Agent Name,Commission Date,Commission', 'Alpha,05/12/2026,300', 'รวมทั้งสิ้น,,300'].join('\n'), 'utf8'));
    expect(th.rows).toHaveLength(1);
    expect(th.fileTotalSatang).toBe(30000);
  });

  it('columns it cannot place are offered to choose from, and read once chosen', async () => {
    const f = Buffer.from('Who,When,How much\nAlpha,05/12/2026,100\n', 'utf8');
    const first = await parseCommissionFile(f);
    expect(first.problem).toMatch(/Choose the column for/);
    expect(first.headers).toEqual(['Who', 'When', 'How much']);
    const chosen = await parseCommissionFile(f, { agentName: 'Who', date: 'When', amount: 'How much' });
    expect(chosen.problem).toBeNull();
    expect(chosen.rows).toEqual([expect.objectContaining({ agentName: 'Alpha', date: '2026-12-05', amountSatang: 10000 })]);
  });

  it('columns remembered from the last import that this file does not have are not forced on it', async () => {
    const p = await parseCommissionFile(MANGO_FILE, { agentName: 'Who', date: 'When', amount: 'How much' });
    expect(p.problem).toBeNull();
    expect(p.mapping.amount).toBe('Commission Amount');
  });

  it('what is not a table is refused with a reason', async () => {
    await expect(parseCommissionFile(Buffer.from(''))).rejects.toBeInstanceOf(CommissionFileError);
    await expect(parseCommissionFile(Buffer.from('<html><body>no table</body></html>'))).rejects.toThrow(/not a table/);
  });

  it('dates and amounts as they come', () => {
    expect(readDate('31/12/2026')).toBe('2026-12-31');
    expect(readDate('2026-12-31')).toBe('2026-12-31');
    expect(readDate('31-12-2569')).toBe('2026-12-31');
    expect(readDate('05/12/2026 14:30')).toBe('2026-12-05');
    expect(readDate('5 Dec 2026')).toBe('2026-12-05');
    expect(readDate('5 ธ.ค. 2569')).toBe('2026-12-05');
    expect(readDate('31/02/2026')).toBeNull();
    expect(readDate('soon')).toBeNull();
    expect(readAmount('฿12,500.00')).toBe(1250000);
    expect(readAmount('12500 บาท')).toBe(1250000);
    expect(readAmount('(1,000)')).toBe(-100000);
    expect(readAmount('-50.5')).toBe(-5050);
    expect(readAmount('')).toBeNull();
    expect(Number.isNaN(readAmount('n/a') as number)).toBe(true);
  });

  it('the columns: a rate is never the amount; the agent needs a code or a name; nothing chosen twice', () => {
    expect(fieldScore('amount', 'Commission %')).toBe(0);
    expect(fieldScore('amount', 'Commission Rate')).toBe(0);
    expect(guessMapping(['Sale Code (Agent)', 'Sale (Agent)', 'Book Date', 'Transfer Date(by Receipt)', 'Commission']).date).toBe('Transfer Date(by Receipt)');
    expect(mappingProblem({ date: 'D', amount: 'A' }, ['D', 'A'])).toMatch(/Agent code or Agent \/ agency name/);
    expect(mappingProblem({ date: 'D', amount: 'D', agentName: 'N' }, ['D', 'N'])).toMatch(/chosen for two things/);
    expect(mappingProblem({ date: 'D', amount: 'A', agentName: 'X' }, ['D', 'A'])).toMatch(/no column "X"/);
  });

  it('the columns sent from the page: known fields only, text only', () => {
    expect(readMapping('{"date":"D","amount":"A","evil":"x","agentName":5}')).toEqual({ date: 'D', amount: 'A' });
    expect(readMapping(undefined)).toBeUndefined();
    expect(() => readMapping('{not json')).toThrow(/could not be read/);
    expect(agentKey('AG1', 'Alpha')).toBe('code:AG1');
    expect(agentKey(null, 'Alpha Co., Ltd. (Agency)')).toBe('name:alpha');
    expect(agentKey(null, null)).toBe('');
  });
});

// ─── importing: replace, undo, per agency ─────────────────────────────────────

function fakeDb(agencies: { id: string; code: string; name: string }[], links: { agentCode: string; agencyId: string }[] = []) {
  const imports: any[] = [];
  const rows: any[] = [];
  let seq = 0;
  const t = (d: Date) => d.getTime();
  const match = (r: any, w: any = {}): boolean => Object.entries(w).every(([k, v]: [string, any]) => {
    if (k === 'OR') return (v as any[]).some((o) => match(r, o));
    if (k === 'date') return (!v.gte || t(r.date) >= t(v.gte)) && (!v.lte || t(r.date) <= t(v.lte));
    if (v && typeof v === 'object' && 'not' in v) return r[k] !== v.not;
    return (r[k] ?? null) === (v ?? null);
  });
  const db: any = {
    agency: { findMany: async () => agencies },
    agencySaleLink: { findMany: async () => links },
    mangoCommissionImport: {
      findFirst: async () => (imports.length ? imports[imports.length - 1] : null),
      create: async ({ data }: any) => { const r = { id: `imp${++seq}`, createdAt: new Date(2026, 11, 5, 0, seq), ...data }; imports.push(r); return r; },
      findMany: async () => [...imports].reverse(),
      delete: async ({ where }: any) => { imports.splice(imports.findIndex((i) => i.id === where.id), 1); },
    },
    mangoCommission: {
      aggregate: async ({ where }: any) => {
        const m = rows.filter((r) => match(r, where));
        return { _count: { _all: m.length }, _sum: { amount: m.length ? m.reduce((s, r) => s + Number(r.amount), 0) : null } };
      },
      updateMany: async ({ where, data }: any) => { const m = rows.filter((r) => match(r, where)); m.forEach((r) => Object.assign(r, data)); return { count: m.length }; },
      createMany: async ({ data }: any) => { for (const d of data) rows.push({ id: `row${++seq}`, replacedByImportId: null, ...d }); return { count: data.length }; },
      deleteMany: async ({ where }: any) => { for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1); },
      groupBy: async ({ by, where }: any) => {
        const g = new Map<string, any>();
        for (const r of rows.filter((x) => match(x, where))) {
          const k = by.map((b: string) => (r[b] instanceof Date ? r[b].toISOString() : String(r[b]))).join('|');
          const o = g.get(k) ?? { ...Object.fromEntries(by.map((b: string) => [b, r[b]])), _sum: { amount: 0 }, _count: { _all: 0 }, _max: { date: r.date } };
          o._sum.amount += Number(r.amount); o._count._all += 1;
          if (t(r.date) > t(o._max.date)) o._max.date = r.date;
          g.set(k, o);
        }
        return [...g.values()];
      },
      findMany: async ({ where }: any) => rows.filter((r) => match(r, where)).sort((a, b) => t(b.date) - t(a.date)),
      findFirst: async ({ where }: any) => rows.filter((r) => match(r, where)).sort((a, b) => t(a.date) - t(b.date))[0] ?? null,
    },
    $transaction: async (arg: any) => (typeof arg === 'function' ? arg(db) : Promise.all(arg)),
  };
  return { db, rows, imports };
}

const AGENCIES = [
  { id: 'a1', code: 'C001', name: 'At Home Real Estate Co., Ltd.' },
  { id: 'a2', code: 'C002', name: 'Seaside Homes' },
];
const user = { id: 'u1', name: 'Ann' } as any;
const file = (buf: Buffer, name = 'commission.xls') => ({ buffer: buf, originalname: name });
const LATER = html(MANGO_HEAD, [
  tr('1', 'AG24000051', 'At Home Real Estate Co., Ltd. (Agency)', 'Love It Wongamat', '601', 'Mr E', '02/12/2026', '10,000.00', 'corrected'),
  tr('2', 'IM20241394', 'Blue Sea Property (Agency)', 'Harmonia City Garden', 'B-301', 'Mr F', '03/12/2026', '5,000.00', ''),
  tr('Grand Total', '', '', '', '', '', '', '15,000.00', ''),
].join(''));

describe('importing day by day', () => {
  it('the preview writes nothing, and says which Mango agents are which agencies', async () => {
    const { db, rows, imports } = fakeDb(AGENCIES, [{ agentCode: 'IM20241394', agencyId: 'a2' }]);
    const svc = new MangoCommissionService(db);
    const p: any = await svc.preview(file(MANGO_FILE), undefined);
    expect(rows).toHaveLength(0);
    expect(imports).toHaveLength(0);
    expect(p).toMatchObject({ ready: true, lines: 3, total: 74000.5, from: '2026-12-01', to: '2026-12-02', replaces: { rows: 0, total: 0 } });
    expect(p.agents.map((a: any) => [a.agentCode, a.link.status, a.link.agency?.id, !!a.link.manual])).toEqual([
      ['AG24000051', 'linked', 'a1', false], // matched by name
      ['IM20241394', 'linked', 'a2', true], // linked by hand on Agency Sales
    ]);
    expect(p.skipped.count).toBe(1);
  });

  it('importing days already imported replaces them - never counted twice - and undo brings them back', async () => {
    const { db, rows } = fakeDb(AGENCIES, [{ agentCode: 'IM20241394', agencyId: 'a2' }]);
    const svc = new MangoCommissionService(db);
    const first = await svc.upload(file(MANGO_FILE), undefined, user);
    expect(first).toMatchObject({ lines: 3, total: 74000.5, from: '2026-12-01', to: '2026-12-02', replaced: { rows: 0 } });

    // the second file covers 2 - 3 December: the two lines of 2 December from the first file stop counting
    const preview: any = await svc.preview(file(LATER), undefined);
    expect(preview.replaces).toEqual({ rows: 2, total: 29000.5 });
    const second = await svc.upload(file(LATER), undefined, user);
    expect(second.replaced).toEqual({ rows: 2, total: 29000.5 });
    const counted = rows.filter((r) => r.replacedByImportId === null);
    expect(counted.map((r) => Number(r.amount)).sort((a, b) => a - b)).toEqual([5000, 10000, 45000]);

    const daily = await svc.daily({ from: '2026-12-01', to: '2026-12-31' });
    expect(daily.total).toBe(60000);
    expect(daily.days.map((d) => [d.date, d.total])).toEqual([['2026-12-03', 5000], ['2026-12-02', 10000], ['2026-12-01', 45000]]);
    expect(daily.agencies.map((a) => [a.agencyId, a.total])).toEqual([['a1', 55000], ['a2', 5000]]);

    // only the newest import can be undone; undoing it brings back what it replaced
    await expect(svc.removeImport(first.id, user)).rejects.toThrow(/Only the most recent import/);
    await svc.removeImport(second.id, user);
    const back = await svc.daily({ from: '2026-12-01', to: '2026-12-31' });
    expect(back.total).toBe(74000.5);
    expect(back.days.map((d) => [d.date, d.total])).toEqual([['2026-12-02', 29000.5], ['2026-12-01', 45000]]);
  });

  it('per agency: only the lines of the Mango agents that are this agency, day by day and month by month', async () => {
    const { db } = fakeDb(AGENCIES, [{ agentCode: 'IM20241394', agencyId: 'a2' }]);
    const svc = new MangoCommissionService(db);
    await svc.upload(file(MANGO_FILE), undefined, user);
    const a1 = await svc.forAgency('a1', {});
    expect(a1.total).toBe(75000.5);
    expect(a1.agents).toEqual([{ agentCode: 'AG24000051', name: 'At Home Real Estate Co., Ltd.', manual: false }]);
    expect(a1.days.map((d) => d.date)).toEqual(['2026-12-02', '2026-12-01']);
    expect(a1.months).toEqual([{ month: '2026-12', total: 75000.5 }]);
    expect(a1.rows.every((r) => r.agent === 'At Home Real Estate Co., Ltd.')).toBe(true);

    const all = await svc.byAgency();
    expect(all.agencies.a1.total).toBe(75000.5);
    expect(all.agencies.a2.total).toBe(-1000);
  });

  it('an agent with no agency is imported anyway, shown as not linked, and counts once it is linked', async () => {
    const { db } = fakeDb(AGENCIES); // no hand link for Blue Sea
    const svc = new MangoCommissionService(db);
    await svc.upload(file(MANGO_FILE), undefined, user);
    const before = await svc.daily({ from: '2026-12-01', to: '2026-12-31' });
    expect(before.notLinked).toEqual([expect.objectContaining({ agentCode: 'IM20241394', total: -1000, why: 'No agency with this name' })]);
    // linked by hand later on Agency Sales: the lines already imported now count for the agency
    db.agencySaleLink.findMany = async () => [{ agentCode: 'IM20241394', agencyId: 'a2' }];
    const after = await svc.daily({ from: '2026-12-01', to: '2026-12-31' });
    expect(after.notLinked).toEqual([]);
    expect(after.agencies.find((a) => a.agencyId === 'a2')?.total).toBe(-1000);
  });

  it('a file whose total does not agree is not imported', async () => {
    const { db, rows } = fakeDb(AGENCIES);
    const svc = new MangoCommissionService(db);
    const short = html(MANGO_HEAD, [
      tr('1', 'AG1', 'A (Agency)', 'P', '1', 'X', '01/12/2026', '100.00', ''),
      tr('Grand Total', '', '', '', '', '', '', '500.00', ''),
    ].join(''));
    await expect(svc.upload(file(short), undefined, user)).rejects.toThrow(/file's total says 500.00/);
    expect(rows).toHaveLength(0);
  });
});

describe('where it shows', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');

  it('a Mango Commission section on Agencies, for the roles that see Agency Sales', () => {
    expect(WEB('pages', 'AgencyHub.tsx')).toContain("{ key: 'commission', label: 'Mango Commission', render: () => <MangoCommissionPage /> }");
  });

  it('on every agency: its Commission tab, and a column on the agency list', () => {
    expect(WEB('components', 'agency', 'AgencyCommissionTab.tsx')).toContain('{can(user, MANGO_COMMISSION_ROLES) && <AgencyMangoCommission agencyId={agencyId} />}');
    const list = WEB('pages', 'AgenciesPage.tsx');
    expect(list).toContain("api.get<{ agencies: Record<string, { total: number; month: number; lastDate: string | null }> }>('/mango-commission/by-agency')");
    expect(list).toContain('Mango commission');
  });

  it('the server keeps it to managers and admins', () => {
    const ctrl = readFileSync(join(__dirname, '../../src/mango-commission/mango-commission.controller.ts'), 'utf8');
    expect(ctrl).toContain("@Roles('manager', 'super_admin', 'admin')");
  });
});
