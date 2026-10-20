import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RequestUser } from '../common/current-user.decorator';
import { DealsService } from './deals.service';
import { contractValueOf } from './deal-kind';
import {
  BOARD_HIDDEN_LABEL, DEPARTED_DEAL_ROLES, DealRow, EmployeeRow,
  departedUserIds, groupByFormerSeller, hiddenReason, openStageKeys, planReassign,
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
    const today = new Date(); today.setHours(0, 0, 0, 0);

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
