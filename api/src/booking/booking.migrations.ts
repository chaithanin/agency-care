import { Logger } from '@nestjs/common';

/**
 * Booking - idempotent, ADDITIVE-ONLY migrations. Never ALTERs or DROPs anything that exists.
 * Run from PrismaService.applyPendingMigrations(). Mirrors the Booking model in schema.prisma
 * (both must change together).
 *
 * 2026-12-15 (owner approved, #15): the viewing date on a booking - the day the customer viewed the
 * room. One nullable DATE column, like `booking_date`; nothing is backfilled, so every deal that
 * predates it reads "not recorded" until someone sets it.
 *
 * Undo (by hand, only if the feature is withdrawn): ALTER TABLE "bookings" DROP COLUMN IF EXISTS "viewing_date";
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

export const BOOKING_STATEMENTS: string[] = [
  `ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "viewing_date" DATE`,
];

export async function applyBookingMigrations(db: Exec, logger = new Logger('BookingMigrations')) {
  for (const sql of BOOKING_STATEMENTS) {
    await db.$executeRawUnsafe(sql); // fail loudly: the caller logs it, and "ready" must mean it ran
  }
  logger.log('Booking viewing date ready');
}
