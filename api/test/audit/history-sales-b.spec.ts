import * as fs from 'fs';
import * as path from 'path';
import { ProductService, PRODUCT_ENTITY } from '../../src/product/product.service';
import { ModelService, DISPLAY_MODEL_ENTITY } from '../../src/model/model.service';
import { UnitRequestService, UNIT_REQUEST_ENTITY } from '../../src/unit-request/unit-request.service';
import { QuotaService, SELLING_QUOTA_ENTITY } from '../../src/selling-quota/quota.service';
import { PosmService, POSM_ITEM_ENTITY, POSM_TRANSACTION_ENTITY } from '../../src/posm/posm.service';
import {
  InventoryService, STOCK_LOCATION_ENTITY, STOCK_TRANSACTION_ENTITY,
} from '../../src/inventory/inventory.service';
import { STOCK_DISTRIBUTION_ENTITY } from '../../src/distribution/distribution.service';

/**
 * History for the stock and product pages (owner, 2026-11-30 and 2026-12-01).
 *
 * What he asked: "add here and in every page in the system - history activities logs - the running
 * list of all our staff activities ... whom edit information or add new information". #471 put a
 * History button on every page; on 1 Dec he asked to finish it, because about 25 modules still
 * wrote no audit row, so their History was empty.
 *
 * What was wrong: Products, Display models, Unit requests (Price list > Requests), Selling quota,
 * POSM items and handouts, Inventory locations and stock moves, and brochure distributions wrote
 * NOTHING to the audit log. A record could be created, edited, deployed or written down and no one
 * could see who did it.
 *
 * What this proves, driving each service with a fake Prisma:
 *   1. each staff write records exactly ONE audit row - right entity, action, id and acting user;
 *   2. an edit records only the fields that really changed, with before and after;
 *   3. an edit that changes nothing records nothing (negative);
 *   4. a customer's name (unit request) never reaches the payload;
 *   5. a stock move another module posts (skipPermission - a PR receipt, a POSM handout through
 *      the ledger) is NOT double-logged by Inventory;
 *   6. an audit that throws, or rejects, never fails the write; no audit service, no row, no error.
 */

type Row = [string | undefined, string, string, string | undefined, Record<string, unknown> | undefined];
function auditSpy() {
  const rows: Row[] = [];
  return { rows, audit: { log: async (...a: unknown[]) => { rows.push(a as Row); } } };
}
const flush = () => new Promise((r) => setImmediate(r));

const throwingSync = { log: () => { throw new Error('audit down'); } };
const throwingAsync = { log: async () => { throw new Error('audit down'); } };

// ── Products ──────────────────────────────────────────────────────────────────
function productDb() {
  const row = { id: 'p1', code: 'P-01', name: 'Brochure', price: 10, isActive: true, description: null, projectType: null, unit: 'pcs', quota: 0, marketingLink: null };
  return {
    product: {
      findUnique: async ({ where }: { where: { id?: string; code?: string } }) => (where.id === 'p1' ? { ...row } : null),
      create: async ({ data }: { data: Record<string, unknown> }) => ({ ...row, ...data, id: 'p2' }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...row, ...data }),
    },
  };
}

describe('Products (/products)', () => {
  it('create, edit and retire each record one row; the edit lists only what changed', async () => {
    const { rows, audit } = auditSpy();
    const svc = new ProductService(productDb() as never, audit as never);
    await svc.create({ code: 'P-02', name: 'Poster', price: 5 }, 'u1');
    await svc.update('p1', { name: 'Brochure', price: 12 }, 'u1');
    await svc.remove('p1', 'u1');
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u1', 'create', PRODUCT_ENTITY, 'p2'],
      ['u1', 'update', PRODUCT_ENTITY, 'p1'],
      ['u1', 'delete', PRODUCT_ENTITY, 'p1'],
    ]);
    expect(rows[0][4]).toMatchObject({ after: { code: 'P-02', name: 'Poster', price: 5 } });
    expect(rows[1][4]).toEqual({ changes: ['price'], before: { price: 10 }, after: { name: 'Brochure', code: 'P-01', price: 12 } });
    expect(rows[2][4]).toMatchObject({ before: { name: 'Brochure' }, note: 'deactivated' });
  });

  it('negative: an edit that changes nothing writes no row', async () => {
    const { rows, audit } = auditSpy();
    await new ProductService(productDb() as never, audit as never).update('p1', { name: 'Brochure', price: 10 }, 'u1');
    expect(rows).toEqual([]);
  });

  it('an audit that throws or rejects never fails the write; no audit service still works', async () => {
    await expect(new ProductService(productDb() as never, throwingSync as never).create({ code: 'X', name: 'X' }, 'u1')).resolves.toMatchObject({ id: 'p2' });
    await expect(new ProductService(productDb() as never, throwingAsync as never).create({ code: 'X', name: 'X' }, 'u1')).resolves.toMatchObject({ id: 'p2' });
    await expect(new ProductService(productDb() as never).update('p1', { price: 3 })).resolves.toMatchObject({ price: 3 });
    await flush();
  });
});

// ── Display models ────────────────────────────────────────────────────────────
function modelDb() {
  const row = { id: 'm1', code: 'M-01', name: 'Tower model', category: 'scale', status: 'in_stock', currentAgencyId: null as string | null };
  return {
    model: {
      findUnique: async ({ where }: { where: { id?: string; code?: string } }) => (where.id === 'm1' ? { ...row } : null),
      create: async ({ data }: { data: Record<string, unknown> }) => ({ ...row, ...data, id: 'm2' }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...row, ...data, currentAgency: data.currentAgencyId ? { code: 'A1', name: 'Acme Realty' } : null }),
    },
    modelTransaction: { create: async () => ({ id: 't1' }) },
  };
}

describe('Display models (/models)', () => {
  it('create, edit, status, deploy and return each record one row', async () => {
    const { rows, audit } = auditSpy();
    const svc = new ModelService(modelDb() as never, audit as never);
    const user = { id: 'u1', role: 'admin' } as never;
    await svc.create({ code: 'M-02', name: 'Villa model' }, 'u1');
    await svc.update('m1', { name: 'Tower model', category: 'large' }, 'u1');
    await svc.setStatus('m1', { status: 'damaged' as never }, 'u1');
    await svc.deploy(user, { modelId: 'm1', agencyId: 'ag1' });
    await svc.returnToStock(user, { modelId: 'm1' });
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u1', 'create', DISPLAY_MODEL_ENTITY, 'm2'],
      ['u1', 'update', DISPLAY_MODEL_ENTITY, 'm1'],
      ['u1', 'update', DISPLAY_MODEL_ENTITY, 'm1'],
      ['u1', 'update', DISPLAY_MODEL_ENTITY, 'm1'],
      ['u1', 'update', DISPLAY_MODEL_ENTITY, 'm1'],
    ]);
    expect(rows[1][4]).toMatchObject({ changes: ['category'], before: { category: 'scale' }, after: { category: 'large' } });
    expect(rows[2][4]).toMatchObject({ changes: ['status'], after: { status: 'damaged' } });
    expect(rows[3][4]).toMatchObject({ changes: ['currentAgencyId', 'status'], note: 'deployed to Acme Realty' });
    expect(rows[4][4]).toMatchObject({ note: 'returned to stock' });
  });

  it('negative: a status set to what it already is writes no row', async () => {
    const { rows, audit } = auditSpy();
    await new ModelService(modelDb() as never, audit as never).setStatus('m1', { status: 'in_stock' as never }, 'u1');
    expect(rows).toEqual([]);
  });
});

// ── Unit requests (/price-list, Requests tab) ─────────────────────────────────
function unitRequestDb() {
  const row = { id: 'r1', requestType: 'hold', project: 'Harmonia', room: 'A-101', status: 'new', closerId: null as string | null, closerNote: null, note: null, appointmentAt: null, followUpAt: null, requestedById: 'u1', customerName: 'Somchai Jaidee', customerAge: '40' };
  return {
    unitRequest: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({ ...row, ...data, id: 'r2' }),
      findUnique: async () => ({ ...row }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...row, ...data }),
    },
    employee: { findFirst: async () => null },
  };
}

describe('Unit requests (/price-list)', () => {
  const notif = { createInAppFor: async () => undefined };
  const messaging = { notifyEmployeeFor: async () => undefined };

  it('create, update and assign each record one row; the customer name never goes in', async () => {
    const { rows, audit } = auditSpy();
    const svc = new UnitRequestService(unitRequestDb() as never, messaging as never, notif as never, audit as never);
    await svc.create('u1', { requestType: 'hold', project: 'Harmonia', room: 'A-101', customerName: 'Somchai Jaidee' });
    await svc.update('r1', { status: 'contacted', closerNote: 'called back' }, { id: 'u2', role: 'manager' });
    await svc.assignCloser('r1', 'u3', 'u4');
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u1', 'create', UNIT_REQUEST_ENTITY, 'r2'],
      ['u2', 'update', UNIT_REQUEST_ENTITY, 'r1'],
      ['u4', 'assign', UNIT_REQUEST_ENTITY, 'r1'],
    ]);
    expect(rows[0][4]).toMatchObject({ after: { name: 'hold Harmonia A-101', status: 'new' } });
    expect(rows[1][4]).toMatchObject({ changes: ['status', 'closerNote'], before: { status: 'new' }, after: { status: 'contacted' } });
    expect(rows[2][4]).toMatchObject({ changes: ['closerId', 'status'], after: { closerId: 'u3', status: 'closer_review' } });
    expect(JSON.stringify(rows)).not.toContain('Somchai');
    expect(JSON.stringify(rows)).not.toContain('customerAge');
  });
});

// ── Selling quota (/selling-quota) ────────────────────────────────────────────
function quotaDb() {
  const tx = {
    promotionQuotaUnit: { create: async () => ({}), update: async () => ({}) },
    promotionQuotaHistory: { create: async () => ({ id: 'h1' }) },
  };
  return {
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    promotion: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id }),
      findMany: async () => [{ id: 'pr1', title: 'Year end', authorId: 'u9' }, { id: 'pr2', title: 'New year', authorId: 'u9' }],
    },
    unit: {
      findMany: async () => [{ id: 'n1', status: 'available' }, { id: 'n2', status: 'available' }],
      findUnique: async () => ({ status: 'available', project: 'Harmonia', room: 'A-101' }),
    },
    promotionQuotaUnit: { findFirst: async () => ({ id: 'q1', promotionId: 'pr1', unitId: 'n1' }) },
  };
}

describe('Selling quota (/selling-quota)', () => {
  const outbox = { emit: async () => 1, managerUserIds: async () => [] };
  const actor = { userId: 'u1', role: 'manager' };

  it('adding units is ONE row for the batch; removing and moving one each', async () => {
    const { rows, audit } = auditSpy();
    const svc = new QuotaService(quotaDb() as never, outbox as never, audit as never);
    await svc.addUnits(actor, 'pr1', ['n1', 'n2']);
    await svc.removeUnit(actor, 'pr1', 'n1');
    await svc.moveUnit(actor, 'n1', 'pr2');
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u1', 'create', SELLING_QUOTA_ENTITY, 'pr1'],
      ['u1', 'delete', SELLING_QUOTA_ENTITY, 'pr1'],
      ['u1', 'update', SELLING_QUOTA_ENTITY, 'pr2'],
    ]);
    expect(rows[0][4]).toMatchObject({ after: { units: 2 } });
    expect(rows[1][4]).toMatchObject({ before: { unitId: 'n1', room: 'Harmonia A-101' } });
    expect(rows[2][4]).toMatchObject({ changes: ['promotionId'], before: { promotionId: 'pr1' }, after: { promotionId: 'pr2' }, note: 'unit moved from Year end to New year' });
  });

  it('negative: a refused move (not a manager) writes nothing', async () => {
    const { rows, audit } = auditSpy();
    const svc = new QuotaService(quotaDb() as never, outbox as never, audit as never);
    await expect(svc.moveUnit({ userId: 'u1', role: 'sales' }, 'n1', 'pr2')).rejects.toThrow();
    expect(rows).toEqual([]);
  });
});

// ── POSM (/posm) ──────────────────────────────────────────────────────────────
function posmDb() {
  const item = { id: 'i1', code: 'BR-1', name: 'Brochure', category: 'print', unit: 'pcs', stockQty: 50, reorderPoint: 5, isActive: true, description: null };
  const tx = {
    posmItem: { findUnique: async () => ({ ...item }), update: async ({ data }: { data: Record<string, unknown> }) => ({ ...item, ...data }) },
    posmTransaction: { create: async () => ({ id: 'pt1', posmItem: { code: 'BR-1', name: 'Brochure', unit: 'pcs' } }) },
  };
  return {
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    posmItem: {
      findUnique: async ({ where }: { where: { id?: string; code?: string } }) => (where.id === 'i1' ? { ...item } : null),
      create: async ({ data }: { data: Record<string, unknown> }) => ({ ...item, ...data, id: 'i2' }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...item, ...data }),
    },
    // no stock locations: the direct (pre-ledger) path
    stockLocation: { findMany: async () => [] },
    stockBalance: { findMany: async () => [] },
    visitPlan: { findUnique: async () => ({ id: 'v1', employeeId: 'e1' }) },
  };
}

describe('POSM (/posm)', () => {
  const admin = { id: 'u1', role: 'admin', activeRole: 'admin' } as never;

  it('item create, edit, stock correction and handout each record one row', async () => {
    const { rows, audit } = auditSpy();
    const svc = new PosmService(posmDb() as never, {} as never, audit as never);
    await svc.createItem({ code: 'BR-2', name: 'Flyer' }, 'u1');
    await svc.updateItem('i1', { reorderPoint: 10 }, 'u1');
    await svc.adjustStock(admin, 'i1', -3);
    await svc.giveOut(admin, { visitPlanId: 'v1', posmItemId: 'i1', quantity: 2 });
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u1', 'create', POSM_ITEM_ENTITY, 'i2'],
      ['u1', 'update', POSM_ITEM_ENTITY, 'i1'],
      ['u1', 'update', POSM_ITEM_ENTITY, 'i1'],
      ['u1', 'create', POSM_TRANSACTION_ENTITY, 'pt1'],
    ]);
    expect(rows[1][4]).toEqual({ changes: ['reorderPoint'], before: { reorderPoint: 5 }, after: { name: 'Brochure', code: 'BR-1', reorderPoint: 10 } });
    expect(rows[2][4]).toMatchObject({ changes: ['stockQty'], before: { stockQty: 50 }, after: { stockQty: 47 }, note: 'stock corrected (-3)' });
    expect(rows[3][4]).toMatchObject({ after: { name: 'Brochure', quantity: 2 }, note: 'handed out on a visit' });
  });

  it('an audit that throws or rejects never fails the write', async () => {
    await expect(new PosmService(posmDb() as never, {} as never, throwingSync as never).createItem({ code: 'X', name: 'X' }, 'u1')).resolves.toMatchObject({ id: 'i2' });
    await expect(new PosmService(posmDb() as never, {} as never, throwingAsync as never).updateItem('i1', { name: 'Y' }, 'u1')).resolves.toMatchObject({ name: 'Y' });
    await flush();
  });
});

// ── Inventory (/inventory) ────────────────────────────────────────────────────
function inventoryDb() {
  const loc = { id: 'l1', name: 'Main store', type: 'warehouse', project: null, note: null, isActive: true };
  const balances: Record<string, number> = { 'i1:l1': 20, 'i1:l2': 0 };
  const tx = {
    stockBalance: {
      findUnique: async ({ where }: { where: { id?: string; itemId_locationId?: { itemId: string; locationId: string } } }) => {
        if (where.itemId_locationId) return { id: `${where.itemId_locationId.itemId}:${where.itemId_locationId.locationId}` };
        return { qty: balances[where.id!] ?? 0 };
      },
      create: async ({ data }: { data: { itemId: string; locationId: string } }) => ({ id: `${data.itemId}:${data.locationId}` }),
      update: async ({ where, data }: { where: { id: string }; data: { qty: number } }) => { balances[where.id] = data.qty; return {}; },
      aggregate: async () => ({ _sum: { qty: 20 } }),
    },
    stockTransaction: { create: async () => ({}) },
    posmItem: { update: async () => ({}) },
    $executeRawUnsafe: async () => 0,
  };
  return {
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    stockLocation: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({ ...loc, ...data, id: 'l2' }),
      findUnique: async () => ({ ...loc }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...loc, ...data }),
    },
    posmItem: { findUnique: async () => ({ name: 'Brochure', code: 'BR-1' }) },
  };
}

describe('Inventory (/inventory)', () => {
  const outbox = { emit: async () => 1, managerUserIds: async () => [] };
  const manager = { userId: 'u1', role: 'manager' };

  it('location create and edit, a posted move and a transfer each record one row', async () => {
    const { rows, audit } = auditSpy();
    const svc = new InventoryService(inventoryDb() as never, outbox as never, audit as never);
    await svc.createLocation(manager, { name: 'Site office', type: 'sales_office' });
    await svc.updateLocation(manager, 'l1', { name: 'Main store', isActive: false });
    const posted = await svc.post(manager, { itemId: 'i1', locationId: 'l1', type: 'receive', qty: 5 });
    const moved = await svc.transfer(manager, { itemId: 'i1', sourceLocationId: 'l1', destLocationId: 'l2', qty: 4 });
    await flush();
    expect(rows.map((r) => r.slice(0, 4))).toEqual([
      ['u1', 'create', STOCK_LOCATION_ENTITY, 'l2'],
      ['u1', 'update', STOCK_LOCATION_ENTITY, 'l1'],
      ['u1', 'create', STOCK_TRANSACTION_ENTITY, posted.id],
      ['u1', 'create', STOCK_TRANSACTION_ENTITY, moved.transferGroupId],
    ]);
    expect(rows[1][4]).toEqual({ changes: ['isActive'], before: { isActive: true }, after: { name: 'Main store', isActive: false } });
    expect(rows[2][4]).toMatchObject({ after: { name: 'Brochure', type: 'receive', qty: 5, balanceAfter: 25 }, note: 'stock receive' });
    expect(rows[3][4]).toMatchObject({ after: { name: 'Brochure', type: 'transfer', qty: 4, sourceLocationId: 'l1', destLocationId: 'l2' } });
  });

  it('negative: a move another module posts for itself (skipPermission) is not double-logged here', async () => {
    const { rows, audit } = auditSpy();
    const svc = new InventoryService(inventoryDb() as never, outbox as never, audit as never);
    await svc.post(manager, { itemId: 'i1', locationId: 'l1', type: 'receive', qty: 1, refType: 'pr', refId: 'pr1' }, { skipPermission: true });
    await flush();
    expect(rows).toEqual([]);
  });

  it('an audit that rejects never fails a stock move; no audit service still moves stock', async () => {
    await expect(new InventoryService(inventoryDb() as never, outbox as never, throwingAsync as never)
      .post(manager, { itemId: 'i1', locationId: 'l1', type: 'receive', qty: 1 })).resolves.toMatchObject({ balanceAfter: 21 });
    await expect(new InventoryService(inventoryDb() as never, outbox as never)
      .post(manager, { itemId: 'i1', locationId: 'l1', type: 'receive', qty: 1 })).resolves.toMatchObject({ balanceAfter: 21 });
    await flush();
  });
});

// ── Distribution (Inventory / POSM pages) ─────────────────────────────────────
describe('Distribution', () => {
  it('a recorded distribution writes one row with names and counts, never its evidence files', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'distribution', 'distribution.service.ts'), 'utf8');
    expect(STOCK_DISTRIBUTION_ENTITY).toBe('stock_distribution');
    const calls = src.match(/recordAudit\(/g) ?? [];
    expect(calls).toHaveLength(1);
    const block = src.slice(src.indexOf('recordAudit(this.audit'), src.indexOf("await this.outbox.emit('stock_distributed'"));
    expect(block).toContain("'create', STOCK_DISTRIBUTION_ENTITY, created.id");
    expect(block).toContain('files: files.length');
    expect(block).not.toMatch(/saved|\.path|buffer|receivedBy|deliveredBy/);
  });
});
