import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../notification-outbox/outbox.service';
import { parseDayUTC } from '../common/day-range';
import { HoldingActor, visibilityFilter } from './holding.rules';
import {
  RefundStatus, Resolution, canDecideRefund, completionError, isResolution, meetingBlocks,
  meetingRequiredError, refundAmountError, rejectionError, transitionError,
} from './refund.rules';

/**
 * The refund workflow (spec section 7), phase 4.
 *
 * The one thing to keep in mind while reading this: the spec's own instruction that "a manager
 * meeting must not be used to delay a refund that is legally or contractually due". Every decision
 * about the meeting goes through `meetingBlocks` in refund.rules.ts, which returns false for
 * approving a refund on a refundable holding - always. There is no second path that could grow a
 * different answer.
 */
@Injectable()
export class RefundService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private outbox: OutboxService,
  ) {}

  private async holdingFor(actor: HoldingActor, holdingId: string) {
    if (visibilityFilter(actor) === 'none') {
      throw new ForbiddenException('Holdings are not available to agency accounts');
    }
    const h = await this.prisma.holdingUnit.findUnique({ where: { id: holdingId } });
    if (!h) throw new NotFoundException('Holding not found');
    if (visibilityFilter(actor) === 'own') {
      const mine = actor.employeeId ?? '__none__';
      if (h.sellerId !== mine && h.closerId !== mine) throw new ForbiddenException('This is not your holding');
    }
    return h;
  }

  list(holdingId: string) {
    return this.prisma.holdingRefund.findMany({ where: { holdingId }, orderBy: { requestedAt: 'desc' } });
  }

  /** Step 1 — the seller records what the customer asked for. */
  async request(actor: HoldingActor, holdingId: string, dto: {
    customerReason: string; requestedAmount?: number; evidenceNote?: string;
  }) {
    const h = await this.holdingFor(actor, holdingId);
    if (!dto.customerReason?.trim()) throw new BadRequestException("Record the customer's reason for asking");

    const open = await this.prisma.holdingRefund.findFirst({
      where: { holdingId, status: { in: ['requested', 'under_review', 'approved'] } },
    });
    if (open) throw new BadRequestException('A refund request on this holding is already open');

    const amountProblem = dto.requestedAmount !== undefined
      ? refundAmountError(dto.requestedAmount, h.holdingAmount)
      : null;
    if (amountProblem) throw new BadRequestException(amountProblem);

    const created = await this.prisma.holdingRefund.create({
      data: {
        holdingId, status: 'requested',
        requestedById: actor.employeeId ?? null,
        customerReason: dto.customerReason.trim(),
        requestedAmount: dto.requestedAmount ?? h.holdingAmount ?? null,
        // the snapshot: what the customer was promised at this moment, never re-read later
        refundableAtRequest: h.refundable,
        termsAtRequest: h.refundTerms ?? null,
        evidenceNote: dto.evidenceNote ?? null,
      },
    });
    await this.prisma.holdingUnit.update({
      where: { id: holdingId },
      data: { refundStatus: 'requested', status: 'refund_requested' },
    });

    // Step 2 begins by telling a manager, automatically - the spec asks for that, and a request
    // nobody is told about is the beginning of the delay this workflow is supposed to prevent.
    const to = await this.outbox.userIdsForEmployees([h.managerId, h.closerId]);
    await this.outbox.emit('holding_refund_requested', to, {
      refId: `holding-refund-req:${created.id}`,
      link: '/holdings',
      title: `Refund requested: ${h.holdingNo}`,
      body: `${h.project} ${h.room} · ${h.buyerName}\n${dto.customerReason.trim()}`
        + (h.refundable ? '\nThis holding is REFUNDABLE by its terms.' : '\nThis holding is non-refundable by its terms.'),
    }).catch(() => 0);

    await this.audit.log(actor.userId, 'create', 'holding_refund', created.id, {
      holdingId, refundableAtRequest: created.refundableAtRequest, amount: created.requestedAmount,
    }).catch(() => {});
    return created;
  }

  /** Step 2 — a manager reads the terms and says what they think, without deciding yet. */
  async review(actor: HoldingActor, refundId: string, dto: { comment: string }) {
    if (!canDecideRefund(actor.role)) throw new ForbiddenException('Only a manager may review a refund');
    const r = await this.prisma.holdingRefund.findUnique({ where: { id: refundId }, include: { holding: true } });
    if (!r) throw new NotFoundException('Refund request not found');
    const problem = transitionError(r.status, 'under_review');
    if (problem) throw new BadRequestException(problem);

    const updated = await this.prisma.holdingRefund.update({
      where: { id: refundId },
      data: {
        status: 'under_review', reviewedAt: new Date(),
        reviewedById: actor.employeeId ?? null, reviewComment: dto.comment ?? null,
      },
    });
    await this.prisma.holdingUnit.update({ where: { id: r.holdingId }, data: { refundStatus: 'under_review' } });

    // Step 3 is a task for the manager, not a hope: they are told what is expected of them.
    const to = await this.outbox.userIdsForEmployees([r.holding.managerId]);
    await this.outbox.emit('holding_manager_meeting', to, {
      refId: `holding-refund-meet:${refundId}`,
      link: '/holdings',
      title: `Meet the customer: ${r.holding.holdingNo}`,
      body: r.refundableAtRequest
        ? 'Record the conversation and what was offered. This holding is refundable, so the refund is NOT held up by the meeting.'
        : 'This holding is non-refundable, so meet or contact the customer before deciding either way.',
    }).catch(() => 0);

    await this.audit.log(actor.userId, 'update', 'holding_refund', refundId, { action: 'review' }).catch(() => {});
    return updated;
  }

  /** Step 3 — what was discussed, and what was offered to keep the holding. */
  async recordMeeting(actor: HoldingActor, refundId: string, dto: {
    alternativesOffered?: string; customerFeedback?: string;
    /** An exception instead of a meeting: both fields, or neither (section 7, step 3). */
    exceptionReason?: string;
  }) {
    if (!canDecideRefund(actor.role)) throw new ForbiddenException('Only a manager may record this');
    const r = await this.prisma.holdingRefund.findUnique({ where: { id: refundId } });
    if (!r) throw new NotFoundException('Refund request not found');
    if (r.status === 'refunded') throw new BadRequestException('This refund has been paid; it cannot be changed');

    const exception = dto.exceptionReason?.trim();
    const updated = await this.prisma.holdingRefund.update({
      where: { id: refundId },
      data: exception
        // An exception is authorised BY somebody and documented - the spec asks for both, so both
        // are written together or not at all.
        ? { exceptionBy: actor.employeeId ?? actor.userId, exceptionReason: exception }
        : {
          metAt: new Date(), metById: actor.employeeId ?? null,
          alternativesOffered: dto.alternativesOffered ?? null,
          customerFeedback: dto.customerFeedback ?? null,
        },
    });
    await this.audit.log(actor.userId, 'update', 'holding_refund', refundId, {
      action: exception ? 'meeting_exception' : 'meeting', reason: exception ?? null,
    }).catch(() => {});
    return updated;
  }

  /**
   * Step 4 — the decision.
   *
   * `meetingBlocks` decides whether the retention conversation stands in the way, and for a
   * refundable holding being approved the answer is always no. That is the spec's instruction, and
   * it is why this method asks the rule rather than checking `metAt` itself.
   */
  async resolve(actor: HoldingActor, refundId: string, dto: {
    resolution: string; reason?: string; approvedAmount?: number;
  }) {
    if (!canDecideRefund(actor.role)) throw new ForbiddenException('Only a manager may decide a refund');
    if (!isResolution(dto.resolution)) throw new BadRequestException('That is not one of the outcomes');
    const r = await this.prisma.holdingRefund.findUnique({ where: { id: refundId }, include: { holding: true } });
    if (!r) throw new NotFoundException('Refund request not found');

    const approving = dto.resolution === 'refund_approved';
    const rejecting = dto.resolution === 'refund_rejected';
    const terms = { refundable: r.refundableAtRequest };
    const meeting = { metAt: r.metAt, exceptionBy: r.exceptionBy, exceptionReason: r.exceptionReason };

    if ((approving || rejecting) && meetingBlocks(terms, meeting, approving ? 'approve' : 'reject')) {
      throw new BadRequestException(meetingRequiredError(approving ? 'approve' : 'reject'));
    }
    if (rejecting) {
      const problem = rejectionError(terms, { byRole: actor.role, reason: dto.reason });
      if (problem) throw new BadRequestException(problem);
    }

    let nextStatus: RefundStatus | null = null;
    if (approving) nextStatus = 'approved';
    if (rejecting) nextStatus = 'rejected';
    if (nextStatus) {
      const problem = transitionError(r.status, nextStatus);
      if (problem) throw new BadRequestException(problem);
    }

    let approvedAmount = r.approvedAmount;
    if (approving) {
      const amount = dto.approvedAmount ?? r.requestedAmount ?? r.holding.holdingAmount;
      const problem = refundAmountError(amount, r.holding.holdingAmount);
      if (problem) throw new BadRequestException(problem);
      approvedAmount = amount as number;
    }

    const updated = await this.prisma.holdingRefund.update({
      where: { id: refundId },
      data: {
        resolution: dto.resolution as Resolution,
        resolvedAt: new Date(),
        decisionReason: dto.reason ?? null,
        ...(nextStatus ? { status: nextStatus } : {}),
        ...(approving ? { approvedAmount, approvedAt: new Date(), approvedById: actor.employeeId ?? null } : {}),
      },
    });

    // The holding follows the decision: a kept or extended holding goes back to being active, so
    // the list stops showing it as a refund case.
    const holdingData: Record<string, unknown> = {};
    if (nextStatus) holdingData.refundStatus = nextStatus;
    if (approving) holdingData.refundAmount = approvedAmount;
    if (dto.resolution === 'customer_keeps_holding' || dto.resolution === 'deadline_extended') {
      holdingData.status = 'active';
      holdingData.refundStatus = 'not_requested';
    }
    if (rejecting) holdingData.status = 'active';
    if (Object.keys(holdingData).length) {
      await this.prisma.holdingUnit.update({ where: { id: r.holdingId }, data: holdingData });
    }

    const to = await this.outbox.userIdsForEmployees([r.holding.sellerId, r.holding.closerId]);
    await this.outbox.emit('holding_refund_decision', to, {
      refId: `holding-refund-decision:${refundId}:${dto.resolution}`,
      link: '/holdings',
      title: `Refund ${dto.resolution.replace(/_/g, ' ')}: ${r.holding.holdingNo}`,
      body: `${r.holding.project} ${r.holding.room} · ${r.holding.buyerName}`
        + (dto.reason ? `\n${dto.reason}` : ''),
    }).catch(() => 0);

    await this.audit.log(actor.userId, 'update', 'holding_refund', refundId, {
      action: 'resolve', resolution: dto.resolution, approvedAmount,
      refundableAtRequest: r.refundableAtRequest,
    }).catch(() => {});
    return updated;
  }

  /** Step 5 — the money has gone back, with the evidence that it did. */
  async complete(actor: HoldingActor, refundId: string, dto: {
    paidAt: string; method: string; reference: string; proofUrl: string;
  }) {
    if (!canDecideRefund(actor.role)) throw new ForbiddenException('Only a manager may complete a refund');
    const r = await this.prisma.holdingRefund.findUnique({ where: { id: refundId }, include: { holding: true } });
    if (!r) throw new NotFoundException('Refund request not found');
    const problem = transitionError(r.status, 'refunded');
    if (problem) throw new BadRequestException(problem);
    const missing = completionError(dto);
    if (missing) throw new BadRequestException(missing);

    const updated = await this.prisma.holdingRefund.update({
      where: { id: refundId },
      data: {
        status: 'refunded',
        paidAt: parseDayUTC(dto.paidAt) ?? null,
        payMethod: dto.method.trim(), payReference: dto.reference.trim(), proofUrl: dto.proofUrl.trim(),
      },
    });
    await this.prisma.holdingUnit.update({
      where: { id: r.holdingId },
      data: { refundStatus: 'refunded', refundAmount: r.approvedAmount ?? undefined },
    });

    const to = await this.outbox.userIdsForEmployees([r.holding.sellerId, r.holding.closerId, r.holding.managerId]);
    await this.outbox.emit('holding_refund_paid', to, {
      refId: `holding-refund-paid:${refundId}`,
      link: '/holdings',
      title: `Refund paid: ${r.holding.holdingNo}`,
      body: `${(r.approvedAmount ?? 0).toLocaleString()} · ${dto.method} · ${dto.reference}`,
    }).catch(() => 0);

    await this.audit.log(actor.userId, 'update', 'holding_refund', refundId, {
      action: 'complete', amount: r.approvedAmount, reference: dto.reference,
    }).catch(() => {});
    return updated;
  }
}
