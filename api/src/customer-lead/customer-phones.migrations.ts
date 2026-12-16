/**
 * A customer's further phone numbers (owner, 15 Dec 2026, #11; schema approved the same day).
 *
 * Idempotent and ADDITIVE ONLY: one new table and its two indexes, each `IF NOT EXISTS`, so a database
 * that already has them and every later start are no-ops. Nothing existing is altered, dropped or
 * backfilled: `customer_leads.phone` and `.mobile` stay as they are, and no customer gets a row here
 * until a person adds one or Zoho / WhatsApp brings a number the customer does not have.
 *
 * Mirrors `model CustomerPhone` in prisma/schema.prisma (both must change together); the names are the
 * ones Prisma itself would give. Deleting a customer deletes its rows (the Zoho import's Undo deletes
 * customers it created).
 *
 * To undo:
 *   DROP INDEX IF EXISTS "customer_phones_normalized_idx";
 *   DROP INDEX IF EXISTS "customer_phones_customer_lead_id_normalized_key";
 *   DROP TABLE IF EXISTS "customer_phones";
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

export const CUSTOMER_PHONES_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS "customer_phones" (
    "id" TEXT PRIMARY KEY,
    "customer_lead_id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'mobile',
    "label" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "customer_phones_customer_lead_id_fkey" FOREIGN KEY ("customer_lead_id")
      REFERENCES "customer_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE)`,
  // one row per number per customer: what makes the imports idempotent
  `CREATE UNIQUE INDEX IF NOT EXISTS "customer_phones_customer_lead_id_normalized_key" ON "customer_phones"("customer_lead_id", "normalized")`,
  // "who has this number": the duplicate checks
  `CREATE INDEX IF NOT EXISTS "customer_phones_normalized_idx" ON "customer_phones"("normalized")`,
];

/** Runs the statements in order. Throws on the first that fails: the caller logs it. */
export async function applyCustomerPhonesMigrations(db: Exec): Promise<void> {
  for (const sql of CUSTOMER_PHONES_STATEMENTS) await db.$executeRawUnsafe(sql);
}
