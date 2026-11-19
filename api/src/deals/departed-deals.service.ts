import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RequestUser } from '../common/current-user.decorator';
import { DealsService } from './deals.service';
import { contractValueOf } from './deal-kind';
import { businessDay } from '../common/day-range';
import {
  BOARD_HIDDEN_LABEL, DEPARTED_DEAL_ROLES, DealRow, EmployeeRow, NOT_SHOWABLE_ADVICE,
  canShowOnBoard, departedUserIds, groupByFormerSeller, hiddenReason, openStageKeys,
  planReassign, planShowOnBoard,
} from './departed-deals.rules';

/**
 * Handing the work of somebody who has left to somebody who is here (owner, 2026-10-20).
 *
 * See `departed-deals.rules.ts` for why this exists and what it deliberately will not do. The two
 * things worth knowing here:
 *
 *   · the permanent role is checked, not `activeRole` — `RolesGuard` lets a manager through every
 *     `@Roles` list, and the account the business runs on holds the permanent role `manager`;
 *   · moving the seller moves the FOLLOW-UP TASK with it. A deal's next follow-up is mirrored into
 *     an auto task owned by the seller's employee record. Changing the seller alone would leave
 *     that task on the person who left, so the new owner would hold a deal while somebody who is
 *     gone still held the reminder.
 */
@Injectable()
export class DepartedDealsService {
  private readonly logger = new Logger(DepartedDealsService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly deals: DealsService,
  ) {}

  private assertMayMove(user: RequestUser) {
    if (!DEPARTED_DEAL_ROLES.includes(String(user?.role ?? ''))) {
      throw new ForbiddenException(
        'Only an administrator, super admin or manager can hand a deal to another seller',
      );
    }
  }

  /** Everyone on the staff list, which is what decides who has left and who can take work on. */
  private employees(): Promise<EmployeeRow[]> {
    return this.db.employee.findMany({
      select: { id: true, userId: true, name: true, isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  /** The open deals still pointing at somebody who has left. */
  private async openDealsOfDeparted(employees: EmployeeRow[]) {
    const userIds = departedUserIds(employees);
    if (!userIds.length) return [];
    const stages = await this.db.dealStage.findMany({
      where: { isWon: false, isLost: false },
      select: { key: true, isWon: true, isLost: true },
    });
    const open = openStageKeys(stages);
    if (!open.length) return [];
    return this.db.booking.findMany({
      where: { deletedAt: null, status: { in: open }, saleId: { in: userIds } },
      select: {
        id: true, bookingNo: true, dealName: true, customerName: true, status: true,
        saleId: true, agencyId: true, nextFollowUpAt: true, updatedAt: true, dataScope: true,
        dealType: true, sellingPrice: true, discount: true, rentMonthly: true, rentMonths: true,
      },
      orderBy: [{ nextFollowUpAt: 'asc' }, { updatedAt: 'desc' }],
    });
  }

  /**
   * Which of these deals would actually be a CARD on the Kanban board.
   *
   * Asked by running the board's own filter over these ids rather than by re-stating it here, so
   * the answer cannot drift from the board itself when one of those filters changes.
   */
  private async onBoardIds(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const activeStages = await this.db.dealStage.findMany({
      where: { isActive: true }, select: { key: true },
    });
    const where: Record<string, unknown> = {
      id: { in: ids },
      deletedAt: null,
      dataScope: { not: 'legacy' },
      status: { in: activeStages.map((s) => s.key) },
    };
    const floor = await this.deals.startDateWhere();
    if (floor) where.AND = [floor];
    const rows = await this.db.booking.findMany({ where, select: { id: true } });
    return new Set(rows.map((r) => r.id));
  }

  /** The page: who has left, what they are still holding, and who can take it. */
  async board(user: RequestUser) {
    this.assertMayMove(user);
    // The start of today in Bangkok: it is compared with `nextFollowUpAt`, a timestamp, to call a
    // follow-up overdue (owner, 2026-11-19).
    const today = businessDay().start;

    const employees = await this.employees();
    const raw = await this.openDealsOfDeparted(employees);
    const nameByUser = new Map(employees.filter((e) => e.userId).map((e) => [e.userId as string, e.name]));

    const deals: (DealRow & {
      formerSellerName: string; agencyName: string | null;
      onBoard: boolean; hiddenWhy: string | null;
    })[] = [];
    const agencyIds = [...new Set(raw.map((d) => d.agencyId).filter(Boolean) as string[])];
    const [agencies, onBoard, activeStages] = await Promise.all([
      agencyIds.length
        ? this.db.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } })
        : Promise.resolve([] as { id: string; name: string }[]),
      this.onBoardIds(raw.map((d) => d.id)),
      this.db.dealStage.findMany({ where: { isActive: true }, select: { key: true } }),
    ]);
    const agencyName = new Map(agencies.map((a) => [a.id, a.name]));
    const activeStageKeys = new Set(activeStages.map((s) => s.key));

    for (const d of raw) {
      deals.push({
        id: d.id,
        saleId: d.saleId,
        bookingNo: d.bookingNo,
        dealName: d.dealName,
        customerName: d.customerName,
        status: d.status,
        value: contractValueOf(d),
        nextFollowUpAt: d.nextFollowUpAt,
        updatedAt: d.updatedAt,
        formerSellerName: (d.saleId && nameByUser.get(d.saleId)) || 'Unknown',
        agencyName: d.agencyId ? agencyName.get(d.agencyId) ?? null : null,
        // Handing over a deal the board hides does not put it on the board — say so on the row
        // rather than let somebody believe it will appear there tomorrow.
        onBoard: onBoard.has(d.id),
        hiddenWhy: onBoard.has(d.id) ? null : BOARD_HIDDEN_LABEL[hiddenReason(d, activeStageKeys)],
      });
    }

    const sellers = groupByFormerSeller(deals, employees, today);
    // Who can take the work: still on the staff list, and with an account a deal can point at.
    const candidates = employees
      .filter((e) => e.isActive && e.userId)
      .map((e) => ({ userId: e.userId as string, name: e.name }));

    return {
      sellers,
      deals,
      candidates,
      totals: {
        sellers: sellers.length,
        deals: deals.length,
        value: sellers.reduce((s, r) => s + r.value, 0),
        overdue: sellers.reduce((s, r) => s + r.overdue, 0),
        notOnBoard: deals.filter((d) => !d.onBoard).length,
        notOnBoardValue: deals.filter((d) => !d.onBoard).reduce((s, d) => s + d.value, 0),
      },
    };
  }

  /**
   * Every OPEN deal the Kanban board does not draw as a card, whoever holds it.
   *
   * The handover page only sees the ones left by somebody who has left; the moment those are taken
   * on they vanish from it, and if the board still hides them they become invisible everywhere —
   * which is what happened to five deals worth about 20 million baht on the day this was written.
   */
  async hiddenFromBoard(user: RequestUser) {
    this.assertMayMove(user);

    const stages = await this.db.dealStage.findMany({ select: { key: true, isWon: true, isLost: true, isActive: true } });
    const open = openStageKeys(stages);
    if (!open.length) return { deals: [], totals: { deals: 0, value: 0, showable: 0, showableValue: 0 } };

    const raw = await this.db.booking.findMany({
      where: { deletedAt: null, status: { in: open } },
      select: {
        id: true, bookingNo: true, dealName: true, customerName: true, status: true,
        saleId: true, agencyId: true, nextFollowUpAt: true, updatedAt: true, dataScope: true,
        dealType: true, sellingPrice: true, discount: true, rentMonthly: true, rentMonths: true,
      },
      orderBy: { updatedAt: 'desc' },
    });
    const onBoard = await this.onBoardIds(raw.map((d) => d.id));
    const hidden = raw.filter((d) => !onBoard.has(d.id));

    const activeStageKeys = new Set(stages.filter((s) => s.isActive).map((s) => s.key));
    const userIds = [...new Set(hidden.map((d) => d.saleId).filter(Boolean) as string[])];
    const agencyIds = [...new Set(hidden.map((d) => d.agencyId).filter(Boolean) as string[])];
    const [users, agencies] = await Promise.all([
      userIds.length ? this.db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      agencyIds.length ? this.db.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
    ]);
    const userName = new Map(users.map((u) => [u.id, u.name]));
    const agencyName = new Map(agencies.map((a) => [a.id, a.name]));

    const deals = hidden.map((d) => {
      const why = hiddenReason(d, activeStageKeys);
      return {
        id: d.id, bookingNo: d.bookingNo, dealName: d.dealName, customerName: d.customerName,
        status: d.status, value: contractValueOf(d), nextFollowUpAt: d.nextFollowUpAt,
        saleName: d.saleId ? userName.get(d.saleId) ?? null : null,
        agencyName: d.agencyId ? agencyName.get(d.agencyId) ?? null : null,
        why, whyLabel: BOARD_HIDDEN_LABEL[why],
        canShow: canShowOnBoard(why),
        advice: canShowOnBoard(why) ? null : NOT_SHOWABLE_ADVICE['stage-off'],
      };
    });

    return {
      deals,
      totals: {
        deals: deals.length,
        value: deals.reduce((s, d) => s + d.value, 0),
        showable: deals.filter((d) => d.canShow).length,
        showableValue: deals.filter((d) => d.canShow).reduce((s, d) => s + d.value, 0),
      },
    };
  }

  /**
   * Bring an imported deal back into operation, so the board draws it.
   *
   * Written the same way `legacy.service.activateCustomer` already does it — `dataScope`
   * 'operational', stamped with who did it and when, `reportEligible` left false — so there is one
   * shape for "a legacy row is in use again" rather than two that drift.
   *
   * Say plainly what this does, because the field is normally un-settable on purpose (see the
   * denylist in `booking.service.update`): `dataScope` is the gate EVERY report, dashboard, CRM 360
   * and commission query uses, not just the board. `reportEligible` is recorded but nothing in the
   * codebase currently reads it, so it protects nothing on its own. An activated deal therefore
   * starts counting in those figures as well — which is the point of putting it back in play, but
   * it is not only a board change.
   *
   * `activatedAt` carries the second half: `startDateWhere` treats a deal a person activated as in
   * play whatever its date. Without that, pressing this on a deal older than the board's start
   * date did nothing visible — which is what happened to four of the first five.
   */
  async showOnBoard(user: RequestUser, body: { dealIds?: unknown }) {
    this.assertMayMove(user);

    const list = await this.hiddenFromBoard(user);
    const showable = new Set(list.deals.filter((d) => d.canShow).map((d) => d.id));
    const planned = planShowOnBoard({ dealIds: body?.dealIds }, showable);
    if (!planned.ok) throw new BadRequestException(planned.error);

    const before = await this.db.booking.findMany({
      where: { id: { in: planned.dealIds } },
      select: { id: true, bookingNo: true, customerName: true, dataScope: true, dataSource: true },
    });

    await this.db.booking.updateMany({
      where: { id: { in: planned.dealIds } },
      data: {
        dataScope: 'operational',
        activatedAt: new Date(),
        activatedByUserId: user.id,
        reportEligible: false,
      },
    });

    for (const d of before) {
      void this.audit.log(user.id, 'update', 'legacy_activate_deal', d.id, {
        name: d.customerName ?? d.bookingNo,
        before: { dataScope: d.dataScope },
        after: { dataScope: 'operational' },
        note: 'Imported deal brought back into operation so the board draws it. It now counts in reports too.',
      });
    }
    this.realtime.emitChange('deals', { id: planned.dealIds[0] });

    return { shown: planned.dealIds.length };
  }

  /** Hand the chosen deals to somebody who is still here. */
  async reassign(user: RequestUser, body: { dealIds?: unknown; toUserId?: unknown }) {
    this.assertMayMove(user);

    const employees = await this.employees();
    const movable = new Set((await this.openDealsOfDeparted(employees)).map((d) => d.id));
    const activeUserIds = new Set(employees.filter((e) => e.isActive && e.userId).map((e) => e.userId as string));

    const planned = planReassign({ dealIds: body?.dealIds, toUserId: body?.toUserId }, movable, activeUserIds);
    if (!planned.ok) throw new BadRequestException(planned.error);
    const { dealIds, toUserId } = planned.plan;

    const before = await this.db.booking.findMany({
      where: { id: { in: dealIds } },
      select: {
        id: true, saleId: true, nextFollowUpAt: true, agencyId: true,
        customerName: true, bookingNo: true,
      },
    });

    await this.db.booking.updateMany({ where: { id: { in: dealIds } }, data: { saleId: toUserId } });

    // The follow-up reminder follows the deal — see the class header for why this is not optional.
    for (const d of before) {
      if (!d.nextFollowUpAt) continue;
      await this.deals.syncFollowUpTask(user, { ...d, saleId: toUserId }).catch((e) =>
        this.logger.warn(`follow-up task for ${d.id} stayed where it was: ${(e as Error).message}`),
      );
    }

    const takenOverBy = employees.find((e) => e.userId === toUserId)?.name ?? toUserId;
    for (const d of before) {
      void this.audit.log(user.id, 'assign', 'deal', d.id, {
        reason: 'seller had left',
        changes: ['saleId'],
        before: { saleId: d.saleId },
        after: { saleId: toUserId },
        takenOverBy,
      });
    }
    this.realtime.emitChange('deals', { id: dealIds[0] });

    return { moved: dealIds.length, toUserId, takenOverBy };
  }
}
