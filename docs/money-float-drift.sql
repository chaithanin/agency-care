-- ============================================================================
-- Money columns stored as Float: how much would change if they became Decimal?
--
-- WHY THIS EXISTS
--   28 money columns across 15 tables are `Float` (PostgreSQL `double precision`).
--   A double cannot hold 0.1 exactly, so sums drift: the classic 0.1 + 0.2 = 0.30000000000000004.
--   Moving them to numeric(12,2) is the fix, but it REWRITES REAL MONEY, so nobody should run that
--   migration until they know exactly how many rows it would change and whether any value would no
--   longer fit.
--
--   This query answers that. It only READS — there is no UPDATE or ALTER anywhere in it.
--
-- HOW TO RUN IT
--   1) Connect, naming the database explicitly. Connecting without --database lands you in
--      `postgres`, where none of these tables exist, and every row comes back "table missing" —
--      which looks like an empty result rather than a wrong connection:
--
--        gcloud sql connect agency-care-db --user=postgres --database=<the app database>
--
--      If you are not sure of the name, connect without it and type \l to list the databases,
--      then \c <name> to switch.
--
--   2) Paste this whole file at the psql prompt.
--
-- READING THE RESULT
--   rows_total        rows with a value (NULLs are not money and are ignored)
--   rows_would_change how many would come back different after a round trip through numeric(12,2)
--   rows_would_not_fit how many exceed numeric(12,2) — these BLOCK the migration until widened
--   worst_example     the stored value furthest from its own 2-decimal rounding
--
--   rows_would_change = 0 everywhere means the stored values are already clean and the migration is
--   a type change only. Anything above 0 is money that is already slightly wrong on disk, and the
--   migration would round it — which is a decision for the owner, not a detail of the migration.
-- ============================================================================

DO $$
DECLARE
  r          record;
  n_total    bigint;
  n_change   bigint;
  n_overflow bigint;
  worst      double precision;
BEGIN
  /**
   * NOT `ON COMMIT DROP`. In psql's default autocommit, this DO block is its own transaction, so a
   * temp table created ON COMMIT DROP is gone the moment the block ends — and the SELECTs below
   * would fail with "relation money_drift does not exist". The table lives for the session instead;
   * it disappears when psql exits. (I shipped the ON COMMIT DROP version first and it would have
   * failed on the very first run.)
   */
  CREATE TEMP TABLE IF NOT EXISTS money_drift (
    table_name         text,
    column_name        text,
    rows_total         bigint,
    rows_would_change  bigint,
    rows_would_not_fit bigint,
    worst_example      double precision,
    note               text
  );
  DELETE FROM money_drift;

  FOR r IN
    SELECT * FROM (VALUES
      ('advertising_requests',      'fee_amount'),
      ('bookings',                  'booking_fee'),
      ('bookings',                  'cash_bonus'),
      ('bookings',                  'cashback'),
      ('bookings',                  'deposit'),
      ('bookings',                  'promotion_value'),
      ('bookings',                  'selling_price'),
      ('customer_leads',            'deal_value'),
      ('deal_commission_events',    'new_amount'),
      ('deal_commission_events',    'old_amount'),
      ('deal_commissions',          'amount'),
      ('deal_commissions',          'basis_amount'),
      ('deal_commissions',          'fixed_amount'),
      ('deal_payment_schedules',    'amount'),
      ('deal_payment_transactions', 'amount'),
      ('kpi_targets',               'sales_actual'),
      ('kpi_targets',               'sales_target'),
      ('payment_plan_master_items', 'amount'),
      ('products',                  'price'),
      ('promotions',                'cash_bonus_amount'),
      ('sales_activities',          'amount'),
      ('unit_price_history',        'price_fq'),
      ('unit_price_history',        'price_tc'),
      ('unit_price_history',        'price_tq'),
      ('units',                     'price_fq'),
      ('units',                     'price_tc'),
      ('units',                     'price_tq'),
      ('venio_deals',               'value')
    ) AS t(tbl, col)
  LOOP
    -- Skip quietly rather than abort the whole run: a table that does not exist in this database is
    -- information, not a failure, and one missing relation must not hide the other 27 answers.
    IF to_regclass(format('public.%I', r.tbl)) IS NULL THEN
      INSERT INTO money_drift VALUES (r.tbl, r.col, NULL, NULL, NULL, NULL, 'table not found');
      CONTINUE;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = r.tbl AND column_name = r.col
    ) THEN
      INSERT INTO money_drift VALUES (r.tbl, r.col, NULL, NULL, NULL, NULL, 'column not found');
      CONTINUE;
    END IF;

    EXECUTE format(
      'SELECT count(*),
              count(*) FILTER (WHERE %1$I::numeric <> round(%1$I::numeric, 2)),
              count(*) FILTER (WHERE abs(%1$I) >= 1e10),
              max(abs(%1$I::numeric - round(%1$I::numeric, 2)))::double precision
         FROM public.%2$I WHERE %1$I IS NOT NULL', r.col, r.tbl)
      INTO n_total, n_change, n_overflow, worst;

    INSERT INTO money_drift VALUES (r.tbl, r.col, n_total, n_change, n_overflow, worst, NULL);
  END LOOP;
END $$;

-- Everything, worst first.
SELECT * FROM money_drift
ORDER BY COALESCE(rows_would_not_fit, 0) DESC, COALESCE(rows_would_change, 0) DESC, table_name, column_name;

-- The one-line answer.
SELECT
  COALESCE(sum(rows_total), 0)         AS money_rows,
  COALESCE(sum(rows_would_change), 0)  AS rows_the_migration_would_change,
  COALESCE(sum(rows_would_not_fit), 0) AS rows_that_would_not_fit,
  count(*) FILTER (WHERE note IS NOT NULL) AS columns_not_found
FROM money_drift;
