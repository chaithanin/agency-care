import type { Prisma } from '@prisma/client';
import type { SellerChange, SellerRow } from './agency-sellers.rules';

/**
 * Reading and writing an agency's main and co-seller (agency-sellers.rules.ts decides; this only
 * talks to the database). Takes the client or a transaction.
 */
type Db = Pick<Prisma.TransactionClient, 'agencyAssignment'>;

export type SellerDbRow = SellerRow & { agencyId: string; employeeId: string; role: string; isActive: boolean; assignedAt: Date };

/** Active rows of these agencies, with the employee's position (support managers are told apart by it). */
export async function readSellerRows(db: Db, agencyIds: string | string[]): Promise<SellerDbRow[]> {
  const ids = Array.isArray(agencyIds) ? agencyIds : [agencyIds];
  if (!ids.length) return [];
  const rows = await db.agencyAssignment.findMany({
    where: { agencyId: { in: ids }, isActive: true },
    select: { agencyId: true, employeeId: true, role: true, isActive: true, assignedAt: true, employee: { select: { position: true } } },
  });
  return rows.map((r) => ({ ...r, position: r.employee?.position ?? null }));
}

/**
 * Write one agency's change: end the people in `end`, then make each of `set` active with its role.
 * Somebody who was not active before gets today as their assigned date; somebody who stays keeps
 * theirs, so the history and "since" dates do not move when only a role changes.
 */
export async function applySellerChange(db: Db, agencyId: string, change: SellerChange, before: readonly SellerRow[]): Promise<void> {
  const wasActive = new Set(before.filter((r) => r.isActive !== false).map((r) => r.employeeId));
  if (change.end.length) {
    await db.agencyAssignment.updateMany({
      where: { agencyId, employeeId: { in: change.end }, isActive: true },
      data: { isActive: false },
    });
  }
  for (const s of change.set) {
    await db.agencyAssignment.upsert({
      where: { agencyId_employeeId: { agencyId, employeeId: s.employeeId } },
      create: { agencyId, employeeId: s.employeeId, isActive: true, role: s.role },
      update: wasActive.has(s.employeeId) ? { role: s.role } : { isActive: true, role: s.role, assignedAt: new Date() },
    });
  }
}

const CHUNK = 300;
const chunks = <T>(xs: T[]): T[][] => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));

/**
 * The same as `applySellerChange` for many agencies at once, in a handful of statements per 300
 * people rather than three per agency: a published monthly plan or Quick Auto-Assign changes hundreds
 * of agencies inside one transaction, which has a time limit.
 */
export async function applySellerChanges(
  db: Db,
  changes: { agencyId: string; change: SellerChange; before: readonly SellerRow[] }[],
): Promise<void> {
  const ending: { agencyId: string; employeeId: string }[] = [];
  const keep: Record<'main' | 'co', { agencyId: string; employeeId: string }[]> = { main: [], co: [] };
  const fresh: Record<'main' | 'co', { agencyId: string; employeeId: string }[]> = { main: [], co: [] };
  for (const { agencyId, change, before } of changes) {
    const wasActive = new Set(before.filter((r) => r.isActive !== false).map((r) => r.employeeId));
    for (const employeeId of change.end) ending.push({ agencyId, employeeId });
    for (const w of change.set) (wasActive.has(w.employeeId) ? keep : fresh)[w.role].push({ agencyId, employeeId: w.employeeId });
  }
  for (const part of chunks(ending)) {
    await db.agencyAssignment.updateMany({ where: { isActive: true, OR: part }, data: { isActive: false } });
  }
  for (const role of ['main', 'co'] as const) {
    for (const part of chunks(keep[role])) {
      await db.agencyAssignment.updateMany({ where: { isActive: true, OR: part }, data: { role } });
    }
    for (const part of chunks(fresh[role])) {
      // New pairs are created active; pairs that were there but ended are made active again.
      await db.agencyAssignment.createMany({ data: part.map((p) => ({ ...p, isActive: true, role })), skipDuplicates: true });
      await db.agencyAssignment.updateMany({ where: { isActive: false, OR: part }, data: { isActive: true, role, assignedAt: new Date() } });
    }
  }
}
