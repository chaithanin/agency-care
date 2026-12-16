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
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

export const INBOX_DEPARTMENT_STATEMENTS: string[] = [
  `ALTER TABLE "inbox_conversations" ADD COLUMN IF NOT EXISTS "department" TEXT`,
  `CREATE INDEX IF NOT EXISTS "inbox_conversations_department_idx" ON "inbox_conversations"("department")`,
];

export async function applyInboxDepartmentMigrations(db: Exec, logger = new Logger('InboxDepartmentMigrations')) {
  for (const sql of INBOX_DEPARTMENT_STATEMENTS) {
    await db.$executeRawUnsafe(sql); // the caller logs a failure; the column is needed before the index
  }
  logger.log('Inbox departments ready');
}
