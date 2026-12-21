import { Prisma, PrismaClient } from '@prisma/client';
import { MATERIALS_REQUISITION_DOWN, MATERIALS_REQUISITION_UP } from './materials-requisition.migration';

/**
 * The P1 migration against a REAL PostgreSQL, because nothing in this project's other tests runs
 * SQL: constraints, triggers and idempotence are only proved by a database.
 *
 * Skipped unless MATERIALS_PG_URL points at a THROWAWAY database that already holds the current
 * schema (e.g. `DATABASE_URL=... npx prisma db push` on an empty database). It runs the rollback
 * first, so it destroys whatever the new tables hold — never point it at a database you care about.
 *
 *   MATERIALS_PG_URL=postgresql://postgres@127.0.0.1:54329/agency_p1 npx jest materials-requisition.pg
 */
const url = process.env.MATERIALS_PG_URL;
const d = url ? describe : describe.skip;

const NEW_TABLES = [
  'material_request_items', 'material_request_approvals', 'material_role_assignments', 'material_request_payments',
  'material_request_issues', 'material_settings', 'booking_sync_runs', 'booking_sso_jti', 'booking_user_projects',
];
const TOUCHED = ['users', 'projects', 'posm_items', 'stock_locations', 'material_requests', 'stock_distributions'];

d('materials requisition migration on PostgreSQL', () => {
  const db = new PrismaClient({ datasources: { db: { url: url ?? 'postgresql://unused' } } });
  const run = (sql: string) => db.$executeRawUnsafe(sql);
  const rows = <T = Record<string, unknown>>(sql: string) => db.$queryRawUnsafe<T[]>(sql);
  const applyUp = async () => { for (const s of MATERIALS_REQUISITION_UP) await run(s.sql); };
  const applyDown = async () => { for (const s of MATERIALS_REQUISITION_DOWN) await run(s.sql); };
  const columnsOf = async (t: string) => (await rows<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema='public' AND table_name='${t}' ORDER BY 1`)).map((r) => r.c);
  const tableExists = async (t: string) => (await rows(`SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='${t}'`)).length > 0;
  const snapshot = async (t: string) => (await rows<{ j: Record<string, unknown> }>(`SELECT to_jsonb(x) AS j FROM "${t}" x ORDER BY x.id`)).map((r) => r.j);
  const refuses = async (sql: string, message?: RegExp) => {
    let err: unknown;
    try { await run(sql); } catch (e) { err = e; }
    expect(err).toBeDefined();
    // The database's SQLSTATE and wording arrive in the message: 23505 unique, 23503 foreign key, 23514 check, 23001 restrict.
    if (message) expect(`${String(err)} ${JSON.stringify((err as { meta?: unknown }).meta ?? {})}`).toMatch(message);
  };

  const baseline: Record<string, string[]> = {};
  const before: Record<string, Record<string, unknown>[]> = {};

  /** The fixture rows, removed from the existing tables (only meaningful once the new columns/tables are gone). */
  const removeFixtures = async () => {
    await run(`DELETE FROM material_requests WHERE id IN ('mr1','mr2','mr3','mr4')`);
    await run(`DELETE FROM users WHERE id IN ('us1','us2')`);
    await run(`DELETE FROM stock_locations WHERE id IN ('lo1','lo2')`);
    await run(`DELETE FROM posm_items WHERE id IN ('it1','it2')`);
    await run(`DELETE FROM projects WHERE id IN ('pr1','pr2')`);
    await run(`DELETE FROM agencies WHERE id IN ('ag1','ag2')`);
  };

  beforeAll(async () => {
    await applyDown(); // the state before P1, whatever state the database was left in
    await removeFixtures(); // leftovers of an earlier run
    for (const t of TOUCHED) baseline[t] = await columnsOf(t);

    // A few rows in the existing tables, as production has.
    await run(`INSERT INTO agencies (id, code, name, updated_at) VALUES ('ag1','AG-1','Agency One', now()), ('ag2','AG-2','Agency Two', now())`);
    await run(`INSERT INTO projects (id, name, updated_at) VALUES ('pr1','Project One', now()), ('pr2','Project Two', now())`);
    await run(`INSERT INTO users (id, email, password_hash, name, updated_at) VALUES ('us1','a@example.test','x','User One', now()), ('us2','b@example.test','x','User Two', now())`);
    await run(`INSERT INTO posm_items (id, code, name, updated_at) VALUES ('it1','C1','Leaflet', now()), ('it2','C2','Gift', now())`);
    await run(`INSERT INTO stock_locations (id, name, updated_at) VALUES ('lo1','Main', now()), ('lo2','Second', now())`);
    await run(`INSERT INTO material_requests (id, request_no, agency_id, items, updated_at) VALUES ('mr1','MR-20261210-01','ag1','[]'::jsonb, now()), ('mr2','MR-20261210-02','ag2','[]'::jsonb, now())`);
    for (const t of ['agencies', 'projects', 'users', 'posm_items', 'stock_locations', 'material_requests']) before[t] = await snapshot(t);
  });

  afterAll(async () => { await applyDown(); await removeFixtures(); await db.$disconnect(); });

  it('applies to a database that holds data, and again (idempotent)', async () => {
    await applyUp();
    await applyUp();
    for (const t of NEW_TABLES) expect(await tableExists(t)).toBe(true);
  });

  it('leaves every existing row exactly as it was (new columns aside) and adds no row to an existing table', async () => {
    for (const t of Object.keys(before)) {
      const now = await snapshot(t);
      expect(now).toHaveLength(before[t].length);
      const pickOld = now.map((row, i) => Object.fromEntries(Object.keys(before[t][i]).map((k) => [k, row[k]])));
      expect(pickOld).toEqual(before[t]);
    }
  });

  it('only adds columns to existing tables — none removed, retyped or renamed', async () => {
    for (const t of TOUCHED) {
      const after = await columnsOf(t);
      for (const c of baseline[t]) expect(after).toContain(c);
      expect(after.length).toBeGreaterThan(baseline[t].length);
    }
  });

  it('gives existing requests the legacy flow and the defaults the code will rely on', async () => {
    const r = await rows<Record<string, unknown>>(`SELECT flow_version, request_type, payment_status, submit_round, grand_total, project_id, idempotency_key FROM material_requests ORDER BY id`);
    for (const row of r) {
      expect(row).toMatchObject({ flow_version: 1, request_type: 'FREE', payment_status: 'NA', submit_round: 0, project_id: null, idempotency_key: null });
      expect(String(row.grand_total)).toBe('0');
    }
    const items = await rows<Record<string, unknown>>(`SELECT pricing_type, agency_visible, price_includes_vat, vat_applicable, unit_price FROM posm_items ORDER BY id`);
    for (const row of items) expect(row).toMatchObject({ pricing_type: 'FREE', agency_visible: false, price_includes_vat: false, vat_applicable: true, unit_price: null });
  });

  it('seeds the two settings and does not overwrite a changed one on a second run', async () => {
    expect(await rows(`SELECT key, value FROM material_settings ORDER BY key`)).toEqual([
      { key: 'require_payment_before_issue', value: 'true' }, { key: 'vat_rate_default', value: '7.00' },
    ]);
    await run(`UPDATE material_settings SET value = '10.00' WHERE key = 'vat_rate_default'`);
    await applyUp();
    expect((await rows<{ value: string }>(`SELECT value FROM material_settings WHERE key='vat_rate_default'`))[0].value).toBe('10.00');
    await run(`UPDATE material_settings SET value = '7.00' WHERE key = 'vat_rate_default'`);
  });

  it('the Prisma models match the tables column for column (no drift)', async () => {
    const models = Prisma.dmmf.datamodel.models.filter((m) => NEW_TABLES.includes(m.dbName ?? ''));
    expect(models.map((m) => m.dbName).sort()).toEqual([...NEW_TABLES].sort());
    for (const m of models) {
      const fields = m.fields.filter((f) => f.kind === 'scalar' || f.kind === 'enum').map((f) => f.dbName ?? f.name).sort();
      expect({ table: m.dbName, columns: await columnsOf(m.dbName!) }).toEqual({ table: m.dbName, columns: fields });
    }
  });

  describe('the rules the database itself enforces', () => {
    beforeAll(async () => {
      await run(`INSERT INTO material_request_items (id, request_id, item_id, code, name, unit, pricing_type, requested_qty, approved_qty, issued_qty) VALUES ('mi1','mr1','it1','C1','Leaflet','pcs','FREE',10,8,0)`);
    });

    it('cannot issue more than was approved, nor a negative or zero request', async () => {
      await refuses(`UPDATE material_request_items SET issued_qty = 9 WHERE id = 'mi1'`, /issued_le_approved/);
      await run(`UPDATE material_request_items SET issued_qty = 8 WHERE id = 'mi1'`); // exactly what was approved is fine
      await refuses(`INSERT INTO material_request_items (id, request_id, item_id, code, name, unit, pricing_type, requested_qty) VALUES ('mi2','mr1','it2','C2','Gift','pcs','FREE',0)`, /requested_qty/);
      await refuses(`UPDATE material_request_items SET issued_qty = -1 WHERE id = 'mi1'`, /issued_qty|issued_le_approved/);
    });

    it('one line per item per request', async () => {
      await refuses(`INSERT INTO material_request_items (id, request_id, item_id, code, name, unit, pricing_type, requested_qty) VALUES ('mi3','mr1','it1','C1','Leaflet','pcs','FREE',1)`, /23505/);
    });

    it('a request that was not approved must say why (reject / return need a note)', async () => {
      await refuses(`INSERT INTO material_request_approvals (id, request_id, round, level, action, by_user_id, by_name) VALUES ('ap1','mr1',1,1,'reject','us1','User One')`, /note_required/);
      await refuses(`INSERT INTO material_request_approvals (id, request_id, round, level, action, by_user_id, by_name, note) VALUES ('ap2','mr1',1,1,'return','us1','User One','   ')`, /note_required/);
      await refuses(`INSERT INTO material_request_approvals (id, request_id, round, level, action, by_user_id, by_name) VALUES ('ap3','mr1',1,3,'approve','us1','User One')`, /level/);
      await run(`INSERT INTO material_request_approvals (id, request_id, round, level, action, by_user_id, by_name) VALUES ('ap4','mr1',1,1,'approve','us1','User One')`);
    });

    it('approvals, payments and issues are append-only: no update, no delete', async () => {
      await run(`INSERT INTO material_request_payments (id, request_id, kind, amount, paid_at, recorded_by_id, recorded_by_name) VALUES ('pa1','mr1','payment',100.00, now(),'us2','User Two')`);
      await run(`INSERT INTO material_request_issues (id, request_id, location_id, lines, idempotency_key, issued_by_id, issued_by_name) VALUES ('is1','mr1','lo1','[{"itemId":"it1","qty":8}]'::jsonb,'k1','us2','User Two')`);
      for (const [t, id] of [['material_request_approvals', 'ap4'], ['material_request_payments', 'pa1'], ['material_request_issues', 'is1']]) {
        await refuses(`UPDATE "${t}" SET note = 'x' WHERE id = '${id}'`, /append-only/);
        await refuses(`DELETE FROM "${t}" WHERE id = '${id}'`, /append-only/);
      }
    });

    it('payments carry their sign: a payment is positive, a refund negative, never zero', async () => {
      await refuses(`INSERT INTO material_request_payments (id, request_id, kind, amount, paid_at, recorded_by_id, recorded_by_name) VALUES ('pa2','mr1','payment',-5, now(),'us2','x')`, /sign/);
      await refuses(`INSERT INTO material_request_payments (id, request_id, kind, amount, paid_at, recorded_by_id, recorded_by_name) VALUES ('pa3','mr1','refund',5, now(),'us2','x')`, /sign/);
      await refuses(`INSERT INTO material_request_payments (id, request_id, kind, amount, paid_at, recorded_by_id, recorded_by_name) VALUES ('pa4','mr1','payment',0, now(),'us2','x')`, /sign/);
      await run(`INSERT INTO material_request_payments (id, request_id, kind, amount, paid_at, recorded_by_id, recorded_by_name) VALUES ('pa5','mr1','refund',-20.5, now(),'us2','User Two')`);
    });

    it('a repeated key is refused: one issue, one payment, one request per key', async () => {
      await refuses(`INSERT INTO material_request_issues (id, request_id, location_id, lines, idempotency_key, issued_by_id, issued_by_name) VALUES ('is2','mr1','lo1','[]'::jsonb,'k1','us2','x')`, /23505/);
      await run(`INSERT INTO material_request_issues (id, request_id, location_id, lines, idempotency_key, issued_by_id, issued_by_name) VALUES ('is3','mr2','lo1','[]'::jsonb,'k1','us2','x')`); // same key, other request: fine
      await run(`INSERT INTO material_request_payments (id, request_id, kind, amount, paid_at, idempotency_key, recorded_by_id, recorded_by_name) VALUES ('pa6','mr1','payment',1, now(),'pk','us2','x')`);
      await refuses(`INSERT INTO material_request_payments (id, request_id, kind, amount, paid_at, idempotency_key, recorded_by_id, recorded_by_name) VALUES ('pa7','mr1','payment',1, now(),'pk','us2','x')`, /23505/);
      await run(`UPDATE material_requests SET idempotency_key = 'rk' WHERE id = 'mr1'`);
      // same agency + same key must collide; a different agency may reuse it
      await run(`INSERT INTO material_requests (id, request_no, agency_id, items, updated_at, idempotency_key) VALUES ('mr3','MR-20261210-03','ag2','[]'::jsonb, now(), 'rk')`);
      await refuses(`INSERT INTO material_requests (id, request_no, agency_id, items, updated_at, idempotency_key) VALUES ('mr4','MR-20261210-04','ag1','[]'::jsonb, now(), 'rk')`, /23505/);
    });

    it('one warehouse per project, and a Booking account or project code maps to one row only', async () => {
      await run(`UPDATE stock_locations SET project_id = 'pr1' WHERE id = 'lo1'`);
      await refuses(`UPDATE stock_locations SET project_id = 'pr1' WHERE id = 'lo2'`, /23505/);
      await run(`UPDATE stock_locations SET project_id = 'pr2' WHERE id = 'lo2'`);
      await run(`UPDATE users SET booking_user_id = 'bk_a' WHERE id = 'us1'`);
      await refuses(`UPDATE users SET booking_user_id = 'bk_a' WHERE id = 'us2'`, /23505/);
      await run(`UPDATE projects SET booking_code = 'LOVEIT' WHERE id = 'pr1'`);
      await refuses(`UPDATE projects SET booking_code = 'LOVEIT' WHERE id = 'pr2'`, /23505/);
      await run(`UPDATE users SET agency_id = 'ag1' WHERE id = 'us1'`);
      await refuses(`UPDATE users SET agency_id = 'no-such-agency' WHERE id = 'us2'`, /foreign key|violates/);
    });

    it('closed vocabularies: request type, payment status, role key, sync status', async () => {
      await refuses(`UPDATE material_requests SET request_type = 'GIFT' WHERE id = 'mr1'`, /request_type/);
      await refuses(`UPDATE material_requests SET payment_status = 'MAYBE' WHERE id = 'mr1'`, /payment_status/);
      await refuses(`UPDATE material_requests SET flow_version = 3 WHERE id = 'mr1'`, /flow_version/);
      await refuses(`INSERT INTO material_role_assignments (id, role_key, user_id, created_by) VALUES ('ra1','god','us1','us1')`, /role_key/);
      await run(`INSERT INTO material_role_assignments (id, role_key, user_id, agency_id, created_by) VALUES ('ra2','approver_l1','us1','ag1','us1')`);
      await refuses(`INSERT INTO booking_sync_runs (id, kind, status) VALUES ('sr1','projects','weird')`, /status/);
      await refuses(`UPDATE posm_items SET pricing_type = 'DONATED' WHERE id = 'it1'`, /pricing_type/);
    });

    it('history cannot be orphaned: a request with approvals, payments or issues cannot be deleted', async () => {
      await refuses(`DELETE FROM material_requests WHERE id = 'mr1'`, /foreign key|violates/);
    });
  });

  it('the rollback removes everything it added and leaves the original rows alone', async () => {
    // clear what the rules tests left in the existing tables' new columns, then roll back
    await applyDown();
    for (const t of NEW_TABLES) expect(await tableExists(t)).toBe(false);
    expect(await rows(`SELECT 1 FROM pg_proc WHERE proname = 'material_append_only'`)).toHaveLength(0);
    for (const t of TOUCHED) expect(await columnsOf(t)).toEqual(baseline[t]);
    for (const t of ['agencies', 'projects', 'posm_items', 'stock_locations']) expect(await snapshot(t)).toEqual(before[t]);
    expect((await snapshot('material_requests')).filter((r) => ['mr1', 'mr2'].includes(String(r.id)))).toEqual(before.material_requests);
  });

  it('and the migration applies again after a rollback', async () => {
    await applyUp();
    for (const t of NEW_TABLES) expect(await tableExists(t)).toBe(true);
    await applyDown();
  });
});
