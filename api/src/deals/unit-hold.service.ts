import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import {
  AVAILABLE_STATUS, FeedUnitWrite, HOLD_STATUS, feedLowersHeldUnit, feedUnitWrite, holdPlan, holderIsLive,
} from './unit-link.rules';
import { UnitState } from './sold-deal.rules';

export interface UnitHoldResult {
  /** Units this call reserved for the deal. */
  held: string[];
  /** Units this call gave back. */
  released: string[];
  /** Units the deal should hold and does not: taken, sold or booked by something else. */
  missed: string[];
}

const NOTHING: UnitHoldResult = { held: [], released: [], missed: [] };

/**
 * Take or release the exclusive hold on the units a deal picked.
 *
 * Picking a unit is not exclusive: at an early stage a deal is merely working on it, and two
 * salespeople exploring the same room is normal. The hold - `Unit.bookingId` plus a status that
 * takes the room off the available list - is taken when the deal reaches Holding / Reservation,
 * which is the point at which a customer is told the unit is theirs.
 *
 * ── Why this is its own service ─────────────────────────────────────────────
 *
 * It started life as a method on DealsService, called from the three places DealsService changes
 * a deal's stage or its unit list. A review the day it shipped found that a deal's stage is
 * written from TEN places, in five services: the board, the deal dialog's Follow-up status, an
 * office visit, the lead form, the Bookings page (edit, advance, revert), Restore, Convert to
 * Sold, and three imports. Seven of them left the hold where it was - a deal shown at Holding
 * with its rooms still on the available list, or one that had fallen back with its rooms still
 * reserved.
 *
 * Those services cannot all depend on DealsService without import cycles, and should not have
 * to. This needs nothing but the database, so it is global, and "the stage changed" has one
 * thing to call wherever it happens.
 */
@Injectable()
export class UnitHoldService {
  private readonly logger = new Logger(UnitHoldService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly realtime?: RealtimeGateway,
  ) {}

  /**
   * Idempotent. `holdPlan` returns empty lists when nothing needs to move, so calling it twice
   * costs three reads and no writes.
   */
  async sync(dealId: string): Promise<UnitHoldResult> {
    const deal = await this.prisma.booking.findUnique({
      where: { id: dealId },
      select: { id: true, status: true, unitIds: true, deletedAt: true },
    });
    if (!deal) return NOTHING;
    const stage = await this.prisma.dealStage.findUnique({ where: { key: deal.status }, select: { isWon: true } });
    // Every unit pointing at this deal today. The plan is a difference, and a unit that was
    // dropped from the picked list is only findable from here.
    const pointing = await this.prisma.unit.findMany({
      where: { bookingId: dealId }, select: { id: true, status: true, bookingId: true },
    });
    const plan = holdPlan(
      { id: deal.id, status: deal.status, isWon: stage?.isWon ?? false, deletedAt: deal.deletedAt },
      deal.unitIds ?? [],
      pointing,
    );

    if (plan.release.length) {
      // Scoped to this deal's own holds, twice over. Without `bookingId` in the filter a release
      // could free a room another deal is holding; without `status` it could free one that was
      // sold, or booked from the Bookings page, between the read above and this write.
      await this.prisma.unit.updateMany({
        where: { id: { in: plan.release }, bookingId: dealId, status: HOLD_STATUS },
        data: { status: AVAILABLE_STATUS, bookingId: null },
      });
    }

    let held: string[] = [];
    let missed: string[] = [];
    if (plan.hold.length) {
      // Only a unit that is FREE may be taken: nobody's, and available. The first version asked
      // only for "nobody's", and the unit feed marks rooms sold or booked without a booking id -
      // 208 of them on production the day this was found. A deal that picked such a room while it
      // was still available would have overwritten `sold` with `reserved` on reaching Holding,
      // and put the room back on the market when it was later lost.
      await this.prisma.unit.updateMany({
        where: { id: { in: plan.hold }, bookingId: null, status: AVAILABLE_STATUS },
        data: { status: HOLD_STATUS, bookingId: dealId },
      });
      // Read back rather than trust the count: which ones, not how many. A second call for the
      // same deal racing this one would make the count short with nothing actually missed.
      const now = await this.prisma.unit.findMany({
        where: { id: { in: plan.hold } }, select: { id: true, bookingId: true },
      });
      held = plan.hold.filter((id) => now.some((u) => u.id === id && u.bookingId === dealId));
      missed = plan.hold.filter((id) => !held.includes(id));
      if (missed.length) {
        this.logger.warn(`unit hold(${dealId}): ${missed.length} of ${plan.hold.length} picked units could not be held - taken, sold or booked elsewhere`);
      }
    }

    if (held.length || plan.release.length) this.realtime?.emitChange('units', { dealId });
    return { held, released: plan.release, missed };
  }

  /**
   * What a unit feed - the Mango feed, a pasted price-list sheet - may write to one unit's
   * status. The rule is `feedUnitWrite`; this adds the one lookup it can need, and makes it only
   * for a row that would take a held unit down: is the deal behind the link still holding
   * anything?
   */
  async feedWrite(unit: UnitState | null | undefined, incoming: string | null): Promise<FeedUnitWrite> {
    if (!unit || !feedLowersHeldUnit(unit, incoming)) return feedUnitWrite(unit, incoming, true);
    const holder = await this.prisma.booking.findUnique({
      where: { id: unit.bookingId as string }, select: { status: true, deletedAt: true },
    });
    const stage = holder
      ? await this.prisma.dealStage.findUnique({ where: { key: holder.status }, select: { isLost: true } })
      : null;
    return feedUnitWrite(unit, incoming, holderIsLive(holder ? { ...holder, isLost: stage?.isLost ?? false } : null));
  }

  /**
   * Write one feed row to one unit, deciding the status from the unit AS IT IS when written.
   *
   * The feeds read a unit, decided what its status may become (`feedWrite`), and then updated it
   * by id. A hold or a booking that took the unit in between was written over: the feed's
   * "available" landed on a reserved or booked unit with its link to the deal left in place -
   * shown free, refused to every other deal, never released. The state #349 set out to prevent.
   *
   * Now the status part is written only if the unit still has the status and holder it was
   * decided from. If it changed, the unit is read again and the decision made again; if it keeps
   * changing, the rest of the row is written and the status is left as it is, counted as kept.
   * `rest` is everything else the row sets (prices, size, note...), always written.
   */
  async applyFeedRow(
    unit: UnitState & { id: string },
    incoming: string | null,
    rest: Record<string, unknown>,
  ): Promise<{ kept: boolean }> {
    let seen: UnitState & { id: string } = unit;
    for (let attempt = 0; attempt < 2; attempt++) {
      const write = await this.feedWrite(seen, incoming);
      const took = await this.prisma.unit.updateMany({
        where: { id: seen.id, status: seen.status ?? undefined, bookingId: seen.bookingId ?? null },
        data: { ...rest, ...write.data } as never,
      });
      if (took.count === 1) return { kept: write.kept };
      const now = await this.prisma.unit.findUnique({ where: { id: seen.id }, select: { id: true, status: true, bookingId: true } });
      if (!now) return { kept: false };
      seen = now;
    }
    await this.prisma.unit.update({ where: { id: seen.id }, data: rest as never });
    return { kept: true };
  }

  /**
   * For callers whose own write has already stood: a failure here is logged, not thrown. The
   * alternative is a save that reports failure after it has written the deal.
   */
  async syncQuietly(dealId: string, why: string): Promise<UnitHoldResult | null> {
    try {
      return await this.sync(dealId);
    } catch (e) {
      this.logger.warn(`unit hold(${dealId}) after ${why} failed: ${(e as Error).message}`);
      return null;
    }
  }

  /**
   * After a write that may have moved MANY deals - an import, or a lead whose status moves all
   * its deals. Nearly every deal has picked no unit and holds none, and three reads apiece for a
   * thousand imported rows would be three thousand queries to change nothing. Two queries find
   * the few that could need anything; only those are synced.
   *
   * Returns how many deals were looked at properly.
   */
  async syncMany(dealIds: string[], why: string): Promise<number> {
    const ids = dealIds.filter(Boolean);
    if (!ids.length) return 0;
    try {
      const [picking, holding] = await Promise.all([
        this.prisma.booking.findMany({ where: { id: { in: ids }, unitIds: { isEmpty: false } }, select: { id: true } }),
        this.prisma.unit.findMany({ where: { bookingId: { in: ids }, status: HOLD_STATUS }, select: { bookingId: true } }),
      ]);
      const need = [...new Set([...picking.map((d) => d.id), ...holding.map((u) => u.bookingId as string)])];
      for (const id of need) await this.syncQuietly(id, why);
      return need.length;
    } catch (e) {
      this.logger.warn(`unit hold after ${why} failed for ${ids.length} deals: ${(e as Error).message}`);
      return 0;
    }
  }
}
