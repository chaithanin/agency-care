import { ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { CustomerSightService, NOT_YOUR_AGENCY, type Sight } from '../common/customer-sight';
import { WorkVisibilityService } from '../common/work-visibility';
import type { RequestUser } from '../common/current-user.decorator';
import { Cron } from '@nestjs/schedule';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { PrismaService } from '../prisma/prisma.service';
import { LineService } from '../notification/line.service';
import { sumMoney } from '../common/money';
import { CatchCron } from '../common/catch-cron';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditSnapshot, recordAudit } from '../audit/audit-record';

/**
 * Audit entities for the History drawer on /deposits (owner, 2026-12-01). The bank account is
 * never copied into a row (audit-changes drops it); an edit to it is named only. The 08:00
 * follow-up job is a system job and writes nothing; the Follow-up button records who pressed it.
 */
export const AGENCY_DEPOSIT_ENTITY = 'agency_deposit';
export const DEPOSIT_TRANSACTION_ENTITY = 'deposit_transaction';
const DEPOSIT_FIELDS = ['depositAmount', 'depositDate', 'depositStatus', 'paymentMethod', 'bankAccount', 'transferReference'];

// สถานะที่ถือว่า "ยังไม่ปิด" — ต้องติดตาม
const OPEN_STATUSES = ['pending', 'partial'];

/**
 * The agency leads whose deposits a person may see (owner, 2026-12-10: a seller sees only their own
 * agencies). A deposit belongs to an AGENCY LEAD - an agency being signed up (acquisition) - not to a
 * deal or a customer, so the rule is the agency one of `common/customer-sight.ts` read on the agency
 * lead's own fields: the lead is assigned to them (`assignedToId`, an Employee id) or they recorded it
 * (`recordedById`, a User id); a team leader's team counts as theirs. `null` = no limit (a manager).
 */
export function agencyLeadSightWhere(s: Sight): Prisma.AgencyLeadWhereInput | null {
  if (s.all) return null;
  return { OR: [{ assignedToId: { in: s.employeeIds } }, { recordedById: { in: s.userIds } }] };
}

@Injectable()
export class DepositsService {
  private logger = new Logger(DepositsService.name);

  constructor(
    private prisma: PrismaService,
    private line: LineService,
    private gate: NotificationGate,
    @Optional() private readonly audit?: AuditService,
    // Who sees which agency (common/customer-sight.ts). Global in the app; optional for the bare tests.
    @Optional() private sightService?: CustomerSightService,
  ) {}

  private get sight(): CustomerSightService {
    return (this.sightService ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  /** The deposits this person may see, as a `where`; `{}` for a manager or an in-process caller. */
  private async depositsInSight(user?: RequestUser): Promise<Prisma.AgencyDepositWhereInput> {
    if (!user) return {};
    const lead = agencyLeadSightWhere(await this.sight.sightFor(user, { deals: false }));
    return lead ? { lead } : {};
  }

  /** Refuse an agency lead outside this person's sight (403). No user = an in-process caller. */
  private async assertLead(user: RequestUser | undefined, leadId: string) {
    if (!user) return;
    const where = agencyLeadSightWhere(await this.sight.sightFor(user, { deals: false }));
    if (!where) return;
    const hit = await this.prisma.agencyLead.findFirst({ where: { AND: [{ id: leadId }, where] }, select: { id: true } });
    if (!hit) throw new ForbiddenException(NOT_YOUR_AGENCY);
  }

  /** The same, for a deposit by its id; a missing deposit is left to the caller's own "not found". */
  private async assertDeposit(user: RequestUser | undefined, depositId: string) {
    if (!user) return;
    const d = await this.prisma.agencyDeposit.findUnique({ where: { id: depositId }, select: { leadId: true } });
    if (d) await this.assertLead(user, d.leadId);
  }

  // รายการเงินจองทั้งหมด (สำหรับหน้า Tracking) — เรียงตามความเสี่ยงมาก→น้อย
  async listDeposits(user?: RequestUser) {
    const deposits = await this.prisma.agencyDeposit.findMany({
      where: await this.depositsInSight(user),
      include: {
        lead: {
          select: {
            id: true, agencyName: true, contactPerson: true, phone: true,
            status: true,
            assignedTo: { select: { id: true, name: true } },
          },
        },
        transactions: { orderBy: { transactionDate: 'desc' }, take: 1 },
      },
      orderBy: [{ aiRiskScore: 'desc' }, { createdAt: 'asc' }],
    });
    return deposits.map((d) => {
      const daysOld = Math.floor(
        (Date.now() - new Date(d.createdAt).getTime()) / 86_400_000,
      );
      return { ...d, daysPending: daysOld };
    });
  }

  async createDeposit(leadId: string, dto: any, userId?: string, user?: RequestUser) {
    await this.assertLead(user, leadId);
    const created = await this.prisma.agencyDeposit.create({
      data: {
        leadId,
        depositAmount: dto.depositAmount,
        depositCurrency: dto.depositCurrency || 'THB',
        depositDate: dto.depositDate,
        depositStatus: 'pending',
        paymentMethod: dto.paymentMethod,
        bankAccount: dto.bankAccount,
        transferReference: dto.transferReference,
        attachments: (Array.isArray(dto.attachments) ? dto.attachments : []) as never,
      },
      include: { transactions: true },
    });
    recordAudit(this.audit, userId, 'create', AGENCY_DEPOSIT_ENTITY, created.id, {
      after: { leadId, ...auditSnapshot(created as never, ['depositAmount', 'depositCurrency', 'depositDate', 'depositStatus', 'paymentMethod']) },
    });
    return created;
  }

  async getDeposit(leadId: string, user?: RequestUser) {
    await this.assertLead(user, leadId);
    return this.prisma.agencyDeposit.findUnique({
      where: { leadId },
      include: {
        transactions: { orderBy: { transactionDate: 'desc' } },
      },
    });
  }

  /** `userId` is the person editing; the internal call from `addTransaction` passes none, so it is not logged twice. */
  async updateDeposit(id: string, dto: any, userId?: string, user?: RequestUser) {
    await this.assertDeposit(user, id);
    const deposit = await this.prisma.agencyDeposit.findUnique({ where: { id } });
    if (!deposit) throw new Error('Deposit not found');

    const updated = await this.prisma.agencyDeposit.update({
      where: { id },
      data: {
        depositAmount: dto.depositAmount ?? deposit.depositAmount,
        depositDate: dto.depositDate ?? deposit.depositDate,
        depositStatus: dto.depositStatus ?? deposit.depositStatus,
        paymentMethod: dto.paymentMethod ?? deposit.paymentMethod,
        bankAccount: dto.bankAccount ?? deposit.bankAccount,
        transferReference: dto.transferReference ?? deposit.transferReference,
        aiRiskScore: this.calculateRiskScore(dto, deposit),
      },
      include: { transactions: true },
    });

    if (userId) {
      const changes = auditChanges(deposit as never, updated as never, DEPOSIT_FIELDS);
      if (changes.changes.length) recordAudit(this.audit, userId, 'update', AGENCY_DEPOSIT_ENTITY, id, changes);
    }
    return updated;
  }

  async addTransaction(depositId: string, recordedById: string, dto: any, user?: RequestUser) {
    await this.assertDeposit(user, depositId);
    const deposit = await this.prisma.agencyDeposit.findUnique({
      where: { id: depositId },
    });
    if (!deposit) throw new Error('Deposit not found');

    const transaction = await this.prisma.depositTransaction.create({
      data: {
        depositId,
        transactionType: dto.transactionType,
        amount: dto.amount,
        transactionDate: dto.transactionDate || new Date(),
        reference: dto.reference,
        notes: dto.notes,
        recordedById,
      },
    });

    await this.updateDeposit(depositId, { depositStatus: dto.updateStatus });
    recordAudit(this.audit, recordedById, 'create', DEPOSIT_TRANSACTION_ENTITY, transaction.id, {
      after: {
        depositId, ...auditSnapshot(transaction as never, ['transactionType', 'amount', 'transactionDate']),
        ...(dto.updateStatus && dto.updateStatus !== deposit.depositStatus ? { depositStatus: dto.updateStatus } : {}),
      },
    });
    return transaction;
  }

  // Counted over the same deposits the list shows, so the figures and the table agree.
  async getDashboard(user?: RequestUser) {
    const deposits = await this.prisma.agencyDeposit.findMany({
      where: await this.depositsInSight(user),
      include: { transactions: true },
    });

    const totalDeposited = sumMoney(
      deposits
        .filter(d => d.depositStatus === 'confirmed' || d.depositStatus === 'completed')
        .map((d) => Number(d.depositAmount)),
    );

    const pending = deposits.filter(d => d.depositStatus === 'pending').length;
    const atRisk = deposits.filter(d => (d.aiRiskScore || 0) >= 70).length;
    const collected = deposits.filter(d => d.depositStatus === 'confirmed' || d.depositStatus === 'completed').length;
    const total = deposits.length;

    return {
      totalDeposited,
      pending,
      atRisk,
      collected,
      total,
      collectionRate: total > 0 ? Math.round((collected / total) * 100) : 0,
    };
  }

  async getRiskAnalysis(id: string, user?: RequestUser) {
    await this.assertDeposit(user, id);
    const deposit = await this.prisma.agencyDeposit.findUnique({
      where: { id },
      include: { transactions: true, lead: true },
    });
    if (!deposit) throw new Error('Deposit not found');

    const riskScore = this.calculateRiskScore({}, deposit);
    const factors: string[] = [];

    const daysOld = Math.floor(
      (new Date().getTime() - new Date(deposit.createdAt).getTime()) /
        (1000 * 60 * 60 * 24)
    );

    if (daysOld > 30) factors.push(`${daysOld} days since deposit created`);

    const lastFollowup = deposit.lastFollowupDate
      ? Math.floor(
          (new Date().getTime() - new Date(deposit.lastFollowupDate).getTime()) /
            (1000 * 60 * 60 * 24)
        )
      : daysOld;
    if (lastFollowup >= 5) factors.push(`${lastFollowup} days since last follow-up`);

    if (deposit.depositStatus === 'pending' && daysOld > 7) {
      factors.push(`Overdue payment by ${daysOld - 7} days`);
    }

    let recommendation = 'Monitor';
    if (riskScore < 40) recommendation = 'Monitor';
    else if (riskScore < 70) recommendation = 'Contact within 2 days';
    else recommendation = 'Call immediately - consider involving closer';

    return {
      riskScore,
      factors,
      recommendation,
      depositAmount: deposit.depositAmount,
      daysPending: daysOld,
      lastFollowupDaysAgo: lastFollowup,
    };
  }

  private calculateRiskScore(dto: any, deposit: any): number {
    let score = 0;

    const daysOld = Math.floor(
      (new Date().getTime() - new Date(deposit.createdAt).getTime()) /
        (1000 * 60 * 60 * 24)
    );

    if (daysOld > 7) score += Math.min(daysOld, 20);
    if (daysOld > 30) score += 10;

    const lastFollowup = deposit.lastFollowupDate
      ? Math.floor(
          (new Date().getTime() - new Date(deposit.lastFollowupDate).getTime()) /
            (1000 * 60 * 60 * 24)
        )
      : daysOld;

    if (lastFollowup >= 5) score += 20;
    if (lastFollowup >= 10) score += 15;

    if (deposit.depositStatus === 'pending') {
      score += 10;
      if (daysOld > 14) score += 15;
    }

    return Math.min(score, 100);
  }

  // ─── ส่งแจ้งเตือนติดตามเงินจองผ่าน LINE + อัปเดต risk/lastFollowupDate ──────
  /** `userId` is set when a person pressed Follow-up; the daily job passes none and is not logged. */
  async sendFollowup(depositId: string, userId?: string, user?: RequestUser) {
    await this.assertDeposit(user, depositId);
    const deposit = await this.prisma.agencyDeposit.findUnique({
      where: { id: depositId },
      include: { lead: { include: { assignedTo: true } } },
    });
    if (!deposit) throw new Error('Deposit not found');

    const riskScore = this.calculateRiskScore({}, deposit);
    const daysOld = Math.floor(
      (Date.now() - new Date(deposit.createdAt).getTime()) / 86_400_000,
    );
    let recommendation = 'Monitor';
    if (riskScore >= 70) recommendation = '📞 Call now! Consider getting a closer to help';
    else if (riskScore >= 40) recommendation = '⏰ Contact within 2 days';

    const lead = deposit.lead;
    const lineUserId = lead?.assignedTo?.lineUserId;
    const depositDate = deposit.depositDate
      ? new Date(deposit.depositDate).toLocaleDateString('en-GB')
      : '—';

    const msg =
      `📌 Deposit Follow-up\n` +
      `🏢 Agency: ${lead?.agencyName ?? '—'}\n` +
      `👤 Contact: ${lead?.contactPerson ?? '—'}\n` +
      `💰 Deposit: ${Number(deposit.depositAmount).toLocaleString()} ${deposit.depositCurrency}\n` +
      `📅 Deposit date: ${depositDate}\n` +
      `⏳ Outstanding for: ${daysOld} days\n` +
      `⚠️ Risk: ${riskScore}/100\n` +
      `👉 ${recommendation}`;

    // The Notification Center switch decides for BOTH ways this is sent (owner, 2026-11-19): the
    // 08:00 job and the button on Deposit Tracking. The button used to send with the switch off.
    // Switched off, the risk score is still refreshed, but nothing is sent and the deposit is not
    // marked as followed up - no follow-up happened.
    const switchedOff = !(await this.gate.isOn('deposit_followup'));
    let sent = false;
    if (lineUserId && !switchedOff) {
      sent = await this.line.pushText(lineUserId, msg);
    }

    await this.prisma.agencyDeposit.update({
      where: { id: depositId },
      data: switchedOff ? { aiRiskScore: riskScore } : { aiRiskScore: riskScore, lastFollowupDate: new Date() },
    });
    if (userId) {
      recordAudit(this.audit, userId, 'update', AGENCY_DEPOSIT_ENTITY, depositId, {
        name: lead?.agencyName ?? null,
        note: switchedOff ? 'follow-up not sent (switched off)' : sent ? 'sent a follow-up on LINE' : 'follow-up not sent (no LINE)',
      });
    }

    return { sent, switchedOff, riskScore, recommendation, lineTargeted: !!lineUserId, message: msg };
  }

  // ─── งานประจำวัน 08:00 (Asia/Bangkok) — แจ้งเตือนติดตามเงินจองที่ยังไม่ปิด ──
  @Cron('0 8 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runDailyDepositFollowup() {
    if (!(await this.gate.isOn('deposit_followup'))) return;
    const openDeposits = await this.prisma.agencyDeposit.findMany({
      where: { depositStatus: { in: OPEN_STATUSES } },
      select: { id: true },
    });
    if (!openDeposits.length) return;
    this.logger.log(`Deposit follow-up: processing ${openDeposits.length} open deposits`);
    let sentCount = 0;
    for (const d of openDeposits) {
      try {
        const r = await this.sendFollowup(d.id);
        if (r.sent) sentCount++;
      } catch (err) {
        this.logger.warn(`Deposit follow-up failed for ${d.id}: ${String(err).slice(0, 120)}`);
      }
    }
    this.logger.log(`Deposit follow-up: LINE sent ${sentCount}/${openDeposits.length}`);
  }
}
