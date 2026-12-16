import { readFileSync } from 'fs';
import { join } from 'path';
import { MATERIALS_INVENTORY_STATEMENTS as S, applyMaterialsInventoryMigrations } from '../../src/inventory/materials-inventory.migrations';

/**
 * Materials inventory (#34, owner 2026-12-15): the SQL that creates the new tables and columns.
 *
 * What this proves:
 *   1. every statement is idempotent and additive - it can run on every boot, on any database,
 *      and never drops, renames, retypes or rewrites what is there;
 *   2. the SQL and schema.prisma describe the same tables and columns (a column in one and not the
 *      other is a query that fails in production);
 *   3. it runs last from applyPendingMigrations, and a failure is caught and logged;
 *   4. no table or column of the unmerged requisition stack (#538-#547) is created here.
 */
const root = join(__dirname, '..', '..');
const schema = readFileSync(join(root, 'prisma', 'schema.prisma'), 'utf8');
const prismaService = readFileSync(join(root, 'src', 'prisma', 'prisma.service.ts'), 'utf8');
const migrationSrc = readFileSync(join(root, 'src', 'inventory', 'materials-inventory.migrations.ts'), 'utf8');

function model(name: string): string {
  const m = new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`).exec(schema);
  if (!m) throw new Error(`model ${name} not found`);
  return m[1];
}
/** The database column names of a model's scalar fields (its @map, else its own name). */
function columnsOf(name: string, only?: string[]): string[] {
  const out: string[] = [];
  for (const line of model(name).split('\n')) {
    const m = /^\s+(\w+)\s+(String|Int|Boolean|DateTime|Decimal)\??/.exec(line);
    if (!m) continue;
    if (only && !only.includes(m[1])) continue;
    const mapped = /@map\("([^"]+)"\)/.exec(line);
    out.push(mapped ? mapped[1] : m[1]);
  }
  return out.sort();
}
function tableColumns(table: string): string[] {
  const stmt = S.find((s) => s.includes(`CREATE TABLE IF NOT EXISTS "${table}"`));
  if (!stmt) throw new Error(`no CREATE TABLE for ${table}`);
  return [...stmt.matchAll(/^\s+"([a-z_]+)" [A-Z]/gm)].map((m) => m[1]).sort();
}

describe('1. idempotent and additive only', () => {
  it('every statement is CREATE ... IF NOT EXISTS or ADD COLUMN IF NOT EXISTS', () => {
    expect(S.length).toBeGreaterThan(5);
    for (const sql of S) {
      const ok = /^CREATE TABLE IF NOT EXISTS /.test(sql) || /^CREATE (UNIQUE )?INDEX IF NOT EXISTS /.test(sql)
        || (/^ALTER TABLE "posm_items"\s/.test(sql) && sql.split('ADD COLUMN').length - 1 === sql.split('ADD COLUMN IF NOT EXISTS').length - 1);
      expect({ sql, ok }).toEqual({ sql, ok: true });
    }
  });

  it('nothing is dropped, renamed, retyped, updated or deleted', () => {
    const all = S.join('\n');
    expect(all).not.toMatch(/\bDROP\b|\bRENAME\b|\bALTER COLUMN\b|\bUPDATE\b|\bDELETE FROM\b|\bTRUNCATE\b|\bINSERT\b/i);
  });

  it('the new posm_items columns are nullable or defaulted, so existing rows need no backfill', () => {
    const alter = S.find((s) => s.startsWith('ALTER TABLE "posm_items"'))!;
    for (const line of alter.split('\n').filter((l) => l.includes('ADD COLUMN'))) {
      if (/NOT NULL/.test(line)) expect(line).toMatch(/DEFAULT /);
    }
    expect(alter).toMatch(/"item_kind" TEXT NOT NULL DEFAULT 'consumable'/);
  });

  it('the undo statements are written down in a comment, and nowhere the app runs them', () => {
    expect(migrationSrc).toMatch(/Undo[\s\S]*DROP TABLE IF EXISTS "inv_assets"[\s\S]*DROP TABLE IF EXISTS "inv_suppliers"/);
    expect(S.join('\n')).not.toMatch(/DROP/);
  });

  it('runs the statements in order and says it is ready; stops at the first failure', async () => {
    const ran: string[] = [];
    const log = jest.fn();
    await applyMaterialsInventoryMigrations({ $executeRawUnsafe: async (sql: string) => { ran.push(sql); } }, { log } as never);
    expect(ran).toEqual([...S]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('materials-inventory ready'));

    let n = 0;
    await expect(applyMaterialsInventoryMigrations({ $executeRawUnsafe: async () => { if (++n === 2) throw new Error('boom'); } }, { log } as never))
      .rejects.toThrow('boom');
    expect(n).toBe(2);
  });
});

describe('2. the SQL mirrors schema.prisma', () => {
  it('inv_suppliers has exactly the columns of InvSupplier', () => {
    expect(tableColumns('inv_suppliers')).toEqual(columnsOf('InvSupplier'));
    expect(model('InvSupplier')).toContain('@@map("inv_suppliers")');
  });

  it('inv_assets has exactly the columns of InvAsset', () => {
    expect(tableColumns('inv_assets')).toEqual(columnsOf('InvAsset'));
    expect(model('InvAsset')).toContain('@@map("inv_assets")');
  });

  it('the four PosmItem fields are the four columns the ALTER adds', () => {
    const alter = S.find((s) => s.startsWith('ALTER TABLE "posm_items"'))!;
    const added = [...alter.matchAll(/ADD COLUMN IF NOT EXISTS "([a-z_]+)"/g)].map((m) => m[1]).sort();
    expect(added).toEqual(columnsOf('PosmItem', ['itemKind', 'projectId', 'supplierId', 'unitCost']));
    expect(added).toEqual(['item_kind', 'project_id', 'supplier_id', 'unit_cost']);
  });

  it('the unique tag and supplier code are unique in both', () => {
    expect(S.join('\n')).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "inv_assets_tag_key" ON "inv_assets"("tag")');
    expect(S.join('\n')).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "inv_suppliers_code_key" ON "inv_suppliers"("code")');
    expect(model('InvAsset')).toMatch(/tag\s+String\s+@unique/);
    expect(model('InvSupplier')).toMatch(/code\s+String\?\s+@unique/);
  });

  it('every @@index of the new models has its CREATE INDEX', () => {
    const all = S.join('\n');
    for (const [m, table] of [['InvAsset', 'inv_assets'], ['PosmItem', 'posm_items']] as const) {
      for (const idx of model(m).matchAll(/@@index\(\[(\w+)\]\)/g)) {
        const col = /@map\("([^"]+)"\)/.exec(model(m).split('\n').find((l) => new RegExp(`^\\s+${idx[1]}\\s`).test(l)) ?? '')?.[1] ?? idx[1];
        if (m === 'PosmItem' && !['project_id', 'supplier_id'].includes(col)) continue; // the older indexes are not ours
        expect(all).toContain(`"${table}_${col}_idx" ON "${table}"("${col}")`);
      }
    }
  });
});

describe('3. called from applyPendingMigrations after every older step, errors caught', () => {
  it('is imported and only other additive migrations follow it', () => {
    expect(prismaService).toContain("import { applyMaterialsInventoryMigrations } from '../inventory/materials-inventory.migrations';");
    const body = prismaService.slice(prismaService.indexOf('private async applyPendingMigrations()'));
    const end = body.indexOf('\n  }\n');
    const steps = body.slice(0, end).split('\n').filter((l) => /^\s+await /.test(l));
    const at = steps.findIndex((l) => l.includes('applyMaterialsInventoryMigrations(this).catch('));
    expect(at).toBeGreaterThan(steps.findIndex((l) => l.includes('await this.ensureTargetList();')));
    expect(steps[at]).toContain('materials-inventory:');
    // several additive migrations of the 15 Dec feedback end that method; only such steps may follow
    for (const later of steps.slice(at + 1)) expect(later).toMatch(/^\s+await apply[A-Za-z]+Migrations\(this[^)]*\)[^;]*\.catch\(/);
  });
});

describe('4. no clash with the requisition stack (#538-#547)', () => {
  // The tables and posm_items / stock_locations columns that stack adds (materials-requisition.migration.ts).
  const STACK_TABLES = ['material_request_items', 'material_request_approvals', 'material_role_assignments', 'material_request_payments',
    'material_request_issues', 'material_settings', 'booking_sync_runs', 'booking_sso_jti', 'booking_user_projects'];
  const STACK_ITEM_COLUMNS = ['image_path', 'pricing_type', 'unit_price', 'price_includes_vat', 'vat_applicable', 'agency_visible', 'max_per_request', 'low_stock_threshold'];

  it('creates none of its tables and none of its columns', () => {
    const all = S.join('\n');
    for (const t of STACK_TABLES) expect(all).not.toContain(`"${t}"`);
    for (const c of STACK_ITEM_COLUMNS) expect(all).not.toContain(`"${c}"`);
    expect(all).not.toMatch(/ALTER TABLE "stock_locations"|ALTER TABLE "material_requests"|ALTER TABLE "stock_distributions"/);
  });

  it('its own tables are prefixed inv_, a prefix nothing else in the schema uses', () => {
    const created = [...S.join('\n').matchAll(/CREATE TABLE IF NOT EXISTS "([a-z_]+)"/g)].map((m) => m[1]);
    expect(created).toEqual(['inv_suppliers', 'inv_assets']);
    const mapped = [...schema.matchAll(/@@map\("(inv_[a-z_]+)"\)/g)].map((m) => m[1]).sort();
    expect(mapped).toEqual(['inv_assets', 'inv_suppliers']);
  });
});
