/**
 * The agency's WeChat (owner, 2026-12-15, Activity Plan: show the agency's chat channel - LINE
 * group, WhatsApp, WeChat - with its logo and link). LINE and WhatsApp were already on the agency;
 * WeChat is one nullable column, edited on the agency form. Idempotent and ADDITIVE-ONLY, run from
 * PrismaService.applyPendingMigrations(). No row is changed: every agency reads as "no WeChat".
 *
 * Mirrors schema.prisma: Agency.wechat → "agencies"."wechat".
 *
 * To undo: ALTER TABLE "agencies" DROP COLUMN IF EXISTS "wechat";
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

export const AGENCY_WECHAT_MIGRATION_STATEMENTS: readonly string[] = [
  `ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "wechat" TEXT`,
];

/** Throws if the statement fails; the caller logs "ready" or the error, and goes on either way. */
export async function applyAgencyWechatMigrations(db: Exec) {
  for (const sql of AGENCY_WECHAT_MIGRATION_STATEMENTS) {
    await db.$executeRawUnsafe(sql);
  }
}
