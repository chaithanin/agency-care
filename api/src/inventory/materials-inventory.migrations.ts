import { Logger } from '@nestjs/common';

/**
 * Materials inventory (#34, owner's feedback 2026-12-15; schema approved the same day) -
 * idempotent, ADDITIVE-ONLY database changes. Called from PrismaService.applyPendingMigrations().
 *
 * Mirrors schema.prisma: the InvSupplier and InvAsset models, and the four new PosmItem fields. Both
 * must change together (api/test/inventory/materials-inventory-schema.spec.ts compares them).
 *
 * What it does: two new tables, four new columns on `posm_items` (each nullable or defaulted) and
 * their indexes. It never drops, renames, retypes or rewrites anything, and writes no row: existing
 * items read `item_kind = 'consumable'` from the column default and nothing else about them changes.
 *
 * Why `inv_`: the marketing materials requisition stack (#538-#547, not merged) adds `material_*`
 * and `booking_*` tables and its own `posm_items` columns (image_path, pricing_type, unit_price, ...).
 * None of the names below is one of those.
 *
 * Every foreign key that points at a record which can be deleted (projects are hard-deleted) is
 * ON DELETE SET NULL, so deleting a project never fails because a material named it.
 *
 * ── Undo (by hand, after a backup and with approval; the application never runs it) ──
 *   DROP TABLE IF EXISTS "inv_assets";
 *   ALTER TABLE "posm_items"
 *     DROP COLUMN IF EXISTS "unit_cost", DROP COLUMN IF EXISTS "supplier_id",
 *     DROP COLUMN IF EXISTS "project_id", DROP COLUMN IF EXISTS "item_kind";
 *   DROP TABLE IF EXISTS "inv_suppliers";
 * (Their indexes go with them.) Attachments filed under the kinds `posm_item`, `inventory_asset`
 * and `inventory_damage` stay in `attachments`; they are ordinary rows of that table.
 * The usual rollback is simply the previous code: it does not know these columns and runs unchanged.
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

const STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS "inv_suppliers" (
    "id" TEXT NOT NULL,
    "code" TEXT,
    "name" TEXT NOT NULL,
    "contact_name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "tax_id" TEXT,
    "note" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inv_suppliers_pkey" PRIMARY KEY ("id"))`,
  // NULL codes do not collide in a unique index, so a supplier without a code is fine
  `CREATE UNIQUE INDEX IF NOT EXISTS "inv_suppliers_code_key" ON "inv_suppliers"("code")`,

  `ALTER TABLE "posm_items"
    ADD COLUMN IF NOT EXISTS "item_kind" TEXT NOT NULL DEFAULT 'consumable' CHECK ("item_kind" IN ('consumable','asset')),
    ADD COLUMN IF NOT EXISTS "project_id" TEXT REFERENCES "projects"("id") ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS "supplier_id" TEXT REFERENCES "inv_suppliers"("id") ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS "unit_cost" DECIMAL(14,2) CHECK ("unit_cost" IS NULL OR "unit_cost" >= 0)`,
  `CREATE INDEX IF NOT EXISTS "posm_items_project_id_idx" ON "posm_items"("project_id")`,
  `CREATE INDEX IF NOT EXISTS "posm_items_supplier_id_idx" ON "posm_items"("supplier_id")`,

  `CREATE TABLE IF NOT EXISTS "inv_assets" (
    "id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL REFERENCES "posm_items"("id") ON DELETE RESTRICT,
    "tag" TEXT NOT NULL,
    "serial_no" TEXT,
    "project_id" TEXT REFERENCES "projects"("id") ON DELETE SET NULL,
    "location_id" TEXT REFERENCES "stock_locations"("id") ON DELETE SET NULL,
    "room" TEXT,
    "status" TEXT NOT NULL DEFAULT 'in_store' CHECK ("status" IN ('in_store','in_use','under_repair','lost','disposed')),
    "condition" TEXT NOT NULL DEFAULT 'good' CHECK ("condition" IN ('new','good','fair','damaged','broken')),
    "supplier_id" TEXT REFERENCES "inv_suppliers"("id") ON DELETE SET NULL,
    "purchase_cost" DECIMAL(14,2) CHECK ("purchase_cost" IS NULL OR "purchase_cost" >= 0),
    "purchased_at" DATE,
    "warranty_until" DATE,
    "damage_note" TEXT,
    "damaged_at" TIMESTAMP(3),
    "disposed_at" TIMESTAMP(3),
    "note" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inv_assets_pkey" PRIMARY KEY ("id"))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "inv_assets_tag_key" ON "inv_assets"("tag")`,
  `CREATE INDEX IF NOT EXISTS "inv_assets_item_id_idx" ON "inv_assets"("item_id")`,
  `CREATE INDEX IF NOT EXISTS "inv_assets_location_id_idx" ON "inv_assets"("location_id")`,
  `CREATE INDEX IF NOT EXISTS "inv_assets_project_id_idx" ON "inv_assets"("project_id")`,
  `CREATE INDEX IF NOT EXISTS "inv_assets_status_idx" ON "inv_assets"("status")`,
];

export const MATERIALS_INVENTORY_STATEMENTS: readonly string[] = STATEMENTS;

/**
 * Runs every statement in order and stops at the first failure: the later ones depend on the
 * earlier (posm_items.supplier_id needs inv_suppliers), and a half-applied schema must not look
 * healthy. The caller catches and logs, so a failure never stops the instance from starting.
 */
export async function applyMaterialsInventoryMigrations(db: Exec, logger = new Logger('MaterialsInventory')) {
  for (const sql of STATEMENTS) {
    await db.$executeRawUnsafe(sql);
  }
  logger.log(`materials-inventory ready (${STATEMENTS.length} statements)`);
}
