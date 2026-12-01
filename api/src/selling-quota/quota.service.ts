import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { canMoveUnit, summarise } from './quota.rules';
import { OutboxService } from '../notification-outbox/outbox.service';
import { recipients, refKey } from '../notification-outbox/emit.rules';
import { AuditService } from '../audit/audit.service';
import { recordAudit } from '../audit/audit-changes';

/**
 * History (owner, 2026-12-01): one audit row per quota action, keyed by the campaign (promotion) id;
 * the page is /selling-quota. The per-unit trail stays in promotion_quota_history.
 */
export const SELLING_QUOTA_ENTITY = 'selling_quota';

interface Actor { userId: string; role?: string }
const isManager = (a: Actor) => ['super_admin', 'admin', 'manager'].includes(a.role ?? '');

@Injectable()
export class QuotaService {
  constructor(private prisma: PrismaService, private outbox: OutboxService, @Optional() private readonly audit?: AuditService) {}

  /** module 8 — quota changes go to the promotion's author and the other managers. */
  private async quotaAudience(actorUserId: string, promotionIds: (string | null | undefined)[]) {
    const promos = await this.prisma.promotion.findMany({
      where: { id: { in: promotionIds.filter(Boolean) as string[] } }, select: { id: true, title: true, authorId: true },
    }).catch(() => []);
    return {
      to: recipients([...promos.map((p) => p.authorId), ...(await this.outbox.managerUserIds())], actorUserId),
      title: new Map(promos.map((p) => [p.id, p.title])),
    };
  }

  actorOf(user: { id: string; role?: string }): Actor {
    return { userId: user.id, role: user.role };
  }

  /** A campaign's quota + a dashboard computed live from Unit.status. */
  async forPromotion(promotionId: string) {
    const rows = await this.prisma.promotionQuotaUnit.findMany({ where: { promotionId, active: true } });
    const units = await this.prisma.unit.findMany({
      where: { id: { in: rows.map((r) => r.unitId) } },
      select: { id: true, project: true, room: true, roomType: true, status: true },
    });
    const uMap = new Map(units.map((u) => [u.id, u]));
    const list = rows.map((r) => {
      const u = uMap.get(r.unitId);
      return { quotaId: r.id, unitId: r.unitId, project: u?.project ?? '', room: u?.room ?? '(removed)', roomType: u?.roomType ?? '', status: u?.status ?? 'unknown' };
    }).sort((a, b) => a.room.localeCompare(b.room));
    return { summary: summarise(list.map((l) => l.status)), units: list };
  }

  /** Units available to add: not already in an active quota. */
  async assignableUnits(q?: string, project?: string) {
    const taken = await this.prisma.promotionQuotaUnit.findMany({ where: { active: true }, select: { unitId: true } });
    return this.prisma.unit.findMany({
      where: {
        id: { notIn: taken.map((t) => t.unitId).length ? taken.map((t) => t.unitId) : ['-'] },
        ...(project ? { project } : {}),
        ...(q ? { room: { contains: q, mode: 'insensitive' as const } } : {}),
      },
      select: { id: true, project: true, room: true, roomType: true, status: true },
      orderBy: [{ project: 'asc' }, { room: 'asc' }],
      take: 200,
    });
  }

  async addUnits(actor: Actor, promotionId: string, unitIds: string[]) {
    if (!isManager(actor)) throw new ForbiddenException('Only an admin or manager can manage a selling quota');
    const promo = await this.prisma.promotion.findUnique({ where: { id: promotionId }, select: { id: true } });
    if (!promo) throw new NotFoundException('Promotion not found');
    const units = await this.prisma.unit.findMany({ where: { id: { in: unitIds } }, select: { id: true, status: true } });
    const results: { unitId: string; ok: boolean; error?: string }[] = [];
    for (const u of units) {
      try {
        // the partial unique index refuses a second active row for the same unit
        await this.prisma.$transaction(async (tx) => {
          await tx.promotionQuotaUnit.create({ data: { promotionId, unitId: u.id, addedById: actor.userId } });
          await tx.promotionQuotaHistory.create({ data: { unitId: u.id, toPromotionId: promotionId, action: 'add', unitStatusAtMove: u.status, movedById: actor.userId } });
        });
        results.push({ unitId: u.id, ok: true });
      } catch {
        results.push({ unitId: u.id, ok: false, error: 'already in an active campaign' });
      }
    }
    // one notification per add action (not one per unit), only when something was added
    const added = results.filter((r) => r.ok).length;
    if (added) {
      recordAudit(this.audit, actor.userId, 'create', SELLING_QUOTA_ENTITY, promotionId, {
        after: { units: added }, note: `${added} unit(s) added to the quota`,
      });
      const aud = await this.quotaAudience(actor.userId, [promotionId]);
      await this.outbox.emit('quota_unit_added', aud.to, {
        refId: refKey(promotionId, 'add', Date.now()), link: '/selling-quota',
        title: `Units added to ${aud.title.get(promotionId) ?? 'a campaign'}`,
        body: `${added} unit(s) added to the selling quota.`,
      }).catch(() => 0);
    }
    return { results };
  }

  async removeUnit(actor: Actor, promotionId: string, unitId: string) {
    if (!isManager(actor)) throw new ForbiddenException('Only an admin or manager can manage a selling quota');
    const row = await this.prisma.promotionQuotaUnit.findFirst({ where: { promotionId, unitId, active: true } });
    if (!row) throw new NotFoundException('Unit is not in this campaign');
    const unit = await this.prisma.unit.findUnique({ where: { id: unitId }, select: { status: true } });
    await this.prisma.$transaction(async (tx) => {
      await tx.promotionQuotaUnit.update({ where: { id: row.id }, data: { active: false, removedAt: new Date() } });
      await tx.promotionQuotaHistory.create({ data: { unitId, fromPromotionId: promotionId, action: 'remove', unitStatusAtMove: unit?.status ?? 'unknown', movedById: actor.userId } });
    });
    const u = await this.prisma.unit.findUnique({ where: { id: unitId }, select: { project: true, room: true } }).catch(() => null);
    recordAudit(this.audit, actor.userId, 'delete', SELLING_QUOTA_ENTITY, promotionId, {
      before: { unitId, room: u ? `${u.project ?? ''} ${u.room ?? ''}`.trim() : null }, note: 'unit removed from the quota',
    });
    return { ok: true };
  }

  /**
   * Move a unit from one campaign to another. Only an Available unit may move —
   * a Reserved/Sold unit is locked to the campaign the customer agreed to. The
   * check runs on the server; the move and its history are one transaction.
   */
  async moveUnit(actor: Actor, unitId: string, toPromotionId: string) {
    if (!isManager(actor)) throw new ForbiddenException('Only an admin or manager can move a unit');
    const [unit, current, target] = await Promise.all([
      this.prisma.unit.findUnique({ where: { id: unitId }, select: { status: true } }),
      this.prisma.promotionQuotaUnit.findFirst({ where: { unitId, active: true } }),
      this.prisma.promotion.findUnique({ where: { id: toPromotionId }, select: { id: true } }),
    ]);
    if (!unit) throw new NotFoundException('Unit not found');
    if (!target) throw new NotFoundException('Target campaign not found');
    if (current?.promotionId === toPromotionId) throw new BadRequestException('The unit is already in this campaign');

    const move = canMoveUnit(unit.status);
    if (!move.ok) throw new BadRequestException(move.error);

    const history = await this.prisma.$transaction(async (tx) => {
      if (current) await tx.promotionQuotaUnit.update({ where: { id: current.id }, data: { active: false, removedAt: new Date() } });
      await tx.promotionQuotaUnit.create({ data: { promotionId: toPromotionId, unitId, addedById: actor.userId } });
      return tx.promotionQuotaHistory.create({ data: { unitId, fromPromotionId: current?.promotionId ?? null, toPromotionId, action: 'move', unitStatusAtMove: unit.status, movedById: actor.userId } });
    });

    // module 8 — both campaigns' authors and the managers
    const [aud, room] = await Promise.all([
      this.quotaAudience(actor.userId, [current?.promotionId, toPromotionId]),
      this.prisma.unit.findUnique({ where: { id: unitId }, select: { project: true, room: true } }).catch(() => null),
    ]);
    const from = current ? aud.title.get(current.promotionId) ?? 'another campaign' : 'no campaign';
    recordAudit(this.audit, actor.userId, 'update', SELLING_QUOTA_ENTITY, toPromotionId, {
      changes: ['promotionId'],
      before: { promotionId: current?.promotionId ?? null },
      after: { promotionId: toPromotionId, unitId, room: room ? `${room.project ?? ''} ${room.room ?? ''}`.trim() : null },
      note: `unit moved from ${from} to ${aud.title.get(toPromotionId) ?? 'a campaign'}`,
    });
    await this.outbox.emit('quota_unit_moved', aud.to, {
      refId: history.id, link: '/selling-quota',
      title: `Unit moved: ${room ? `${room.project} ${room.room}` : 'unit'}`,
      body: `From ${from} to ${aud.title.get(toPromotionId) ?? 'a campaign'}.`,
    }).catch(() => 0);
    return { ok: true };
  }

  async history(unitId: string) {
    const rows = await this.prisma.promotionQuotaHistory.findMany({ where: { unitId }, orderBy: { movedAt: 'desc' } });
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.movedById).filter(Boolean) as string[] } }, select: { id: true, name: true } });
    const uMap = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({ ...r, by: r.movedById ? uMap.get(r.movedById) ?? '' : '' }));
  }
}
