import 'reflect-metadata';
import { PrismaService } from './prisma/prisma.service';

/**
 * #13.2 (owner, 2026-09-29) — the database changes as their own deploy step.
 *
 * Runs the same idempotent statements the app runs at startup (PrismaService.applyPendingMigrations:
 * CREATE TABLE / ADD COLUMN IF NOT EXISTS, and the one-time data fix-ups), once, then exits.
 * `deploy.ps1 -RunMigrationJob` runs it as a Cloud Run job from the new image before the canary is
 * warmed, and deploys that revision with MIGRATIONS_ON_BOOT=false so instances stop doing it.
 *
 * Exit code: 0 every step ran cleanly · 2 finished, but some steps warned (listed) · 1 could not run.
 * The deploy stops on anything but 0 and leaves the canary at 0% traffic.
 *
 *   node dist/migrate.js
 */
async function main() {
  const db = new PrismaService();
  const started = Date.now();
  try {
    const { warnings } = await db.runMigrations();
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    if (warnings.length) {
      console.error(`[migrate] finished in ${secs}s, but ${warnings.length} step(s) warned:`);
      for (const w of warnings) console.error(`  - ${w}`);
      process.exitCode = 2;
    } else {
      console.log(`[migrate] every step ran cleanly in ${secs}s`);
    }
  } catch (e) {
    console.error('[migrate] could not run:', e);
    process.exitCode = 1;
  } finally {
    await db.$disconnect().catch(() => undefined);
  }
}

void main();
