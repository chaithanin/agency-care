import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';

/**
 * Who may see which sales-owned rows (invitations / registrations).
 * - super_admin / admin / manager: everything (null = unrestricted)
 * - closer: their own + their team (Employee.teamId) — Agency Care's team model
 * - everyone else (sales, staff, hr, marketing, read_only…): only what they own
 */
export async function ownerScope(prisma: PrismaService, u: RequestUser): Promise<string[] | null> {
  if (['super_admin', 'admin', 'manager'].includes(u.role)) return null;
  if (u.role === 'closer' && u.employeeId) {
    const me = await prisma.employee.findUnique({ where: { id: u.employeeId }, select: { teamId: true } });
    if (me?.teamId) {
      const team = await prisma.employee.findMany({ where: { teamId: me.teamId }, select: { userId: true } });
      return [...new Set([u.id, ...(team.map((t) => t.userId).filter(Boolean) as string[])])];
    }
  }
  return [u.id];
}
