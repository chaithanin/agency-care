import { auditChanges, auditSnapshot, recordAudit } from '../../src/audit/audit-record';
import { ProjectService } from '../../src/project/project.service';
import { MasterDataController } from '../../src/master-data/master-data.controller';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';
import { BookingService } from '../../src/booking/booking.service';
import { CommissionSettingsService } from '../../src/commission/commission-settings.service';
import { linkOf, pageEntityOf, ruleFor } from '../../../web/src/utils/activityHistory';

/**
 * History for sales, product and reference data (owner, 2026-11-30 and 2026-12-01).
 *
 * What he asked (30 Nov): "add here and in every page in the system - history activities logs -
 * the running list of all our staff activities, updates ... whom edit information or add new
 * information". #471 put a History button on every page. On 1 Dec: finish it - about 25 modules
 * still wrote NO audit row, so their History was empty.
 *
 * What was wrong in this area:
 *   - Projects, Master Data (regions, branches, departments, items), Contacts (a customer's
 *     contact/sub-records), the duplicate-customer override, customer imports, the Price List's
 *     promo flag / active file / unit delete / sheet import, and the default commission rates wrote
 *     nothing at all;
 *   - a unit edit was recorded only when it released a sold room;
 *   - a customer edit copied EVERY value sent into the audit row - phone, e-mail and National ID
 *     included - as an object History could not read ("details: changes").
 *   (Calls, deposits, construction, training, training tests, evaluations, products, display
 *   models, POSM, inventory, unit requests and selling quota: history-sales-a/b.spec.ts.)
 *
 * What this proves: each write produces exactly ONE audit row with the right entity, action and
 * id, an edit lists only the fields that changed, private values are never copied, a failing
 * audit never fails the write, and every page in the area opens History on its own records.
 */

type Call = unknown[];
const makeAudit = () => {
  const logs: Call[] = [];
  return { logs, audit: { log: async (...a: unknown[]) => { logs.push(a); } } };
};
const throwingAudit = { log: () => { throw new Error('audit down'); } };
const rejectingAudit = { log: async () => { throw new Error('audit down'); } };
const json = (v: unknown) => JSON.stringify(v);

// ── the shared helper ────────────────────────────────────────────────────────

describe('audit-changes helper', () => {
  it('lists only the fields that really changed, with before and after', () => {
    const m = auditChanges({ name: 'A', price: 5, status: 'x' }, { name: 'A', price: 6, status: 'x' }, undefined, { name: 'A' });
    expect(m).toEqual({ changes: ['price'], before: { price: 5 }, after: { name: 'A', price: 6 } });
  });

  it('treats 5, "5" and a Decimal 5 as the same, and a Date as its ISO string', () => {
    const dec = { toFixed: () => '5', toString: () => '5', valueOf: () => 5 };
    const d = new Date('2026-12-01T00:00:00Z');
    expect(auditChanges({ a: 5, b: d, c: '' }, { a: dec, b: d.toISOString(), c: null }).changes).toEqual([]);
  });

  it('never copies a private value or a long text - it only names the field', () => {
    const long = 'x'.repeat(500);
    const m = auditChanges(
      { phone: '0811111111', email: 'a@b.c', nationalId: '1', bankAccount: '123', pitch: 'short', password: 'p' },
      { phone: '0822222222', email: 'z@b.c', nationalId: '2', bankAccount: '456', pitch: long, password: 'q' },
    );
    expect(m.changes).toEqual(['phone', 'email', 'nationalId', 'bankAccount', 'pitch', 'password']);
    expect(m.before).toEqual({ pitch: 'short' });
    expect(m.after).toEqual({});
    expect(json(m)).not.toMatch(/08[12]|@b\.c|456|xxxx/);
  });

  it('negative: a pass mark is not a password, so it is shown', () => {
    expect(auditChanges({ passingScore: 70, passed: false }, { passingScore: 80, passed: true }).after)
      .toEqual({ passingScore: 80, passed: true });
  });

  it('a snapshot keeps only short, non-private facts', () => {
    expect(auditSnapshot({ name: 'N', phone: '08', note: 'y'.repeat(300), tags: ['a'], qty: 0 }, ['name', 'phone', 'note', 'tags', 'qty']))
      .toEqual({ name: 'N', qty: 0 });
  });

  it('recordAudit swallows a sync throw and a rejection, and does nothing without a service', async () => {
    expect(() => recordAudit(throwingAudit, 'u', 'create', 'x', 'i')).not.toThrow();
    expect(() => recordAudit(rejectingAudit, 'u', 'create', 'x', 'i')).not.toThrow();
    expect(() => recordAudit(undefined, 'u', 'create', 'x', 'i')).not.toThrow();
    await new Promise((r) => setImmediate(r)); // no unhandled rejection surfaces
  });
});

// ── Projects ─────────────────────────────────────────────────────────────────

describe('Projects (/projects)', () => {
  const db = () => {
    const rows: Record<string, Record<string, unknown>> = { p1: { id: 'p1', name: 'Harmonia', status: 'active', bankAccount: '111-222' } };
    return {
      rows,
      project: {
        create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'p2', ...data }),
        findUnique: async ({ where }: { where: { id: string } }) => (rows[where.id] ? { ...rows[where.id] } : null),
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({ ...rows[where.id], ...data }),
        delete: async ({ where }: { where: { id: string } }) => ({ ...rows[where.id] }),
      },
    };
  };

  it('create, edit and delete each write one row, by the person who did it', async () => {
    const { logs, audit } = makeAudit();
    const svc = new ProjectService(db() as never, audit as never);
    await svc.create({ name: 'Olympus', location: 'BKK' }, 'u1');
    await svc.update('p1', { status: 'sold_out', name: 'Harmonia' }, 'u2');
    await svc.remove('p1', 'u3');
    expect(logs.map((l) => l.slice(0, 4))).toEqual([
      ['u1', 'create', 'project', 'p2'],
      ['u2', 'update', 'project', 'p1'],
      ['u3', 'delete', 'project', 'p1'],
    ]);
    expect(logs[0][4]).toEqual({ after: { name: 'Olympus', location: 'BKK' } });
    expect(logs[1][4]).toEqual({ changes: ['status'], before: { status: 'active' }, after: { name: 'Harmonia', status: 'sold_out' } });
  });

  it('an edit that changes nothing writes no row; the bank account is named, never copied', async () => {
    const { logs, audit } = makeAudit();
    const svc = new ProjectService(db() as never, audit as never);
    await svc.update('p1', { name: 'Harmonia' }, 'u1');
    expect(logs).toHaveLength(0);
    await svc.update('p1', { bankAccount: '999-000' }, 'u1');
    expect(logs).toHaveLength(1);
    expect(logs[0][4]).toMatchObject({ changes: ['bankAccount'] });
    expect(json(logs[0])).not.toMatch(/111-222|999-000/);
  });

  it('a failing audit never fails the save; without the service it still saves', async () => {
    await expect(new ProjectService(db() as never, throwingAudit as never).create({ name: 'X' }, 'u')).resolves.toMatchObject({ id: 'p2' });
    await expect(new ProjectService(db() as never, rejectingAudit as never).remove('p1', 'u')).resolves.toMatchObject({ id: 'p1' });
    await expect(new ProjectService(db() as never).update('p1', { status: 'x' })).resolves.toMatchObject({ status: 'x' });
  });
});

// ── Master data ──────────────────────────────────────────────────────────────

describe('Master data (/master-data)', () => {
  const model = (seed: Record<string, unknown>) => ({
    create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'new', ...data }),
    findUnique: async () => ({ ...seed }),
    update: async ({ data }: { data: Record<string, unknown> }) => ({ ...seed, ...data }),
    delete: async () => ({ ...seed }),
  });
  const db = () => ({
    region: model({ id: 'r1', code: 'N', name: 'North', isActive: true }),
    branch: model({ id: 'b1', code: 'B1', name: 'Branch 1', regionId: 'r1', isActive: true }),
    department: model({ id: 'd1', code: 'HR', name: 'Human Resources', isActive: true, sortOrder: 0 }),
    masterData: model({ id: 'i1', category: 'visit_type', code: 'V', nameEn: 'Visit', nameTh: 'x', sortOrder: 1, isActive: true }),
  });
  const user = { id: 'u-admin' };

  it('each of the four record types writes one row per create, edit and delete', async () => {
    const { logs, audit } = makeAudit();
    const ctl = new MasterDataController(db() as never, audit as never);
    await ctl.createRegion({ code: 'S', name: 'South' }, user);
    await ctl.updateRegion('r1', { name: 'Northern' }, user);
    await ctl.deleteRegion('r1', user);
    await ctl.createBranch({ code: 'B2', name: 'Branch 2' }, user);
    await ctl.updateBranch('b1', { regionId: 'r2' }, user);
    await ctl.deleteBranch('b1', user);
    await ctl.createDept({ code: 'IT', name: 'IT' }, user);
    await ctl.updateDept('d1', { isActive: false }, user);
    await ctl.deleteDept('d1', user);
    await ctl.createItem({ category: 'task_type', code: 'T', nameEn: 'Task', nameTh: 'y' }, user);
    await ctl.updateItem('i1', { sortOrder: 2 }, user);
    await ctl.deleteItem('i1', user);
    expect(logs.map((l) => l.slice(0, 4))).toEqual([
      ['u-admin', 'create', 'region', 'new'], ['u-admin', 'update', 'region', 'r1'], ['u-admin', 'delete', 'region', 'r1'],
      ['u-admin', 'create', 'branch', 'new'], ['u-admin', 'update', 'branch', 'b1'], ['u-admin', 'delete', 'branch', 'b1'],
      ['u-admin', 'create', 'department', 'new'], ['u-admin', 'update', 'department', 'd1'], ['u-admin', 'delete', 'department', 'd1'],
      ['u-admin', 'create', 'master_data_item', 'new'], ['u-admin', 'update', 'master_data_item', 'i1'], ['u-admin', 'delete', 'master_data_item', 'i1'],
    ]);
    expect(logs[1][4]).toEqual({ changes: ['name'], before: { name: 'North' }, after: { name: 'Northern' } });
    expect(logs[10][4]).toEqual({ changes: ['sortOrder'], before: { sortOrder: 1 }, after: { name: 'Visit', sortOrder: 2 } });
    expect(logs[2][4]).toMatchObject({ before: { name: 'North', code: 'N' } });
  });

  it('negative: an edit that changes nothing writes no row', async () => {
    const { logs, audit } = makeAudit();
    await new MasterDataController(db() as never, audit as never).updateRegion('r1', { name: 'North' }, user);
    expect(logs).toEqual([]);
  });

  it('a failing audit never fails the write', async () => {
    await expect(new MasterDataController(db() as never, throwingAudit as never).createRegion({ code: 'S', name: 'S' }, user)).resolves.toMatchObject({ id: 'new' });
    await expect(new MasterDataController(db() as never, rejectingAudit as never).deleteDept('d1', user)).resolves.toMatchObject({ id: 'd1' });
    await expect(new MasterDataController(db() as never).updateItem('i1', { code: 'W' })).resolves.toMatchObject({ code: 'W' });
  });
});

// ── Customers, contacts, overrides, imports ──────────────────────────────────

describe('Customers and contacts (/customers, /contacts)', () => {
  const manager = { id: 'u-mgr', role: 'manager' } as never;
  const lead = { id: 'c1', name: 'Somchai', phone: '0811111111', email: 'old@x.com', nationalId: '1100', status: 'active', note: 'n' };
  const build = (audit: unknown) => {
    const prisma = {
      customerLead: {
        findUnique: async () => ({ ...lead }),
        update: async ({ data }: { data: Record<string, unknown> }) => ({ ...lead, ...data }),
        findFirst: async () => null,
        create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'c9', ...data }),
      },
      customerRecord: { create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'r1', ...data }) },
      customerDuplicateOverride: {
        create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'o1', status: 'pending', ...data }),
        findUnique: async () => ({ id: 'o1', status: 'pending', firstName: 'Somchai', lastName: 'K' }),
        update: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'o1', firstName: 'Somchai', lastName: 'K', ...data }),
      },
      importBatch: { create: async () => ({ id: 'batch1' }), update: async () => ({}) },
      employee: { findFirst: async () => null },
    };
    return new CustomerLeadService(prisma as never, {} as never, audit as never, {} as never, { emit: () => {} } as never, undefined);
  };

  it('an edit records the fields that changed - and never the phone, e-mail or National ID values', async () => {
    const { logs, audit } = makeAudit();
    await build(audit).update('c1', { phone: '0899999999', email: 'new@x.com', note: 'called back', status: 'active' }, manager);
    expect(logs).toHaveLength(1);
    expect(logs[0].slice(0, 4)).toEqual(['u-mgr', 'update', 'customer_lead', 'c1']);
    const meta = logs[0][4] as { changes: string[]; before: unknown; after: unknown };
    // status was sent but did not change, so it is not listed
    expect(meta.changes).toEqual(['phone', 'email', 'note']);
    expect(meta.after).toEqual({ name: 'Somchai', note: 'called back' });
    expect(json(meta)).not.toMatch(/0899999999|0811111111|new@x\.com|old@x\.com/);
  });

  it('a contact/sub-record added from Contacts writes one row with its kind, never its contents', async () => {
    const { logs, audit } = makeAudit();
    await build(audit).createRecord('c1', 'u-mgr', { kind: 'contact', data: { name: 'Mali', phone: '0855555555', email: 'm@x.com' } }, manager);
    expect(logs).toEqual([['u-mgr', 'create', 'customer_record', 'r1', { after: { kind: 'contact', leadId: 'c1' } }]]);
  });

  it('the quick "log contact" writes one row', async () => {
    const { logs, audit } = makeAudit();
    await build(audit).logContact('c1', '2026-12-05', manager);
    expect(logs).toHaveLength(1);
    expect(logs[0].slice(0, 4)).toEqual(['u-mgr', 'update', 'customer_lead', 'c1']);
    expect(logs[0][4]).toMatchObject({ changes: ['lastContactedAt', 'nextFollowUpAt'], note: 'logged a contact' });
  });

  it('a duplicate override: asked (name + reason, no phone digits) and decided', async () => {
    const { logs, audit } = makeAudit();
    const svc = build(audit);
    (svc as unknown as { checkDuplicate: unknown }).checkDuplicate = async () => ({ blocked: true, matchKey: 'somchai|k|1111', matches: [] });
    await svc.requestOverride('u-sale', { firstName: 'Somchai', lastName: 'K', phone: '0811111111', reason: 'Customer came back' });
    await svc.decideOverride('u-mgr', 'o1', true, 'ok');
    expect(logs.map((l) => l.slice(0, 4))).toEqual([
      ['u-sale', 'create', 'customer_duplicate_override', 'o1'],
      ['u-mgr', 'approve', 'customer_duplicate_override', 'o1'],
    ]);
    expect(logs[0][4]).toEqual({ after: { name: 'Somchai K', status: 'pending' }, reason: 'Customer came back' });
    expect(logs[1][4]).toMatchObject({ changes: ['status'], before: { status: 'pending' }, after: { status: 'approved' }, note: 'ok' });
    expect(json(logs)).not.toMatch(/1111/);
  });

  it('an import writes ONE summary row, not one per customer', async () => {
    const { logs, audit } = makeAudit();
    await build(audit).importMaster([{ name: 'A', phone: '01' }, { name: 'B', email: 'b@x' }, { name: '' }], 'u-admin');
    expect(logs).toHaveLength(1);
    expect(logs[0].slice(0, 4)).toEqual(['u-admin', 'create', 'customer_import', 'batch1']);
    expect(logs[0][4]).toMatchObject({ created: 2, skipped: 1, total: 3 });
  });

  it('a failing audit never fails a customer write', async () => {
    await expect(build(throwingAudit).createRecord('c1', 'u', { kind: 'contact' }, manager)).resolves.toMatchObject({ id: 'r1' });
    await expect(build(rejectingAudit).logContact('c1', undefined, manager)).resolves.toMatchObject({ id: 'c1' });
  });
});

// ── Price List ───────────────────────────────────────────────────────────────

describe('Price List (/price-list)', () => {
  const build = (audit: unknown) => {
    const units: Record<string, Record<string, unknown>> = {
      u1: { id: 'u1', project: 'Harmonia', room: 'A-101', status: 'available', isPromo: false, promoNote: null, priceTC: 100 },
    };
    const prisma = {
      unit: {
        findUnique: async ({ where }: { where: { id?: string } }) => (where.id ? { ...units[where.id] } : null),
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({ ...units[where.id], ...data }),
        delete: async ({ where }: { where: { id: string } }) => ({ ...units[where.id] }),
        create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'u9', ...data }),
      },
      unitPriceHistory: { deleteMany: async () => ({}), create: async () => ({}) },
      priceListFile: {
        findUnique: async () => ({ isActive: true }),
        update: async () => ({ id: 'f1', fileName: 'harmonia.pdf', isActive: false }),
      },
    };
    return new BookingService(prisma as never, audit as never, { emitChange: () => {} } as never, {} as never, {} as never);
  };

  it('promo flag, active file, unit delete and a sheet import each write one row', async () => {
    const { logs, audit } = makeAudit();
    const svc = build(audit);
    await svc.setUnitPromo('u1', true, 'Hot deal', 'u-mkt');
    await svc.setPriceListFileActive('f1', false, 'u-mkt');
    await svc.deleteUnit('u1', 'u-mkt');
    await svc.bulkImportUnits([{ project: 'Harmonia', room: 'A-102', priceTC: 1 }, { project: 'Harmonia', room: 'A-103' }], 'u-mkt');
    expect(logs.map((l) => l.slice(0, 4))).toEqual([
      ['u-mkt', 'update', 'unit', 'u1'],
      ['u-mkt', 'update', 'price_list_file', 'f1'],
      ['u-mkt', 'delete', 'unit', 'u1'],
      ['u-mkt', 'create', 'price_list_import', undefined],
    ]);
    expect(logs[0][4]).toEqual({ changes: ['isPromo', 'promoNote'], before: { isPromo: false, promoNote: null }, after: { name: 'Harmonia A-101', isPromo: true, promoNote: 'Hot deal' } });
    expect(logs[3][4]).toMatchObject({ created: 2, total: 2 });
  });

  it('negative: setting the promo it already has writes nothing; an empty sheet writes nothing', async () => {
    const { logs, audit } = makeAudit();
    const svc = build(audit);
    await svc.setUnitPromo('u1', false, undefined, 'u-mkt');
    await svc.bulkImportUnits([], 'u-mkt');
    expect(logs).toEqual([]);
  });

  it('a failing audit never fails a Price List write', async () => {
    await expect(build(throwingAudit).deleteUnit('u1', 'u')).resolves.toMatchObject({ id: 'u1' });
    await expect(build(rejectingAudit).setUnitPromo('u1', true, 'x', 'u')).resolves.toMatchObject({ isPromo: true });
  });
});

// ── Default commission rates ─────────────────────────────────────────────────

describe('Default commission rates (/commissions)', () => {
  const prisma = () => ({
    commissionSetting: { findUnique: jest.fn().mockResolvedValue({ companyDefaultPct: 8, freelanceDefaultPct: 3 }), upsert: jest.fn().mockReturnValue('u') },
    commissionRateChange: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn().mockReturnValue('c') },
    $transaction: jest.fn().mockResolvedValue([]),
  });
  const admin = { id: 'u-admin', role: 'admin', name: 'Admin' } as never;

  it('a change writes one row with the rate before and after; no change writes none', async () => {
    const { logs, audit } = makeAudit();
    const svc = new CommissionSettingsService(prisma() as never, audit as never);
    await svc.update(admin, { companyDefaultPct: '9' });
    await svc.update(admin, { companyDefaultPct: '8' });
    expect(logs).toEqual([['u-admin', 'update', 'commission_setting', 'singleton', {
      changes: ['companyDefaultPct'], before: { companyDefaultPct: 8 }, after: { name: 'default commission rates', companyDefaultPct: 9 },
    }]]);
  });

  it('a failing audit never fails the save', async () => {
    await expect(new CommissionSettingsService(prisma() as never, throwingAudit as never).update(admin, { freelanceDefaultPct: '4' })).resolves.toBeDefined();
  });
});

// ── the pages ────────────────────────────────────────────────────────────────

describe('every page in this area opens History on its own records', () => {
  const PAGES: Array<[string, string[]]> = [
    ['/contacts', ['customer_record', 'customer_lead']],
    ['/customers', ['customer_lead', 'customer_record', 'customer_duplicate_override', 'customer_import']],
    // and the invite campaigns started, renamed or closed there, and their customer lists (2026-12-06)
    ['/calls', ['call_history', 'call_campaign', 'call_campaign_target']],
    ['/deposits', ['agency_deposit', 'deposit_transaction']],
    ['/projects', ['project']],
    ['/construction', ['construction_schedule', 'construction_round']],
    ['/price-list', ['price_list_file', 'unit', 'price_list_import', 'unit_request']],
    ['/selling-quota', ['selling_quota']],
    ['/products', ['product']],
    ['/models', ['display_model']],
    ['/posm', ['posm_item', 'posm_transaction', 'stock_distribution']],
    // + the materials inventory's assets and suppliers (#34, 2026-12-15)
    ['/inventory', ['stock_location', 'stock_transaction', 'stock_distribution', 'posm_item', 'inventory_asset', 'inventory_supplier']],
    ['/master-data', ['region', 'branch', 'department', 'master_data_item']],
    ['/training', ['training_record']],
    ['/training-test', ['training_course', 'training_attempt']],
    ['/evaluations', ['employee_evaluation']],
  ];

  it.each(PAGES)('%s', (page, entities) => {
    expect(pageEntityOf(page)?.entities).toEqual(entities);
  });

  it('commissions also shows the default-rate changes', () => {
    expect(pageEntityOf('/commissions')?.entities).toContain('commission_setting');
  });

  it('negative: /training and /training-test do not swallow each other, and look-alikes are not matched', () => {
    expect(pageEntityOf('/training')?.label).toBe('Training');
    expect(pageEntityOf('/training-test')?.label).toBe('Training tests');
    expect(ruleFor('/projectsx')).toBeUndefined();
    expect(ruleFor('/modelsx')).toBeUndefined();
  });

  it('entries link to the page their record is on', () => {
    expect(linkOf('project', 'p1')).toBe('/projects');
    expect(linkOf('region', 'r1')).toBe('/master-data');
    expect(linkOf('master_data_item', 'i1')).toBe('/master-data');
    expect(linkOf('customer_record', 'r1')).toBe('/customers');
    expect(linkOf('unit', 'u1')).toBe('/price-list');
    expect(linkOf('unit_request', 'q1')).toBe('/price-list');
    expect(linkOf('call_history', 'c1')).toBe('/calls');
    expect(linkOf('training_attempt', 'a1')).toBe('/training-test');
    expect(linkOf('stock_distribution', 'd1')).toBe('/inventory');
    expect(linkOf('inventory_asset', 'a1')).toBe('/inventory?asset=a1');
    expect(linkOf('inventory_supplier', 's1')).toBe('/inventory?tab=suppliers');
    expect(linkOf('commission_setting', 'singleton')).toBe('/commissions');
    expect(linkOf('customer_lead', 'c1')).toBe('/customers/c1');
    expect(linkOf('project', null)).toBeNull();
  });
});
