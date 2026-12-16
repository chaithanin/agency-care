import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ASSET_COLUMNS, ITEM_COLUMNS, MAX_IMPORT_ROWS, isXlsxBuffer, planAssetImport, planItemImport, readSheet,
} from '../../src/inventory/materials-import.rules';
import { moveBucket, sellerMaterials, stockReport } from '../../src/inventory/materials-report.rules';

/**
 * Materials inventory (#34): import/export, reports, and the materials in the seller report.
 * All pure, so every rule is pinned here without a database.
 */

describe('reading a sheet', () => {
  it('finds the heading row by name or key, anywhere in the first rows, and skips blank rows', () => {
    const grid = [['Stock list'], [], ['code', 'NAME', 'Unit cost', 'On hand'], ['LF1', 'Leaflet', '2.5', '99'], ['', '', '', ''], ['GF1', 'Gift', '', '']];
    const r = readSheet(grid, ITEM_COLUMNS);
    expect(r.problem).toBeNull();
    expect(r.rows).toEqual([
      { line: 4, cells: { code: 'LF1', name: 'Leaflet', unitCost: '2.5' } }, // On hand is export-only: ignored
      { line: 6, cells: { code: 'GF1', name: 'Gift' } },
    ]);
  });
  it('says what is missing when no heading row names the required column', () => {
    expect(readSheet([['Name', 'Unit']], ITEM_COLUMNS).problem).toMatch(/"Code"/);
  });
  it('refuses a sheet that is too long rather than half-importing it', () => {
    const grid = [['Code'], ...Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => [`C${i}`])];
    expect(readSheet(grid, ITEM_COLUMNS).problem).toMatch(/At most/);
  });
  it('an .xlsx is a zip; anything else is read as CSV', () => {
    expect(isXlsxBuffer(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0]))).toBe(true);
    expect(isXlsxBuffer(Buffer.from('Code,Name\n'))).toBe(false);
  });
  it('the export columns and the import columns are one list, so an export imports back', () => {
    const exported = readSheet([ITEM_COLUMNS.map((c) => c.header), ITEM_COLUMNS.map(() => 'x')], ITEM_COLUMNS);
    expect(Object.keys(exported.rows[0].cells).sort()).toEqual(ITEM_COLUMNS.filter((c) => !c.exportOnly).map((c) => c.key).sort());
    const assets = readSheet([ASSET_COLUMNS.map((c) => c.header), ASSET_COLUMNS.map(() => 'x')], ASSET_COLUMNS);
    expect(Object.keys(assets.rows[0].cells).sort()).toEqual(ASSET_COLUMNS.filter((c) => !c.exportOnly).map((c) => c.key).sort());
  });
});

const CTX = {
  projects: [{ id: 'p1', name: 'The Base', nameTh: null }, { id: 'p2', name: 'Twin', nameTh: null }, { id: 'p3', name: 'Twin', nameTh: null }],
  suppliers: [{ id: 's1', name: 'Print Co', code: 'PC' }],
};

describe('planning an item import', () => {
  const items = [{ id: 'i1', code: 'LF1' }];
  it('a known code updates, a new code adds, an unchanged row is skipped', () => {
    const plan = planItemImport([
      { line: 2, cells: { code: 'lf1', unitCost: '3', kind: 'Asset', project: 'the base', supplier: 'PC' } },
      { line: 3, cells: { code: 'NEW1', name: 'Standee', category: 'Display', active: 'no' } },
      { line: 4, cells: { code: 'LF1' } },
    ], { ...CTX, items });
    expect(plan.lines.map((l) => [l.line, l.action, l.problems])).toEqual([[2, 'update', []], [3, 'create', []], [4, 'skip', ['This code is on an earlier line too']]]);
    expect(plan.lines[0].data).toEqual({ code: 'lf1', unitCost: 3, itemKind: 'asset', projectId: 'p1', supplierId: 's1' });
    expect(plan.lines[0].id).toBe('i1');
    expect(plan.lines[1].data).toEqual({ code: 'NEW1', name: 'Standee', category: 'display', isActive: false });
    expect([plan.create, plan.update, plan.skip]).toEqual([1, 1, 1]);
  });
  it('a line with a problem is skipped and says why; a name shared by two projects is never guessed', () => {
    const plan = planItemImport([
      { line: 2, cells: { code: 'X1' } },
      { line: 3, cells: { code: 'X2', name: 'A', project: 'Twin', supplier: 'Nobody', unitCost: '-5', kind: 'gadget', reorderPoint: '1.5' } },
    ], { ...CTX, items });
    expect(plan.lines[0].problems).toEqual(['A new item needs a name']);
    expect(plan.lines[1].problems).toEqual([
      'Kind must be one of consumable, asset',
      'Project "Twin" matches more than one record',
      'Supplier "Nobody" is not known - add it on the Suppliers tab first',
      'Unit cost cannot be negative',
      'Reorder point must be a whole number, 0 or more',
    ]);
    expect(plan.lines.every((l) => l.action === 'skip')).toBe(true);
  });
});

describe('planning an asset import', () => {
  const ctx = {
    ...CTX,
    items: [{ id: 'i1', code: 'STAND', itemKind: 'asset' }, { id: 'i2', code: 'LF1', itemKind: 'consumable' }],
    assets: [{ id: 'a1', tag: 'STAND-001', itemId: 'i1', status: 'in_use' }, { id: 'a2', tag: 'STAND-002', itemId: 'i1', status: 'disposed' }],
    locations: [{ id: 'l1', name: 'Head office' }],
  };
  it('a known tag updates, a row with an item code and no tag registers', () => {
    const plan = planAssetImport([
      { line: 2, cells: { tag: 'stand-001', location: 'head office', room: 'Floor 2', condition: 'Damaged' } },
      { line: 3, cells: { itemCode: 'stand', status: 'In use', purchaseCost: '1,200', purchasedAt: '2026-11-30' } },
    ], ctx);
    expect(plan.lines.map((l) => [l.action, l.problems])).toEqual([['update', []], ['create', []]]);
    expect(plan.lines[0]).toMatchObject({ id: 'a1', data: { tag: 'stand-001', locationId: 'l1', room: 'Floor 2', condition: 'damaged' } });
    expect(plan.lines[1].data).toEqual({ itemId: 'i1', status: 'in_use', purchaseCost: 1200, purchasedAt: new Date('2026-11-30T00:00:00Z') });
  });
  it('refuses a consumable, a disposed asset, a new item for an asset, and disposing by sheet', () => {
    const plan = planAssetImport([
      { line: 2, cells: { itemCode: 'LF1' } },
      { line: 3, cells: { tag: 'STAND-002', room: 'x' } },
      { line: 4, cells: { tag: 'STAND-001', itemCode: 'LF1' } },
      { line: 5, cells: { tag: 'NEW-1', status: 'disposed', itemCode: 'STAND' } },
      { line: 6, cells: { room: 'x' } },
    ], ctx);
    expect(plan.lines[0].problems).toEqual(['Item LF1 is a consumable; set its Kind to asset first']);
    expect(plan.lines[1].problems).toEqual(['This asset was disposed of; it is kept as a record and not changed']);
    expect(plan.lines[2].problems).toEqual(['The item of an asset cannot be changed']);
    expect(plan.lines[3].problems).toEqual(['Dispose of an asset on the screen, where the reason is asked']);
    expect(plan.lines[4].problems).toEqual(['A new asset needs its item code']);
    expect(plan.create + plan.update).toBe(0);
  });
});

describe('the stock report', () => {
  const base = {
    items: [
      { id: 'i1', code: 'LF1', name: 'Leaflet', unit: 'pc', category: 'printed', itemKind: 'consumable', projectId: 'p1', supplierId: 's1', unitCost: 2.5, reorderPoint: 100, isActive: true },
      { id: 'i2', code: 'ST', name: 'Standee', unit: 'pc', category: 'display', itemKind: 'asset', projectId: null, supplierId: null, unitCost: null, reorderPoint: 0, isActive: true },
    ],
    balances: [{ itemId: 'i1', locationId: 'l1', qty: 60 }, { itemId: 'i1', locationId: 'l2', qty: 40 }, { itemId: 'i1', locationId: 'lx', qty: 999 }, { itemId: 'i2', locationId: 'l1', qty: 3 }],
    locations: [{ id: 'l1', name: 'Head office' }, { id: 'l2', name: 'Site' }],
    projects: [{ id: 'p1', name: 'The Base' }],
    suppliers: [{ id: 's1', name: 'Print Co' }],
    assets: [
      { id: 'a1', itemId: 'i2', status: 'in_use', condition: 'good', projectId: 'p1', locationId: 'l1', supplierId: null, purchaseCost: 3000 },
      { id: 'a2', itemId: 'i2', status: 'under_repair', condition: 'broken', projectId: null, locationId: 'l2', supplierId: null, purchaseCost: null },
      { id: 'a3', itemId: 'i2', status: 'disposed', condition: 'broken', projectId: null, locationId: null, supplierId: null, purchaseCost: 500 },
    ],
    moves: [
      { itemId: 'i1', locationId: 'l1', type: 'receive', qtyDelta: 200, refType: null },
      { itemId: 'i1', locationId: 'l1', type: 'distribution', qtyDelta: -80, refType: 'distribution' },
      { itemId: 'i1', locationId: 'l1', type: 'issue', qtyDelta: -50, refType: null },
      { itemId: 'i1', locationId: 'l1', type: 'adjustment', qtyDelta: -10, refType: 'inv_damage' },
      { itemId: 'i1', locationId: 'l2', type: 'adjustment', qtyDelta: 2, refType: null },
      { itemId: 'i1', locationId: 'l2', type: 'transfer', qtyDelta: 40, refType: null },
    ],
  };
  it('counts stock at active locations, values it at unit cost, and flags low and uncosted stock', () => {
    const r = stockReport(base);
    expect(r.totals).toMatchObject({
      items: 2, consumables: 1, assetItems: 1, onHand: 103, stockValue: 250, uncosted: 1, low: 1,
      assets: 2, assetValue: 3000, damagedAssets: 1,
      received: 200, issued: 50, distributed: 80, writtenOff: 10, writtenOffValue: 25,
    });
    expect(r.items.find((i) => i.id === 'i1')).toMatchObject({ onHand: 100, stockValue: 250, adjusted: 2, low: true, project: 'The Base', supplier: 'Print Co' });
    expect(r.byLocation.map((l) => [l.location, l.onHand, l.assets])).toEqual([['Head office', 63, 1], ['Site', 40, 1]]);
    expect(r.assetsByStatus).toMatchObject({ in_use: 1, under_repair: 1, disposed: 0 });
    expect(r.assetsByCondition).toMatchObject({ good: 1, broken: 1 });
  });
  it('per project: the item\'s project for stock, the asset\'s own project for assets', () => {
    const r = stockReport(base);
    const p1 = r.byProject.find((g) => g.key === 'p1')!;
    const none = r.byProject.find((g) => g.key === null)!;
    expect([p1.items, p1.onHand, p1.stockValue, p1.assets, p1.assetValue]).toEqual([1, 100, 250, 1, 3000]);
    expect([none.items, none.onHand, none.assets]).toEqual([1, 3, 1]);
  });
  it('narrows to one location or one project', () => {
    expect(stockReport({ ...base, locationId: 'l2' }).totals).toMatchObject({ onHand: 40, assets: 1, writtenOff: 0 });
    expect(stockReport({ ...base, projectId: 'none' }).totals).toMatchObject({ items: 1, onHand: 3, assets: 1 });
  });
  it('a transfer is neither in nor out; a damage adjustment is a write-off, not a correction', () => {
    expect(moveBucket({ type: 'transfer', refType: null })).toBeNull();
    expect(moveBucket({ type: 'adjustment', refType: 'inv_damage' })).toBe('writtenOff');
    expect(moveBucket({ type: 'adjustment', refType: null })).toBe('adjusted');
  });
});

describe('the materials in the seller report', () => {
  const people = [{ id: 'e1', name: 'Anna', teamId: 't1', team: 'A' }, { id: 'e2', name: 'Ben', teamId: 't1', team: 'A' }];
  const items = [{ id: 'i1', code: 'LF1', name: 'Leaflet', unit: 'pc', unitCost: 2 }, { id: 'i2', code: 'GF', name: 'Gift', unit: 'pc', unitCost: null }];
  const input = {
    people, items,
    handouts: [{ employeeId: 'e1', agencyId: 'ag1', itemId: 'i1', qty: 10 }, { employeeId: 'e9', agencyId: 'ag9', itemId: 'i1', qty: 5 }],
    distributions: [{ agencyId: 'ag2', itemId: 'i1', qty: 100 }, { agencyId: 'ag3', itemId: 'i2', qty: 4 }],
    assignments: [{ agencyId: 'ag2', employeeId: 'e1' }, { agencyId: 'ag2', employeeId: 'e2' }, { agencyId: 'ag3', employeeId: 'e9' }],
    seeCosts: true, withRest: true,
  };
  it('a shared agency counts in both sellers\' rows and once in the totals', () => {
    const r = sellerMaterials(input);
    const anna = r.sellers.find((s) => s.employeeId === 'e1')!;
    const ben = r.sellers.find((s) => s.employeeId === 'e2')!;
    expect([anna.handedOut, anna.delivered, anna.agencies, anna.value]).toEqual([10, 100, 2, 220]);
    expect([ben.handedOut, ben.delivered, ben.agencies]).toEqual([0, 100, 1]);
    expect(r.totals).toMatchObject({ handedOut: 15, delivered: 104, total: 119 });
    expect(r.rest).toMatchObject({ handedOut: 5, delivered: 4 });
  });
  it('a reader who does not see everybody gets no "rest" and no other seller\'s work in the totals', () => {
    const r = sellerMaterials({ ...input, people: [people[0]], withRest: false });
    expect(r.rest).toBeNull();
    expect(r.totals).toMatchObject({ handedOut: 10, delivered: 100, total: 110 });
  });
  it('no value without the right to see costs', () => {
    const r = sellerMaterials({ ...input, seeCosts: false });
    expect(r.costsShown).toBe(false);
    expect(r.totals.value).toBeNull();
    expect(r.sellers.every((s) => s.value === null && s.items.every((i) => i.value === null))).toBe(true);
  });
});

describe('the seller section reads customer-sight, never wider', () => {
  const src = readFileSync(join(__dirname, '..', '..', 'src', 'inventory', 'materials-inventory.service.ts'), 'utf8');
  const fn = src.slice(src.indexOf('async sellerMaterials('));
  it('uses CustomerSightService and agencySightWhere, and refuses a seller outside the reader\'s sight', () => {
    expect(fn).toContain('this.sights.sightFor(user)');
    expect(fn).toContain('agencySightWhere(sight)');
    expect(fn).toMatch(/!sight\.all && q\.employeeId && !sight\.employeeIds\.includes\(q\.employeeId\)/);
  });
});
