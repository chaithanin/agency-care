/**
 * Staging only (owner, 2026-11-27): create the ONE sign-in a new, empty staging database starts
 * with - a super admin, from STAGING_ADMIN_EMAIL and STAGING_ADMIN_PASSWORD. Nothing else.
 *
 * Not seed.ts: that also creates sample sales logins with a password written in the code, and the
 * staging URL is reachable from the internet. Run by staging/create-staging.ps1 as a Cloud Run job.
 * Refuses to run against a database that already has users, so it can never touch production.
 */
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

async function main() {
  const email = (process.env.STAGING_ADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = process.env.STAGING_ADMIN_PASSWORD ?? '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('STAGING_ADMIN_EMAIL is not an email address');
  if (password.length < 10) throw new Error('STAGING_ADMIN_PASSWORD must be at least 10 characters');
  const prisma = new PrismaClient();
  try {
    const users = await prisma.user.count();
    if (users > 0) throw new Error(`This database already has ${users} users - staging-admin only starts an EMPTY staging database`);
    await prisma.user.create({
      data: { email, passwordHash: await argon2.hash(password), name: 'Staging Admin', role: 'super_admin', activeRole: 'super_admin' },
    });
    console.log(`Staging admin created: ${email}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error((e as Error).message); process.exit(1); });
