import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { PrService } from '../../src/pr/pr.service';
import { ITEM_CODE_MAX, cleanItemCode, itemKey, itemRow, itemsChanged, itemsToWrite } from '../../src/pr/pr-update.rules';
import { itemCodesOf, lineCode } from '../../src/pr/pr-list.rules';

/**
 * An item code on each PR line (owner, 2026-11-18: "see item code"; 2026-11-19: "add the item code
 * field").
 *
 * Until now a line had no code of its own: the list showed the stock (POSM) item whose code or name
 * equalled the free-text line name, so a line called "A4 flyer" had no code at all. A line now
 * carries `itemCode` - picked from the stock list or typed (a supplier's part number) - and:
 *
 *   - it is written by EVERY writer of a PR line through one row builder (create, edit, add-one-line);
 *   - the list shows it, and falls back to the name match for lines that have none (old rows);
 *   - receiving into stock uses it when it is a stock code, else the old name rule.
 */
const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');
type Row = Record<string, any>;

const STOCK = [
  { code: 'BRO-01', name: 'Brochure' },
  { code: 'STD-01', name: 'Standee' },
];

describe('the item code as stored', () => {
  it('is trimmed', () => {
    expect(cleanItemCode('  BRO-01 ')).toBe('BRO-01');
  });
  it('blank, missing or not a string is none', () => {
    for (const v of ['', '   ', null, undefined, 42, {}]) expect(cleanItemCode(v)).toBeNull();
  });
  it(`is cut at ${ITEM_CODE_MAX} characters - a code, not a description`, () => {
    expect(cleanItemCode('x'.repeat(200))).toHaveLength(ITEM_CODE_MAX);
  });
});

describe('one row builder for every writer', () => {
  it('keeps the code with the rest of the line', () => {
    expect(itemRow({ name: ' Brochure ', qty: '3', itemCode: ' BRO-01 ' })).toMatchObject({ name: 'Brochure', qty: 3, itemCode: 'BRO-01' });
  });
  it('a line with no code writes null, not undefined or ""', () => {
    expect(itemRow({ name: 'Flyer', qty: 1 }).itemCode).toBeNull();
    expect(itemRow({ name: 'Flyer', qty: 1, itemCode: '' }).itemCode).toBeNull();
  });
  it('picks only the line columns - an id or prId in the body is dropped', () => {
    const row = itemRow({ name: 'Flyer', qty: 1, prId: 'someone-elses-pr', id: 'x' } as never);
    expect(Object.keys(row).sort()).toEqual(['budget', 'detail', 'itemCode', 'name', 'neededBy', 'qty', 'stockLocationId', 'unit']);
  });
  it('the edit path writes through it', () => {
    const w = itemsToWrite([{ name: 'Flyer', qty: 2, itemCode: 'FLY-9' }]) as { rows: Row[] };
    expect(w.rows[0].itemCode).toBe('FLY-9');
  });
  it('changing only the code is a change to the lines', () => {
    const before = [{ name: 'Flyer', qty: '2', itemCode: null }];
    expect(itemsChanged(before, [{ name: 'Flyer', qty: 2, itemCode: 'FLY-9' }])).toBe(true);
  });
  it('control: the same code with spaces round it is NOT a change', () => {
    expect(itemKey({ name: 'Flyer', qty: 2, itemCode: 'FLY-9' })).toBe(itemKey({ name: 'Flyer', qty: '2', itemCode: ' FLY-9 ' }));
  });
});

describe('create, edit and add-one-line all store it', () => {
  it('create', async () => {
    const created: Row[] = [];
    const db = { purchaseRequest: { create: jest.fn(async ({ data }: Row) => { created.push(data); return { id: 'pr1' }; }) } };
    const svc = new PrService(db as never, {} as never, {} as never);
    (svc as any).nextPrNumber = async () => 'PR-0001';
    await svc.create('u1', { department: 'Marketing', prType: 'posm', title: 'Fair', items: [{ name: 'Brochure', qty: 100, itemCode: 'BRO-01' }] } as never);
    expect(created[0].items.create[0]).toMatchObject({ name: 'Brochure', qty: 100, itemCode: 'BRO-01' });
  });

  it('edit', async () => {
    const writes: Row[] = [];
    const pr = { id: 'pr1', status: 'draft', createdById: 'u1', agencyId: null, items: [{ name: 'Brochure', qty: '100', itemCode: null }] };
    const db = {
      purchaseRequest: {
        findUniqueOrThrow: jest.fn(async () => pr),
        update: jest.fn(async ({ data }: Row) => { writes.push(data); return { id: 'pr1' }; }),
      },
    };
    const svc = new PrService(db as never, {} as never, {} as never);
    await svc.update('pr1', 'u1', 'sales', { items: [{ name: 'Brochure', qty: 100, itemCode: 'BRO-01' }] } as never);
    expect(writes[0].items.create[0].itemCode).toBe('BRO-01');
  });

  describe('add one line', () => {
    const make = () => {
      const created: Row[] = [];
      const db = {
        prItem: { create: jest.fn(async ({ data }: Row) => { created.push(data); return data; }) },
        prActivity: { create: jest.fn(async () => ({})) },
      };
      return { svc: new PrService(db as never, {} as never, {} as never), created };
    };
    it('stores the code', async () => {
      const { svc, created } = make();
      await svc.addItem('pr1', 'u1', { name: 'Standee', qty: 2, itemCode: 'STD-01' });
      expect(created[0]).toMatchObject({ prId: 'pr1', name: 'Standee', itemCode: 'STD-01' });
    });
    it('a prId in the body cannot move the line to another request', async () => {
      const { svc, created } = make();
      await svc.addItem('pr1', 'u1', { name: 'Standee', qty: 2, prId: 'pr-other' } as never);
      expect(created[0].prId).toBe('pr1');
    });
    it('refuses a line with no name or no quantity, like the edit form does', async () => {
      const { svc, created } = make();
      await expect(svc.addItem('pr1', 'u1', { name: '  ', qty: 2 })).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.addItem('pr1', 'u1', { name: 'Standee', qty: 0 })).rejects.toBeInstanceOf(BadRequestException);
      expect(created).toHaveLength(0);
    });
  });
});

describe('the list shows it', () => {
  it('the line\'s own code wins over the name match', () => {
    expect(lineCode({ name: 'Brochure', itemCode: 'SUP-7731' }, STOCK)).toBe('SUP-7731');
  });
  it('a line with no code still gets the code its name matches (old rows)', () => {
    expect(lineCode({ name: 'Brochure', itemCode: null }, STOCK)).toBe('BRO-01');
    expect(lineCode({ name: 'Brochure' }, STOCK)).toBe('BRO-01');
  });
  it('control: no code and no match is none', () => {
    expect(lineCode({ name: 'A4 flyer', itemCode: '  ' }, STOCK)).toBeNull();
  });
  it('codes on a request, in line order, each once', () => {
    expect(itemCodesOf([
      { name: 'A4 flyer', itemCode: 'FLY-9' }, { name: 'Brochure' }, { name: 'Standee', itemCode: 'FLY-9' },
    ], STOCK)).toEqual(['FLY-9', 'BRO-01']);
  });
});

describe('receiving into stock uses it', () => {
  const src = read('api', 'src', 'pr', 'pr.service.ts');
  const body = src.slice(src.indexOf('private async postReceipts('), src.indexOf('async addComment('));
  it('looks the stock item up by the line\'s code first', () => {
    expect(body).toContain('where: { code: item.itemCode }');
  });
  it('and falls back to the old name rule (no code, or a supplier code that is not a stock code)', () => {
    expect(body).toContain('OR: [{ code: item.name }, { name: item.name }]');
    expect(body.indexOf('code: item.itemCode')).toBeLessThan(body.indexOf('OR: [{ code: item.name }'));
  });
});

describe('the column exists and the screens use it', () => {
  it('migration adds it, nullable', () => {
    expect(read('api', 'src', 'prisma', 'prisma.service.ts')).toContain('ALTER TABLE "pr_items" ADD COLUMN IF NOT EXISTS "item_code" TEXT');
    expect(read('api', 'prisma', 'schema.prisma')).toMatch(/itemCode\s+String\?\s+@map\("item_code"\)/);
  });
  it('the form has the field, with stock codes to pick from', () => {
    const form = read('web', 'src', 'pages', 'PrFormPage.tsx');
    expect(form).toContain("t('prt.itemCode')");
    expect(form).toContain("'/posm/items'");
    expect(form).toContain("setItem(i, 'itemCode', v)");
  });
  it('the detail page shows it', () => {
    const detail = read('web', 'src', 'pages', 'PrDetailPage.tsx');
    expect(detail).toContain("'Item Code'");
    expect(detail).toContain('item.itemCode');
  });
});
