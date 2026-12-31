import { Logger } from '@nestjs/common';

/**
 * Departments in the Unified Inbox and the Agency Inbox (owner, 2026-12-15: "department categories for
 * LINE groups and other conversations, with a filter"). One nullable column and its index, so no existing
 * row changes and nothing is backfilled: a chat nobody has put in a department stays as it was.
 * Idempotent and additive only, like events.migrations.ts. Mirrors `InboxConversation.department` and its
 * `@@index([department])` in schema.prisma (both must change together).
 *
 * To undo:
 *   DROP INDEX IF EXISTS "inbox_conversations_department_idx";
 *   ALTER TABLE "inbox_conversations" DROP COLUMN IF EXISTS "department";
 *
 * 2026-12-27 (owner, "By account, set once", approved with the new table): the department of each of our
 * own accounts - a WhatsApp number, a Facebook Page, an Instagram account, a respond.io channel. A new
 * table only; no existing table or row is touched. Mirrors `InboxAccountDepartment` in schema.prisma.
 *
 * To undo:
 *   DROP TABLE IF EXISTS "inbox_account_departments";
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

export const INBOX_DEPARTMENT_STATEMENTS: string[] = [
  `ALTER TABLE "inbox_conversations" ADD COLUMN IF NOT EXISTS "department" TEXT`,
  `CREATE INDEX IF NOT EXISTS "inbox_conversations_department_idx" ON "inbox_conversations"("department")`,
];

export const INBOX_ACCOUNT_DEPARTMENT_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS "inbox_account_departments" (
    "channel" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "updated_by_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inbox_account_departments_pkey" PRIMARY KEY ("channel", "account_id")
  )`,
];

export async function applyInboxDepartmentMigrations(db: Exec, logger = new Logger('InboxDepartmentMigrations')) {
  for (const sql of [...INBOX_DEPARTMENT_STATEMENTS, ...INBOX_ACCOUNT_DEPARTMENT_STATEMENTS]) {
    await db.$executeRawUnsafe(sql); // the caller logs a failure; the column is needed before the index
  }
  logger.log('Inbox departments ready');
}
