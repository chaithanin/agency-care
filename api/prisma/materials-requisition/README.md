# Marketing Materials Requisition — P1 database changes

Additive only. Source of truth: `src/prisma/materials-requisition.migration.ts`; these `.sql` files are
that module written out for review (a test fails if they drift).

| File | What |
|---|---|
| `001_up.sql` | Adds nullable/defaulted columns to 6 existing tables and creates 8 new tables. Idempotent. |
| `001_down.sql` | Removes all of it. **Destroys** the new tables' data and the new columns. Back up first; needs approval. |

## It does not run on its own

`PrismaService.ensureMaterialsRequisition()` does nothing unless `MATERIALS_REQUISITION_MIGRATE=1` is set on
the environment that is migrating. Deploying this code to production changes no schema.

## Staging runbook (production only after the owner authorizes it)

1. Back up the database (Cloud SQL on-demand backup) and note its ID.
2. Run the read-only checks (agency_user count, negative balances, ledger vs balances) and read them.
3. On the **staging** environment set `MATERIALS_REQUISITION_MIGRATE=1`, run the migration job
   (`deploy.ps1 -RunMigrationJob`) — exit code 0 means every step ran cleanly; 2 lists the steps that warned.
4. Check: `SELECT count(*) FROM material_settings;` → 2, and the 8 tables exist.
5. Roll back if needed: switch the variable off (nothing reads these tables yet) or run `001_down.sql`.

## Tests

* `materials-requisition.migration.spec.ts` — no database: additive-only lint, up/down symmetry, the switch.
* `materials-requisition.pg.spec.ts` — real PostgreSQL, **skipped unless** `MATERIALS_PG_URL` is set to a *throwaway*
  database that already holds the current schema (`prisma db push` on an empty database). Destroys the new tables' data.
