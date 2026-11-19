/**
 * PR Tracking list - the columns the owner circled between PR NUMBER and TITLE (2026-11-18):
 * "add request date, add name of the person who requested, add reason, or agency name, add
 * quantity, and show attached files here, see item code".
 *
 *   Request date   PurchaseRequest.createdAt
 *   Requested by   createdBy (a USER id - StaffName gets userId, not employeeId)
 *   Reason         PurchaseRequest.description
 *   Agency         PurchaseRequest.agencyId (new, optional, no foreign key) -> name looked up per page
 *   Quantity       sum of PrItem.qty, with the line count
 *   Item code      PrItem has no code; the stock (POSM) item its name matches - the receiving rule
 *   Files          _count.attachments; the files themselves are fetched on click
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { PrService } from '../../src/pr/pr.service';
import { codeFor, itemCodesOf, lineNamesOf, parseAgencyId, sumQty } from '../../src/pr/pr-list.rules';

const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');
const code = (src: string) => src.split('\n').filter((l) => {
  const t = l.trim();
  return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('{/*'));
}).join('\n');

const STOCK = [
  { code: 'BRO-01', name: 'Brochure' },
  { code: 'STD-02', name: 'Standee' },
  { code: 'STD-01', name: 'Standee' },
  { code: 'Brochure', name: 'Old brochure' }, // a code that equals another item's name
];

describe('rules - quantity', () => {
  it('is the sum of the line quantities (Decimal comes back as a string)', () => {
    expect(sumQty([{ qty: '2.00' }, { qty: '3.50' }, { qty: 1 }])).toBe(6.5);
  });
  it('control: no lines is 0, not NaN', () => {
    expect(sumQty([])).toBe(0);
  });
  it('keeps two places, so 0.1 + 0.2 reads 0.3', () => {
    expect(sumQty([{ qty: 0.1 }, { qty: 0.2 }])).toBe(0.3);
  });
  it('a line whose qty is not a number adds nothing rather than poisoning the sum', () => {
    expect(sumQty([{ qty: 'x' }, { qty: '4' }])).toBe(4);
  });
});

describe('rules - item codes', () => {
  it('a code match wins over a name match', () => {
    expect(codeFor('Brochure', STOCK)).toBe('Brochure');
  });
  it('among several name matches the lowest code wins, whatever the row order', () => {
    expect(codeFor('Standee', STOCK)).toBe('STD-01');
    expect(codeFor('Standee', [...STOCK].reverse())).toBe('STD-01');
  });
  it('exact, like receiving: no trimming, no case folding', () => {
    expect(codeFor('standee', STOCK)).toBeNull();
    expect(codeFor('Standee ', STOCK)).toBeNull();
    expect(codeFor('', STOCK)).toBeNull();
  });
  it('codes come in line order, each once, skipping lines with no stock item', () => {
    const items = [{ name: 'Standee' }, { name: 'Pens' }, { name: 'BRO-01' }, { name: 'Standee' }];
    expect(itemCodesOf(items, STOCK)).toEqual(['STD-01', 'BRO-01']);
  });
  it('control: a request whose lines match nothing has no codes', () => {
    expect(itemCodesOf([{ name: 'Pens' }], STOCK)).toEqual([]);
    expect(itemCodesOf([], STOCK)).toEqual([]);
  });
  it('the lookup asks once for every distinct line name on the page', () => {
    expect(lineNamesOf([{ items: [{ name: 'A' }, { name: 'B' }] }, { items: [{ name: 'A' }] }, { items: [] }])).toEqual(['A', 'B']);
  });
});

describe('rules - agencyId input', () => {
  it('not sent leaves it alone; null and blank mean no agency; a string is that agency', () => {
    expect(parseAgencyId(undefined)).toEqual({ ok: true, value: undefined });
    expect(parseAgencyId(null)).toEqual({ ok: true, value: null });
    expect(parseAgencyId('  ')).toEqual({ ok: true, value: null });
    expect(parseAgencyId(' ag1 ')).toEqual({ ok: true, value: 'ag1' });
  });
  it('anything else is refused', () => {
    expect(parseAgencyId(42).ok).toBe(false);
    expect(parseAgencyId({ id: 'ag1' }).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------

const row = (over: Record<string, unknown> = {}) => ({
  id: 'pr1', prNumber: 'PR-2026-00001', title: 'Brochures', description: 'For the November roadshow',
  agencyId: null, createdAt: new Date('2026-11-18T03:00:00Z'), createdById: 'u-creator',
  createdBy: { id: 'u-creator', name: 'Anna' }, responsible: null, approver: null,
  _count: { items: 0, comments: 0, attachments: 0 }, items: [] as { name: string; qty: unknown }[],
  ...over,
});

function fakeDb(rows: ReturnType<typeof row>[], opts: { stock?: typeof STOCK; agencies?: { id: string; name: string }[] } = {}) {
  return {
    purchaseRequest: {
      count: jest.fn(async () => rows.length),
      findMany: jest.fn(async () => rows),
      findUniqueOrThrow: jest.fn(async () => rows[0]),
      update: jest.fn(async ({ data }: any) => ({ ...rows[0], ...data })),
      create: jest.fn(async ({ data }: any) => ({ id: 'new', ...data })),
    },
    posmItem: { findMany: jest.fn(async () => opts.stock ?? STOCK) },
    agency: {
      findMany: jest.fn(async () => opts.agencies ?? []),
      findUnique: jest.fn(async ({ where }: any) => (opts.agencies ?? []).find((a) => a.id === where.id) ?? null),
    },
    prSequence: { findUnique: jest.fn(async () => null), upsert: jest.fn(async () => ({})) },
    $transaction: jest.fn(async (fn: any) => fn({ prSequence: { findUnique: async () => null, upsert: async () => ({}) } })),
  };
}
const svc = (db: any) => new PrService(db, {} as any, {} as any);
const ADMIN = { userId: 'u-admin', userRole: 'admin' };

describe('the list endpoint', () => {
  it('returns the new columns: quantity, item codes, agency name, and keeps the reason', async () => {
    const db = fakeDb([row({
      agencyId: 'ag1',
      _count: { items: 3, comments: 0, attachments: 2 },
      items: [{ name: 'Standee', qty: '2.00' }, { name: 'Pens', qty: '10.00' }, { name: 'BRO-01', qty: '1.00' }],
    })], { agencies: [{ id: 'ag1', name: 'Siam Homes' }] });
    const res = await svc(db).findAll(ADMIN);
    const r = res.items[0] as any;
    expect(r.quantity).toBe(13);
    expect(r.itemCodes).toEqual(['STD-01', 'BRO-01']);
    expect(r.agencyName).toBe('Siam Homes');
    expect(r.description).toBe('For the November roadshow');
    expect(r.createdBy).toEqual({ id: 'u-creator', name: 'Anna' });
    expect(r._count.attachments).toBe(2);
    // the lines are summarised, not shipped
    expect(r.items).toBeUndefined();
  });

  it('control: a request with no lines is quantity 0 with no codes, and no stock lookup runs', async () => {
    const db = fakeDb([row()]);
    const r = (await svc(db).findAll(ADMIN)).items[0] as any;
    expect(r.quantity).toBe(0);
    expect(r.itemCodes).toEqual([]);
    expect(r.agencyName).toBeNull();
    expect(db.posmItem.findMany).not.toHaveBeenCalled();
    expect(db.agency.findMany).not.toHaveBeenCalled();
  });

  it('a removed agency gives no name (the page then shows the id), never an error', async () => {
    const db = fakeDb([row({ agencyId: 'gone' })]);
    const r = (await svc(db).findAll(ADMIN)).items[0] as any;
    expect(r.agencyId).toBe('gone');
    expect(r.agencyName).toBeNull();
  });

  it('one stock lookup and one agency lookup for the whole page - not one per row', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => row({
      id: `pr${i}`, agencyId: `ag${i % 2}`, items: [{ name: i % 2 ? 'Standee' : 'Brochure', qty: 1 }],
    }));
    const db = fakeDb(rows, { agencies: [{ id: 'ag0', name: 'A' }, { id: 'ag1', name: 'B' }] });
    await svc(db).findAll(ADMIN);
    expect(db.posmItem.findMany).toHaveBeenCalledTimes(1);
    expect(db.agency.findMany).toHaveBeenCalledTimes(1);
    const stockWhere = (db.posmItem.findMany.mock.calls[0] as any)[0].where;
    expect(stockWhere.OR).toEqual([{ code: { in: ['Brochure', 'Standee'] } }, { name: { in: ['Brochure', 'Standee'] } }]);
    expect((db.agency.findMany.mock.calls[0] as any)[0].where).toEqual({ id: { in: ['ag0', 'ag1'] } });
  });

  it('asks only for the line fields it needs, in line order', async () => {
    const db = fakeDb([row()]);
    await svc(db).findAll(ADMIN);
    const args = (db.purchaseRequest.findMany.mock.calls[0] as any)[0];
    // the line's own item code too (owner, 2026-11-19) - the list shows it before the name match
    expect(args.include.items).toEqual({ select: { name: true, qty: true, itemCode: true }, orderBy: { id: 'asc' } });
    expect(args.include._count).toEqual({ select: { items: true, comments: true, attachments: true } });
  });

  it('list scoping is unchanged: sales sees what they created or are responsible for', async () => {
    const db = fakeDb([]);
    await svc(db).findAll({ userId: 'u-sales', userRole: 'sales' });
    expect((db.purchaseRequest.findMany.mock.calls[0] as any)[0].where.OR)
      .toEqual([{ createdById: 'u-sales' }, { responsible: { userId: 'u-sales' } }]);
    const adminDb = fakeDb([]);
    await svc(adminDb).findAll(ADMIN);
    expect((adminDb.purchaseRequest.findMany.mock.calls[0] as any)[0].where.OR).toBeUndefined();
  });

  it('the CSV export carries the same columns, worked out the same way', async () => {
    const db = fakeDb([row({ agencyId: 'ag1', items: [{ name: 'Standee', qty: '4' }], _count: { items: 1, attachments: 1 } })],
      { agencies: [{ id: 'ag1', name: 'Siam Homes' }] });
    const [r] = (await svc(db).exportData({})) as any[];
    expect(r).toMatchObject({ quantity: 4, itemCodes: ['STD-01'], agencyName: 'Siam Homes' });
    expect((db.purchaseRequest.findMany.mock.calls[0] as any)[0].include._count).toEqual({ select: { items: true, attachments: true } });
  });
});

describe('agencyId on create and update', () => {
  it('create: an unknown agency is refused before a PR number is taken', async () => {
    const db = fakeDb([]);
    await expect(svc(db).create('u1', { department: 'IT', prType: 'Service', title: 'x', agencyId: 'nope' }))
      .rejects.toThrow(BadRequestException);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.purchaseRequest.create).not.toHaveBeenCalled();
  });

  it('create: a real agency is saved; none (omitted, null or blank) saves null', async () => {
    const db = fakeDb([], { agencies: [{ id: 'ag1', name: 'Siam Homes' }] });
    await svc(db).create('u1', { department: 'IT', prType: 'Service', title: 'x', agencyId: 'ag1' });
    await svc(db).create('u1', { department: 'IT', prType: 'Service', title: 'x' });
    await svc(db).create('u1', { department: 'IT', prType: 'Service', title: 'x', agencyId: '' });
    await svc(db).create('u1', { department: 'IT', prType: 'Service', title: 'x', agencyId: null });
    expect(db.purchaseRequest.create.mock.calls.map((c: any) => c[0].data.agencyId)).toEqual(['ag1', null, null, null]);
  });

  it('create: a non-string agencyId is refused', async () => {
    const db = fakeDb([]);
    await expect(svc(db).create('u1', { department: 'IT', prType: 'Service', title: 'x', agencyId: 7 as any }))
      .rejects.toThrow(BadRequestException);
  });

  it('update: an unknown agency is refused and nothing is written', async () => {
    const db = fakeDb([row({ status: 'draft' })]);
    await expect(svc(db).update('pr1', 'u-admin', 'admin', { agencyId: 'nope' })).rejects.toThrow(BadRequestException);
    expect(db.purchaseRequest.update).not.toHaveBeenCalled();
  });

  it('update: blank clears it, a real id sets it, not sent leaves it', async () => {
    const db = fakeDb([row({ status: 'draft', agencyId: 'ag1' })], { agencies: [{ id: 'ag2', name: 'B' }] });
    await svc(db).update('pr1', 'u-admin', 'admin', { agencyId: '' });
    await svc(db).update('pr1', 'u-admin', 'admin', { agencyId: 'ag2' });
    await svc(db).update('pr1', 'u-admin', 'admin', { title: 'Renamed' });
    const sent = db.purchaseRequest.update.mock.calls.map((c: any) => c[0].data.agencyId);
    expect(sent).toEqual([null, 'ag2', undefined]);
  });

  it('update: re-sending the agency already on the PR is not re-checked, so a removed agency never blocks an edit', async () => {
    const db = fakeDb([row({ status: 'draft', agencyId: 'removed-since' })]);
    await svc(db).update('pr1', 'u-admin', 'admin', { agencyId: 'removed-since', title: 'Renamed' });
    expect(db.agency.findUnique).not.toHaveBeenCalled();
    expect((db.purchaseRequest.update.mock.calls[0] as any)[0].data.agencyId).toBeUndefined();
  });
});

describe('schema and migration', () => {
  const schema = read('api', 'prisma', 'schema.prisma');
  const model = schema.slice(schema.indexOf('model PurchaseRequest {'), schema.indexOf('model PrItem {'));
  it('agencyId is an optional plain column, no foreign key', () => {
    expect(model).toMatch(/agencyId\s+String\?\s+@map\("agency_id"\)/);
    expect(model).not.toMatch(/agency\s+Agency\??\s+@relation/);
  });
  it('is added on boot, additively', () => {
    expect(read('api', 'src', 'prisma', 'prisma.service.ts'))
      .toContain('`ALTER TABLE "purchase_requests" ADD COLUMN IF NOT EXISTS "agency_id" TEXT`');
  });
});

describe('the page and its exports', () => {
  const page = code(read('web', 'src', 'pages', 'PrPage.tsx'));
  const NEW = ['Request date', 'Requested by', 'Reason', 'Agency', 'Quantity', 'Item code', 'Files'];

  it('the new columns sit between PR Number and Title, in the order asked', () => {
    const head = page.slice(page.indexOf('<TableHead>'), page.indexOf('</TableHead>'));
    const cells = [...head.matchAll(/<TableCell[^>]*>([^<]+)<\/TableCell>/g)].map((m) => m[1].trim());
    expect(cells.slice(0, 9)).toEqual(["{t('prt.number')}", ...NEW, "{t('prt.title')}"]);
    // the skeleton and the empty row span every column
    expect(page).toContain(`const PR_COLS = ${cells.length};`);
    expect(page).toContain('<TableSkeleton cols={PR_COLS} />');
    expect(page).toContain('colSpan={PR_COLS}');
  });

  it('requested by shows the face, keyed by the USER id (createdBy is a User)', () => {
    expect(page).toContain('<StaffName name={pr.createdBy.name} userId={pr.createdBy.id} />');
  });

  it('reason is truncated with the whole text on hover; codes show the first plus a count', () => {
    expect(page).toContain('{pr.description}</Box>}>');
    expect(page).toContain("+${codes.length - 1}");
    expect(page).toContain('<Tooltip title={pr.itemCodes.join(\', \')}>');
  });

  it('files open the PR\'s attachments the way the detail page shows them', () => {
    expect(page).toContain('<PrAttachmentList attachments={files}');
    expect(page).toContain('e.stopPropagation(); setFilesFor(pr);');
    expect(code(read('web', 'src', 'pages', 'PrDetailPage.tsx'))).toContain('<PrAttachmentList attachments={pr.attachments} />');
  });

  it('the CSV header carries the same columns in the same order', () => {
    expect(page).toContain("const header = ['PR Number', 'Request Date', 'Requested By', 'Reason', 'Agency', 'Quantity', 'Item Codes', 'Files', 'Title',");
  });

  it('the PDF export carries the same columns in the same order', () => {
    expect(page).toContain("columns: ['PR No.', 'Request date', 'Requested by', 'Reason', 'Agency', 'Quantity', 'Item codes', 'Files', 'Title',");
  });

  it('the form picks the agency from the scoped picker, not the 30-row options list', () => {
    const form = code(read('web', 'src', 'pages', 'PrFormPage.tsx'));
    expect(form).toContain("api.get<{ items: AgencyOption[] }>('/agencies/picker')");
    expect(form).not.toContain('/agencies/options');
    expect(form).toContain("agencyId: pr.agencyId ?? ''");
  });
});
