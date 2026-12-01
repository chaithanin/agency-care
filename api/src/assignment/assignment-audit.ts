import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

/**
 * One `assign` / `unassign` audit row per agency for the BULK ways an agency gets or loses a
 * seller (spreadsheet mapping, Auto Assign, "set exactly these") - owner, 2026-12-01.
 *
 * The single `assign` route always wrote one; the bulk routes wrote none, so an agency whose seller
 * came from an upload had an empty assignment history (AssignmentService.history reads these rows)
 * and nothing in its History drawer. Same shape as `assign` writes: agency name, employee id and
 * name, plus `via` saying which bulk path it was.
 *
 * Never awaited by the caller's write and never thrown: names are loaded in two queries (not one per
 * pair), each failure is swallowed, and each row is fire-and-forget.
 */
export async function auditAssignments(
  prisma: PrismaService,
  audit: AuditService | undefined | null,
  userId: string | undefined | null,
  action: 'assign' | 'unassign',
  pairs: { agencyId: string; employeeId: string }[],
  via: string,
): Promise<number> {
  if (!audit || !userId || !pairs.length) return 0;
  const [agencies, employees] = await Promise.all([
    prisma.agency.findMany({ where: { id: { in: [...new Set(pairs.map((p) => p.agencyId))] } }, select: { id: true, name: true } }).catch(() => []),
    prisma.employee.findMany({ where: { id: { in: [...new Set(pairs.map((p) => p.employeeId))] } }, select: { id: true, name: true } }).catch(() => []),
  ]);
  const agencyName = new Map((agencies ?? []).map((a) => [a.id, a.name]));
  const employeeName = new Map((employees ?? []).map((e) => [e.id, e.name]));
  for (const p of pairs) {
    void audit.log(userId, action, 'agency', p.agencyId, {
      agencyName: agencyName.get(p.agencyId) ?? null, employeeId: p.employeeId,
      employeeName: employeeName.get(p.employeeId) ?? null, via,
    })?.catch(() => {});
  }
  return pairs.length;
}
