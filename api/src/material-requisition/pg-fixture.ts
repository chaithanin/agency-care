import { MATERIALS_REQUISITION_DOWN, MATERIALS_REQUISITION_UP } from '../prisma/materials-requisition.migration';

/**
 * Rows for the PostgreSQL specs of the requisition flow. Everything is named `fx-…` so it can be found
 * and removed without touching anything else. Only used by `*.pg.spec.ts`, which are skipped unless
 * MATERIALS_PG_URL points at a THROWAWAY database that holds the current schema.
 */
export const PG_URL = process.env.MATERIALS_PG_URL;
if (PG_URL) process.env.DATABASE_URL = PG_URL;

type Db = { $executeRawUnsafe(sql: string, ...v: unknown[]): Promise<number>; $queryRawUnsafe<T = unknown>(sql: string, ...v: unknown[]): Promise<T> };

export const FX = {
  ag1: 'fx-ag1', ag2: 'fx-ag2', code1: 'FX-1', code2: 'FX-2',
  pr1: 'fx-pr1', pr2: 'fx-pr2', pr3: 'fx-pr3', loc1: 'fx-loc1', loc2: 'fx-loc2',
  a1u1: 'fx-a1u1', a1u2: 'fx-a1u2', a2u1: 'fx-a2u1', bk1: 'fx_bk1', bk2: 'fx_bk2', bk3: 'fx_bk3',
  free: 'fx-it-free', paid: 'fx-it-paid', hidden: 'fx-it-hidden', noprice: 'fx-it-noprice', max: 'fx-it-max', out: 'fx-it-out', low: 'fx-it-low', nov: 'fx-it-nov',
  staffL1: 'fx-s-l1', staffL1b: 'fx-s-l1b', staffL2: 'fx-s-l2', staffL2b: 'fx-s-l2b', staffWh: 'fx-s-wh', staffFin: 'fx-s-fin', staffPlain: 'fx-s-plain',
};

export async function removeFixtures(db: Db) {
  await db.$executeRawUnsafe(`DELETE FROM stock_distributions WHERE id LIKE 'fx-%' OR agency_id LIKE 'fx-%'`).catch(() => 0);
  await db.$executeRawUnsafe(`DELETE FROM stock_transactions WHERE item_id LIKE 'fx-%'`);
  await db.$executeRawUnsafe(`DELETE FROM stock_balances WHERE item_id LIKE 'fx-%'`);
  await db.$executeRawUnsafe(`DELETE FROM material_requests WHERE id LIKE 'fx-%' OR agency_id LIKE 'fx-%' OR request_no LIKE 'FX-%' OR created_by_id LIKE 'fx-%'`);
  await db.$executeRawUnsafe(`DELETE FROM audit_logs WHERE user_id LIKE 'fx-%'`).catch(() => 0);
  await db.$executeRawUnsafe(`DELETE FROM in_app_notifications WHERE user_id LIKE 'fx-%'`).catch(() => 0);
  await db.$executeRawUnsafe(`DELETE FROM agency_assignments WHERE id LIKE 'fx-%'`);
  await db.$executeRawUnsafe(`DELETE FROM employees WHERE id LIKE 'fx-%'`);
  await db.$executeRawUnsafe(`DELETE FROM posm_items WHERE id LIKE 'fx-%'`);
  await db.$executeRawUnsafe(`DELETE FROM stock_locations WHERE id LIKE 'fx-%'`);
  await db.$executeRawUnsafe(`DELETE FROM users WHERE id LIKE 'fx-%'`);
  await db.$executeRawUnsafe(`DELETE FROM projects WHERE id LIKE 'fx-%'`);
  await db.$executeRawUnsafe(`DELETE FROM agencies WHERE id LIKE 'fx-%'`);
}

/** Back to "before the migration", then the migration, then the fixtures. */
export async function resetAndSeed(db: Db) {
  for (const s of MATERIALS_REQUISITION_DOWN) await db.$executeRawUnsafe(s.sql);
  await removeFixtures(db);
  for (const s of MATERIALS_REQUISITION_UP) await db.$executeRawUnsafe(s.sql);

  await db.$executeRawUnsafe(`INSERT INTO agencies (id, code, name, updated_at) VALUES ('${FX.ag1}','${FX.code1}','Agency One', now()), ('${FX.ag2}','${FX.code2}','Agency Two', now())`);
  await db.$executeRawUnsafe(`INSERT INTO projects (id, name, booking_code, updated_at) VALUES
    ('${FX.pr1}','FX Project One','FXONE', now()), ('${FX.pr2}','FX Project Two','FXTWO', now()), ('${FX.pr3}','FX Project Three',NULL, now())`);
  await db.$executeRawUnsafe(`INSERT INTO stock_locations (id, name, project_id, updated_at) VALUES ('${FX.loc1}','FX Warehouse One','${FX.pr1}', now()), ('${FX.loc2}','FX Spare', NULL, now())`);

  const agency = (id: string, bk: string, ag: string) => `('${id}','${bk}@agency.invalid','x','Name ${bk}','agency_user'::"UserRole",'agency_user'::"UserRole", now(),'${ag}','${bk}')`;
  await db.$executeRawUnsafe(`INSERT INTO users (id, email, password_hash, name, role, active_role, updated_at, agency_id, booking_user_id) VALUES
    ${agency(FX.a1u1, FX.bk1, FX.ag1)}, ${agency(FX.a1u2, FX.bk2, FX.ag1)}, ${agency(FX.a2u1, FX.bk3, FX.ag2)}`);
  const staff = (id: string, role = 'staff') => `('${id}','${id}@example.test','x','Staff ${id}','${role}'::"UserRole",'${role}'::"UserRole", now())`;
  await db.$executeRawUnsafe(`INSERT INTO users (id, email, password_hash, name, role, active_role, updated_at) VALUES
    ${[FX.staffL1, FX.staffL1b, FX.staffL2, FX.staffL2b, FX.staffWh, FX.staffFin, FX.staffPlain].map((i) => staff(i)).join(', ')}`);

  // Booking says: bk1 may work in FXONE (linked) and FXTWO (linked, but no warehouse) and FXTHREE (not linked here); bk2 and bk3 in FXONE
  await db.$executeRawUnsafe(`INSERT INTO booking_user_projects (booking_user_id, project_key, project_code, project_id, project_name) VALUES
    ('${FX.bk1}','fxone','FXONE','${FX.pr1}','FX Project One'), ('${FX.bk1}','fxtwo','FXTWO','${FX.pr2}','FX Project Two'), ('${FX.bk1}','fxthree','FXTHREE',NULL,'FX Project Three'),
    ('${FX.bk2}','fxone','FXONE','${FX.pr1}','FX Project One'), ('${FX.bk3}','fxone','FXONE','${FX.pr1}','FX Project One')`);

  const item = (id: string, name: string, extra: string) => db.$executeRawUnsafe(`INSERT INTO posm_items (id, code, name, updated_at) VALUES ('${id}','${id}','${name}', now())`)
    .then(() => db.$executeRawUnsafe(`UPDATE posm_items SET ${extra} WHERE id = '${id}'`));
  await item(FX.free, 'Free leaflet', `agency_visible = true, category = 'printed'`);
  await item(FX.paid, 'Paid banner', `agency_visible = true, pricing_type = 'PAID', unit_price = 1070.00, price_includes_vat = true`);
  await item(FX.hidden, 'Hidden item', `agency_visible = false`);
  await item(FX.noprice, 'Unpriced paid', `agency_visible = true, pricing_type = 'PAID'`);
  await item(FX.max, 'Limited gift', `agency_visible = true, max_per_request = 10`);
  await item(FX.out, 'Empty item', `agency_visible = true`);
  await item(FX.low, 'Low item', `agency_visible = true, low_stock_threshold = 20`);
  await item(FX.nov, 'Paid, no VAT', `agency_visible = true, pricing_type = 'PAID', unit_price = 500.00, vat_applicable = false`);
  const bal = (it: string, qty: number) => db.$executeRawUnsafe(`INSERT INTO stock_balances (id, item_id, location_id, qty, updated_at) VALUES ('fx-b-${it}','${it}','${FX.loc1}',${qty}, now())`);
  for (const [it, q] of [[FX.free, 100], [FX.paid, 40], [FX.hidden, 100], [FX.noprice, 5], [FX.max, 100], [FX.out, 0], [FX.low, 15], [FX.nov, 30]] as [string, number][]) await bal(it, q);
}

export async function teardown(db: Db) {
  for (const s of MATERIALS_REQUISITION_DOWN) await db.$executeRawUnsafe(s.sql);
  await removeFixtures(db);
}
