/**
 * Mango RE sales (owner, 2026-10-17: "ต่อ Mango เข้า Agency Care ทำวิธีเดียวกับ CollectPro").
 *
 * The question behind this feature: sales said 69 rooms last month, Agency Care showed 10. The 10
 * was right for what Agency Care contained; the sales live in Mango across MG1–MG4, and Agency Care
 * could not see any of them.
 *
 * The rules are tested on a real Mango transaction row — the field names and shapes are taken from
 * CollectPro's probe output against the live system, not invented — because the things that go
 * wrong here go wrong SILENTLY: a wrong date basis gives a plausible number for the wrong month,
 * and a cancelled sale counted as sold is a figure nobody can disprove in a meeting.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  BASIS_LABEL, SOLD_BASES, basisNote, buildRegistry, bySeller, byProject, cancelledIn, clean,
  dateOf, isBuildingRow, isSoldBasis, num, saleRow, sellerKeyOf, soldIn, totals,
} from '../../src/integrations/mango-re/mango-sales.rules';
import type { MangoSaleRow } from '../../src/integrations/mango-re/mango-sales.rules';
import { mangoConnected, mangoCredentials, mangoMaincodes } from '../../src/integrations/mango-re/mango-re.client';
import { MANGO_SYNC_ROLES } from '../../src/integrations/mango-re/mango-sales.service';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const CLIENT = SRC('integrations', 'mango-re', 'mango-re.client.ts');
const SERVICE = SRC('integrations', 'mango-re', 'mango-sales.service.ts');
const CONTROLLER = SRC('integrations', 'mango-re', 'mango-sales.controller.ts');
const MODULE = SRC('integrations', 'mango-re', 'mango-re.module.ts');
const APP = SRC('app.module.ts');
const MIGRATION = SRC('prisma', 'prisma.service.ts');
const SCHEMA = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
const TAB = WEB('pages', 'OneReportTab.tsx');
const RULES = SRC('integrations', 'mango-re', 'mango-sales.rules.ts');

// A real row, as Mango sends it (CollectPro probe, MG1)
const TX = {
  maincode: 'MG1',
  docno: 'RD2024070148',
  book_number: 'B2024040001',
  contract_number: 'C2024040003',
  book_date: '2024-04-01T00:00:00+07:00',
  contract_start_date: '2024-04-01T00:00:00+07:00',
  transfer_date: '2024-04-24T00:00:00+07:00',
  cancel_date: null,
  cancel_status: null,
  cancel_docno: null,
  active: 'Y',
  customer_code: 'CM24000020',
  customer_name: 'Mrs.Sairung Srisuchat',
  pre_event: '0014972017',
  pre_event2: '2017001',
  salecode: 'SM000143',
  salename: 'MS  LENNIE MURILLO-ZERRUDO (LENNIE)',
  amount: 2850000.0459,
  disamount: 390000.05,
  netamount: 2459999.9959,
};

const REGISTRY_ROWS = [
  { maincode: 'MG1', pre_event: '00102017', pre_event2: '2017001', projrunno: 0, pre_des: 'Olympus City Garden', room: null, area_code: '0' },
  { maincode: 'MG1', pre_event: '00112017', pre_event2: '2017001', projrunno: 1, pre_des: 'Olympus City Garden - Apollo', room: 'Apollo', area_code: 'APOLLO', area_name: 'Building A' },
  { maincode: 'MG1', pre_event: '0014972017', pre_event2: '2017001', projrunno: 2, pre_des: 'Olympus City Garden', room: '1722', area_code: 'APOLLO', area_name: 'Building A', unit_type_name: '1 Bedroom' },
];
const reg = buildRegistry(REGISTRY_ROWS as never);

const inMonth = (y: number, m: number) => [new Date(Date.UTC(y, m - 1, 1)), new Date(Date.UTC(y, m, 1))] as const;

describe('one Mango transaction becomes one sale row', () => {
  const row = saleRow(TX as never, reg)!;

  it('with the project name and the ROOM number, not the building', () => {
    expect(row.projectName).toBe('Olympus City Garden');
    expect(row.room).toBe('1722');
    expect(row.building).toBe('Building A');
    expect(row.roomType).toBe('1 Bedroom');
  });

  it('a building row is never read as a room number', () => {
    // "Apollo" in a column of 1722s looks like a data fault on every screen that shows it
    expect(isBuildingRow(REGISTRY_ROWS[1] as never)).toBe(true);
    expect(isBuildingRow(REGISTRY_ROWS[2] as never)).toBe(false);
    expect(isBuildingRow(undefined)).toBe(true);
  });

  it('the price is net of the discount, and the parts are kept so it can be checked', () => {
    expect(row.netAmount).toBe(2460000);
    expect(row.amount).toBe(2850000.05);
    expect(row.discount).toBe(390000.05);
  });

  it('the seller name is kept exactly as Mango spells it', () => {
    expect(row.saleName).toBe('MS LENNIE MURILLO-ZERRUDO (LENNIE)'.replace('MS ', 'MS  ').trim());
    expect(row.saleCode).toBe('SM000143');
  });

  it('all three dates are kept, because they mean different things', () => {
    expect(row.bookDate?.toISOString().slice(0, 10)).toBe('2024-03-31'); // +07:00 → UTC
    expect(row.contractDate).toBeTruthy();
    expect(row.transferDate?.toISOString().slice(0, 10)).toBe('2024-04-23');
  });

  it('a row with no docno is dropped, because nothing could re-sync it idempotently', () => {
    expect(saleRow({ ...TX, docno: '' } as never, reg)).toBeNull();
  });

  it('zero-width junk in Mango text is removed before anything compares it', () => {
    expect(clean('MG1​')).toBe('MG1');
    expect(num('2,459,999.9959')).toBe(2460000);
    expect(num(null)).toBe(0);
  });
});

describe('which date means "sold" is a stated choice', () => {
  const row = saleRow(TX as never, reg)!;

  it('three bases, and booked is the default', () => {
    expect(SOLD_BASES).toEqual(['book', 'contract', 'transfer']);
    expect(isSoldBasis('book')).toBe(true);
    expect(isSoldBasis('whenever')).toBe(false);
    expect(BASIS_LABEL.book).toMatch(/what the sales team counts/);
    expect(SERVICE).toContain("isSoldBasis(q.basis) ? q.basis : 'book'");
  });

  it('and each basis really picks its own date', () => {
    expect(dateOf(row, 'book')).toEqual(row.bookDate);
    expect(dateOf(row, 'contract')).toEqual(row.contractDate);
    expect(dateOf(row, 'transfer')).toEqual(row.transferDate);
  });

  it('so the same row falls in different months depending on the basis', () => {
    const late = saleRow({ ...TX, book_date: '2026-09-10T00:00:00+07:00', transfer_date: '2026-10-20T00:00:00+07:00' } as never, reg)!;
    const [sepFrom, sepTo] = inMonth(2026, 9);
    const [octFrom, octTo] = inMonth(2026, 10);
    expect(soldIn([late], 'book', sepFrom, sepTo)).toHaveLength(1);
    expect(soldIn([late], 'transfer', sepFrom, sepTo)).toHaveLength(0);
    expect(soldIn([late], 'transfer', octFrom, octTo)).toHaveLength(1);
  });

  it('a row missing the chosen date is in no month, and is counted aloud rather than dropped', () => {
    const noTransfer = saleRow({ ...TX, transfer_date: null } as never, reg)!;
    const [from, to] = inMonth(2024, 4);
    expect(soldIn([noTransfer], 'transfer', from, to)).toHaveLength(0);
    expect(totals([noTransfer], 'transfer', from, to).noDate).toBe(1);
  });
});

describe('a cancelled sale is not a sale', () => {
  const [from, to] = inMonth(2026, 9);
  const sold = { ...TX, book_date: '2026-09-05T00:00:00+07:00' };

  it('cancelled by date, by status, or by document — any one of them counts', () => {
    for (const patch of [{ cancel_date: '2026-09-20T00:00:00+07:00' }, { cancel_status: 'Y' }, { cancel_docno: 'X1' }]) {
      const row = saleRow({ ...sold, ...patch } as never, reg)!;
      expect(row.cancelled).toBe(true);
      expect(soldIn([row], 'book', from, to)).toHaveLength(0);
    }
  });

  it('and it is reported separately, not silently removed', () => {
    const row = saleRow({ ...sold, cancel_date: '2026-09-20T00:00:00+07:00' } as never, reg)!;
    expect(cancelledIn([row], from, to)).toHaveLength(1);
    const t = totals([row], 'book', from, to);
    expect(t.rooms).toBe(0);
    expect(t.cancelled).toBe(1);
    expect(t.cancelledValue).toBe(2460000);
  });
});

describe('the figures', () => {
  const [from, to] = inMonth(2026, 9);
  const mk = (over: Record<string, unknown>) => saleRow({ ...TX, book_date: '2026-09-05T00:00:00+07:00', ...over } as never, reg)!;
  const rows = [
    mk({ docno: 'A1' }),
    mk({ docno: 'A2', salename: 'K.Ben', netamount: 1_000_000, pre_event2: '2018001' }),
    mk({ docno: 'A3', salename: 'K.Ben', netamount: 2_000_000 }),
    mk({ docno: 'A4', maincode: 'MG2', salename: null, netamount: 500_000 }),
    mk({ docno: 'A5', book_date: '2026-08-02T00:00:00+07:00' }), // another month
  ];

  it('count rooms, value, sellers, projects and companies for the period only', () => {
    const t = totals(rows, 'book', from, to);
    expect(t.rooms).toBe(4);
    expect(t.value).toBe(5_960_000);
    // Lennie, Ben, and the row whose name is blank but whose sale CODE identifies a third person —
    // a missing name is not a missing seller, and collapsing them would undercount the team.
    expect(t.sellers).toBe(3);
    expect(t.companies).toBe(2);
  });

  it('per seller, biggest value first, with our own person when the name is mapped', () => {
    const resolve = (n: string | null) => (n === 'K.Ben' ? { userId: 'u-ben', userName: 'Ben' } : { userId: null, userName: null });
    const sold = soldIn(rows, 'book', from, to);
    const list = bySeller(sold, resolve);
    expect(list[0].saleName).toBe('K.Ben');
    expect(list[0].rooms).toBe(2);
    expect(list[0].value).toBe(3_000_000);
    expect(list[0].userName).toBe('Ben');
    // an unmapped Mango name still appears, with no person against it
    expect(list.find((s) => s.saleName.includes('LENNIE'))?.userName).toBeNull();
  });

  it('a row with no seller at all is kept under a named row, never dropped', () => {
    const sold = soldIn(rows, 'book', from, to);
    const list = bySeller(sold, () => ({ userId: null, userName: null }));
    expect(list.some((s) => s.saleName === 'SM000143' || s.saleName === '(no seller on the record)')).toBe(true);
    expect(list.reduce((n, s) => n + s.rooms, 0)).toBe(4);
  });

  it('per project, and a project is per company', () => {
    const sold = soldIn(rows, 'book', from, to);
    const list = byProject(sold);
    expect(list.reduce((n, p) => n + p.rooms, 0)).toBe(4);
    expect(new Set(list.map((p) => p.maincode))).toEqual(new Set(['MG1', 'MG2']));
  });

  it('and the note on the page says which basis produced them', () => {
    const t = totals(rows, 'book', from, to);
    const note = basisNote('book', t);
    expect(note).toContain('4 rooms counted on');
    expect(note).toContain('booked');
    expect(note).toContain('three dates');
  });
});

describe('the connection is CollectPro’s, not a new one', () => {
  it('the same login mechanics, ported deliberately', () => {
    for (const bit of ['authentication/login_do', 'api/public/AuthStatus', "redirect: 'manual'", 'getSetCookie']) {
      expect(CLIENT).toContain(bit);
    }
  });

  it('the same four companies, from the same env var', () => {
    expect(mangoMaincodes({ MANGO_MAINCODE: undefined })).toEqual(['MG1', 'MG2', 'MG3', 'MG4']);
    expect(mangoMaincodes({ MANGO_MAINCODE: 'MG1, MG3' })).toEqual(['MG1', 'MG3']);
  });

  it('credentials are trimmed, because a secret from a file carries a newline', () => {
    expect(mangoCredentials({ MANGO_USER: 'bot\n', MANGO_PASS: 'pw\r\n' })).toEqual({ user: 'bot', pass: 'pw' });
    expect(mangoConnected({ MANGO_USER: 'bot', MANGO_PASS: '' })).toBe(false);
    expect(mangoConnected({ MANGO_USER: 'bot', MANGO_PASS: 'pw' })).toBe(true);
  });

  it('the same two endpoints CollectPro reads', () => {
    expect(SERVICE).toContain('RE/MasterX/ProjectData_ProjectModal');
    expect(SERVICE).toContain('re/reportx/All_Transaction_Data');
  });

  it('and nothing writes to Mango', () => {
    expect(CLIENT).not.toMatch(/method: 'PUT'|method: 'DELETE'|method: 'PATCH'/);
    // the only POST is a report's search criteria
    expect(SERVICE).not.toContain('postJson');
  });
});

describe('what it does to our own data', () => {
  it('stores a cache keyed on company + document, so a re-sync upserts', () => {
    expect(SCHEMA).toContain('@@unique([maincode, docno], name: "maincode_docno")');
    expect(SERVICE).toContain('where: { maincode_docno: { maincode: r.maincode, docno: r.docno } }');
    expect(MIGRATION).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "mango_sales_maincode_doc_no_key"');
    expect(MIGRATION).toContain('Mango sales table ready');
  });

  it('never deletes a row that disappeared from Mango', () => {
    expect(SERVICE).not.toMatch(/mangoSale\.delete|deleteMany/);
  });

  it('one company failing does not lose the others', () => {
    expect(SERVICE).toContain('perCompany.push({ maincode, rows: 0, error: msg })');
  });

  it('a Mango seller name goes through the SAME mapping as an imported deal seller', () => {
    expect(SERVICE).toContain('SellerLinkService');
    expect(SERVICE).toContain('this.sellerLinks.resolve(name, resolver)');
    expect(MODULE).toContain('DealsModule');
  });

  it('syncing is checked on the permanent role, and a manager may ask for it', () => {
    expect(SERVICE).toContain("export const MANGO_SYNC_ROLES = ['admin', 'super_admin', 'manager']");
    expect(SERVICE).toContain("MANGO_SYNC_ROLES.includes(String(user.role ?? ''))");
    // `activeRole` appears only in the comment saying it is NOT what the gate reads.
    expect(SERVICE).not.toContain("user.activeRole");
    expect(CONTROLLER).toContain("@Roles('admin', 'super_admin', 'manager')");
  });

  it('a sales account still cannot ask for it', () => {
    for (const role of ['sales', 'closer', 'support', 'agency_user', 'read_only', '']) {
      expect(MANGO_SYNC_ROLES.includes(role)).toBe(false);
    }
  });

  it('the roles the owner actually signs in with are all covered', () => {
    // The business account holds the permanent role `manager` with an elevated activeRole; an
    // admin-only gate made this endpoint unreachable for the person who needs it (2026-10-17).
    for (const role of ['admin', 'super_admin', 'manager']) {
      expect(MANGO_SYNC_ROLES.includes(role)).toBe(true);
    }
  });

  it('the refusal names every role that may do it, so nobody is sent to the wrong person', () => {
    expect(SERVICE).toContain('Only an administrator, super admin or manager can sync from Mango');
  });

  it('the page offers the read instead of hiding it behind an API call', () => {
    expect(TAB).toContain("const MANGO_SYNC_ROLES = ['admin', 'super_admin', 'manager']");
    expect(TAB).toContain("MANGO_SYNC_ROLES.includes(user?.role ?? '')");
    expect(TAB).toContain("api.post");
    expect(TAB).toContain("'/mango-sales/sync'");
    expect(TAB).toContain('Sync now');
  });

  it('and says what it read, per company, rather than just "done"', () => {
    expect(TAB).toContain('setSyncNote');
    expect(TAB).toContain('c.maincode');
    expect(TAB).toContain('Mango has not been read yet');
  });

  // Five reads a day since 2026-12-08 ("data is not sync"): one at 06:00 left a sale unseen until the next morning.
  it('and the timed read has a kill switch and starts after CollectPro’s', () => {
    expect(SERVICE).toContain("@Cron('0 6,10,13,16,19 * * *'");
    expect(SERVICE).toContain('MANGO_SYNC_DISABLED');
    expect(SERVICE).toContain('@CatchCron()');
  });
});

describe('the page tells the truth when Mango is not connected', () => {
  it('the module is registered', () => {
    expect(APP).toContain('MangoReModule');
  });

  it('status says plainly why no figure can appear', () => {
    expect(SERVICE).toContain('Mango is not connected');
    expect(SERVICE).toContain('only what was typed into it');
  });

  it('and the section is its own total, never added to ours', () => {
    expect(TAB).toContain('Sales in Mango');
    expect(TAB).toContain('/mango-sales');
    expect(TAB).toContain('double-count');
  });

  it('an unmapped Mango seller is marked on screen', () => {
    expect(TAB).toContain('not mapped');
    expect(TAB).toContain('Imported seller names');
  });
});

/**
 * The caption said "12 sellers" over a table of 8 rows: the table merged Mango's spellings of one
 * person, the count did not. One key expression now feeds both (2026-10-17).
 */
describe('the seller count and the seller table agree', () => {
  const row = (saleName: string, docno: string): MangoSaleRow => ({
    maincode: 'MG1', docno, projectCode: 'P1', projectName: 'Project One', unit: docno,
    roomType: null, customer: null, saleCode: 'S1', saleName, netAmount: 1_000_000,
    bookDate: new Date('2026-09-10'), contractDate: null, transferDate: null,
    cancelled: false, cancelDate: null,
  } as MangoSaleRow);

  const sold = [
    row('MR  THANT SYNN AUNG (HARRY)', 'A1'),
    row('MR  THANT SYNN AUNG', 'A2'),
    row('MRS  ANNA  POTAPOVA (ANNA)', 'A3'),
  ];
  const from = new Date('2026-09-01');
  const to = new Date('2026-10-01');

  it('counts one person once, however Mango spelled the name', () => {
    expect(totals(sold, 'book', from, to).sellers).toBe(2);
  });

  it('and the table has exactly that many rows', () => {
    const rows = bySeller(sold, () => ({ userId: null, userName: null }));
    expect(rows).toHaveLength(totals(sold, 'book', from, to).sellers);
  });

  it('the rooms still add up to every row sold', () => {
    const rows = bySeller(sold, () => ({ userId: null, userName: null }));
    expect(rows.reduce((n, r) => n + r.rooms, 0)).toBe(totals(sold, 'book', from, to).rooms);
  });

  it('a record with no seller at all is not counted as a seller', () => {
    expect(sellerKeyOf({ saleName: null, saleCode: null } as MangoSaleRow)).toBe('');
  });

  it('and the key is the same one the table groups on', () => {
    expect(RULES).toContain('sellers: new Set(sold.map(sellerKeyOf).filter(Boolean)).size');
    expect(RULES).toContain('const key = sellerKeyOf(r) || shown');
  });
});
