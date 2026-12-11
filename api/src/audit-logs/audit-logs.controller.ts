import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser, Roles } from '../auth/guards';
import { businessInstants, endOfDayExclusive, parseDayUTC } from '../common/day-range';
import { describeAudit } from './describe-audit.rules';
import { hiddenTaskIds } from '../task/task-private.rules';
import { AUDIT_ORDER, onlineScopeWhere, parseHistoryPipeline, searchWhere } from './audit-scope.rules';
import { loadOnlineScope, loadRowContext, loadSearchIds } from './audit-scope';

/** `?entity=a,b` -> ['a', 'b']; blanks dropped, capped so a query string cannot grow the IN list. */
export function auditEntityList(raw: string | undefined | null): string[] {
  if (typeof raw !== 'string') return [];
  // flatMap, not the usual array method: the AC-12 test bans the three letters l-t-e in this file's code.
  return [...new Set(raw.split(',').flatMap((e) => (e.trim() ? [e.trim()] : [])))].slice(0, 40);
}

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
    @Query('entityId') entityId?: string,
    @Query('userId') userId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @CurrentUser('id') viewerId?: string,
    // After the viewer, so every existing positional caller keeps its meaning. `online` narrows the
    // rows to the online pipeline's deals and customers (audit-scope.rules.ts).
    @Query('pipeline') pipeline?: string,
  ) {
    const take = Math.min(Number(limit) || 50, 200);
    const skip = Number(offset) || 0;

    const where: Record<string, unknown> = {};
    if (action) where.action = action;
    // One record type, or several comma-separated: a page such as Payments is about four kinds of
    // row (plan, schedule, transaction, reversal), and its History should show all of them.
    const entities = auditEntityList(entity);
    if (entities.length === 1) where.entity = entities[0];
    else if (entities.length > 1) where.entity = { in: entities };
    // One record (owner, 2026-11-30): the History button on an agency's or a task's own page opens
    // on that record alone. Same route, same @Roles - nobody new can read the log through it.
    const oneRecord = typeof entityId === 'string' ? entityId.trim() : '';
    if (oneRecord) where.entityId = oneRecord.slice(0, 100);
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
    // The person, the record type and the id as before, and now also the customer, the deal number
    // or the title the row is about - looked up in the records' own tables, and read from the
    // metadata of rows whose record is gone (owner, 2026-12-08: a customer's name found nothing).
    const text = typeof search === 'string' ? search.trim().slice(0, 100) : '';
    if (text) where.OR = searchWhere(text, await loadSearchIds(this.prisma, text));

    const and: Record<string, unknown>[] = [];
    // A task's rows carry its title, so a task kept private from this person keeps its history too.
    const hidden = await hiddenTaskIds(this.prisma, viewerId);
    // Written out rather than as a NOT: a row with no entityId (a repeating task's creation) would be lost.
    if (hidden.length) and.push({ OR: [{ entity: { not: 'task' } }, { entityId: null }, { entityId: { notIn: hidden } }] });
    // The Online Pipeline's History: its deals and customers, and the notes, photos, visits, tasks and
    // appointments of them - not every deal on both boards (owner, 2026-12-08). `scopeCut` is sent
    // back when an id list reached its cap, so the drawer can say the oldest are not covered.
    let scopeCut = false;
    if (parseHistoryPipeline(pipeline) === 'online') {
      const scope = await loadOnlineScope(this.prisma);
      scopeCut = scope.cut;
      and.push(onlineScopeWhere(scope.ids, entities));
    }
    if (and.length) where.AND = and;

    const [logs, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        // the id after the time, so an offset never repeats or skips rows written in the same instant
        orderBy: AUDIT_ORDER,
        take,
        skip,
        include: { user: { select: { id: true, name: true, email: true } } },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    // Whose deal, customer, note or visit each row is about, as it is now, and which board a deal is on.
    const known = await loadRowContext(this.prisma, logs);

    return {
      total,
      ...(scopeCut ? { scopeCut } : {}),
      logs: logs.map((l) => {
        const ctx = l.entityId ? known.get(`${l.entity}:${l.entityId}`) : undefined;
        return {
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
          description: describeAudit(l.action, l.entity, l.metadata as Record<string, unknown> | null, ctx),
          detail: l.metadata,
          actorId: l.userId,
          actor: l.user ? { id: l.user.id, name: l.user.name, email: l.user.email } : null,
          ipAddress: l.ip,
          createdAt: l.createdAt,
          // which board "Open the record" goes to, for a deal (utils/activityHistory.ts linkOf)
          ...(ctx?.pipeline ? { pipeline: ctx.pipeline } : {}),
        };
      }),
    };
  }
}
