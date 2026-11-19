import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { Roles } from '../auth/guards';
import { businessInstants, endOfDayExclusive, parseDayUTC } from '../common/day-range';
import { describeAudit } from './describe-audit.rules';

@UseGuards(JwtAuthGuard)
@Controller('audit-logs')
export class AuditLogsController {
  constructor(private prisma: PrismaService) {}

  /**
   * AC-12 - read-only, and the only route this controller has.
   *
   * "Users cannot alter audit history without explicit authorized controls" is satisfied by there
   * being nothing to call: no create, update or delete endpoint exists anywhere for audit_logs, and
   * rows are written only by AuditService from inside the server. A test pins that.
   */
  @Get()
  @Roles('manager', 'super_admin', 'admin')
  async list(
    @Query('limit') limit = '50',
    @Query('offset') offset = '0',
    @Query('search') search?: string,
    @Query('action') action?: string,
    @Query('entity') entity?: string,
    @Query('userId') userId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const take = Math.min(Number(limit) || 50, 200);
    const skip = Number(offset) || 0;

    const where: Record<string, unknown> = {};
    if (action) where.action = action;
    if (entity) where.entity = entity;
    // AC-12 - filter by the person, by id. `search` already matched a name, but two people called
    // Kate are one filter nobody can use.
    if (userId) where.userId = userId;
    /**
     * Half-open range, from the shared helper.
     *
     * This was `const t = new Date(to); t.setHours(23, 59, 59, 999); range.lte = t`. `setHours` is
     * LOCAL time, and the server runs UTC while the business runs in Bangkok - so "to 13 October"
     * reached 13 Oct 23:59:59.999Z, which is 14 Oct 06:59 Bangkok. The last day of a range was not
     * missing; it was seven hours too long, and quietly included the next morning's rows.
     */
    const gte = parseDayUTC(from);
    const lt = endOfDayExclusive(to);
    if (gte || lt) {
      // `createdAt` is a timestamp, so the days are Bangkok days (owner, 2026-11-19).
      where.createdAt = businessInstants({ ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) });
    }
    if (search) {
      where.OR = [
        { entity: { contains: search, mode: 'insensitive' } },
        { entityId: { contains: search, mode: 'insensitive' } },
        { user: { name: { contains: search, mode: 'insensitive' } } },
        { user: { email: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const [logs, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
        skip,
        include: { user: { select: { id: true, name: true, email: true } } },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return {
      total,
      logs: logs.map((l) => ({
        id: l.id,
        action: l.action,
        entity: l.entity,
        entityId: l.entityId,
        /**
         * AC-12 - the readable sentence, built on the server.
         *
         * `detail` is kept beside it: the page shows the sentence, and the raw metadata is still
         * there for anyone who needs to see exactly what was recorded. Removing it would lose
         * information that is already stored.
         */
        description: describeAudit(l.action, l.entity, l.metadata as Record<string, unknown> | null),
        detail: l.metadata,
        actorId: l.userId,
        actor: l.user ? { id: l.user.id, name: l.user.name, email: l.user.email } : null,
        ipAddress: l.ip,
        createdAt: l.createdAt,
      })),
    };
  }
}
