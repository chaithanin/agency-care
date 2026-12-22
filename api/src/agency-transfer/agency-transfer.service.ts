import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationService } from '../notification/notification.service';
import { RequestUser } from '../common/current-user.decorator';
import { AgencyOnboardingService } from '../agency-onboarding/agency-onboarding.service';
import { ADMIN_ROLES, can } from '../common/role-access';
import { businessInstants, dayRangeFilter } from '../common/day-range';
import { SELLERS_FULL, addSeller, giveToMain, orderSellers, sellerRoles } from '../assignment/agency-sellers.rules';
import { applySellerChange, readSellerRows } from '../assignment/agency-sellers';

/**
 * ขอโอน/ดึง agency จากคนอื่น (Pull Agency) — Sales ขอ, Manager อนุมัติ
 * approve แล้วจึงย้าย assignment จริง (deactivate เจ้าของเดิม + assign คนใหม่)
 */
@Injectable()
export class AgencyTransferService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private realtime: RealtimeGateway,
    private notify: NotificationService,
    // An approved transfer gives an agency a seller. Optional so a bare unit test can build the
    // service without it.
    @Optional() private onboarding?: AgencyOnboardingService,
  ) {}

  /**
   * Management, by the one rule the whole server uses (common/role-access.ts): EITHER the
   * permanent role or the role switched to grants it. That is deliberate, not a leftover - the
   * switcher only accepts a role the account holds, so a salesperson who also holds manager may
   * approve a transfer, and an admin viewing as sales still may too. It used to be a local copy
   * of that rule; the copy agreed, but a copy is how two rules start to disagree.
   */
  private isManager(user: RequestUser) {
    return can(user, ADMIN_ROLES);
  }

  private async myEmployeeId(user: RequestUser): Promise<string | null> {
    const emp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } }).catch(() => null);
    return emp?.id ?? null;
  }

  /** ขอโอน/ขอใช้ร่วม agency */
  async request(user: RequestUser, dto: { agencyId: string; toEmployeeId?: string; reason?: string; kind?: string }) {
    const agency = await this.prisma.agency.findUnique({
      where: { id: dto.agencyId },
      select: {
        id: true, name: true,
        assignments: { where: { isActive: true }, select: { employeeId: true, role: true, assignedAt: true, employee: { select: { position: true } } } },
      },
    });
    if (!agency) throw new NotFoundException('Agency not found');

    // ปลายทาง = คนที่ระบุ หรือ ตัวผู้ขอเอง
    const toEmployeeId = dto.toEmployeeId || (await this.myEmployeeId(user));
    if (!toEmployeeId) throw new BadRequestException('No target seller — this account has no linked employee');

    // A transfer is FROM the main seller (owner, 2026-12-22: a main seller and a co-seller). It used
    // to be whichever active row came first, which could be a support manager.
    const { main, co } = sellerRoles(agency.assignments);
    const currentOwner = main?.employeeId ?? null;
    if (currentOwner === toEmployeeId) throw new BadRequestException('That seller already owns this agency');
    if (dto.kind === 'share') {
      // Sharing makes them the co-seller: not somebody already on it, and not when both seats are taken.
      if (orderSellers(agency.assignments).some((r) => r.employeeId === toEmployeeId)) {
        throw new BadRequestException('That seller already looks after this agency');
      }
      if (main && co) throw new BadRequestException(SELLERS_FULL);
    }

    // กันขอซ้ำที่ยังค้าง
    const dup = await this.prisma.agencyTransferRequest.findFirst({
      where: { agencyId: dto.agencyId, toEmployeeId, status: 'pending' }, select: { id: true },
    });
    if (dup) throw new BadRequestException('There is already a pending request for this agency');

    const req = await this.prisma.agencyTransferRequest.create({
      data: {
        agencyId: dto.agencyId, fromEmployeeId: currentOwner, toEmployeeId,
        requestedById: user.id, reason: dto.reason ?? null,
        kind: dto.kind === 'share' ? 'share' : 'transfer',
      },
    });
    await this.audit.log(user.id, 'create', 'agency_transfer', req.id, {
      agency: agency.name, from: currentOwner, to: toEmployeeId, kind: req.kind,
    }).catch(() => {});
    // แจ้ง manager (ผ่าน channel + in-app) — ไม่ระบุปลายทางบุคคลตรง ๆ ใช้ channel รวม
    this.realtime.emitChange('agency-transfers', { id: req.id });
    return req;
  }

  /** รายการคำขอ — manager เห็นทั้งหมด, คนอื่นเห็นเฉพาะที่ตัวเองเกี่ยว */
  async list(user: RequestUser, status?: string, days: { from?: string; to?: string } = {}) {
    const where: any = {};
    if (status) where.status = status;
    // The day a request was made, From–To (#40), asked of the database since the list reads the
    // newest 200. Bangkok days on a timestamp; a day that is not real, or backwards, is a 400.
    const made = businessInstants(dayRangeFilter(days.from, days.to, 'The request dates'));
    if (made) where.createdAt = made;
    if (!this.isManager(user)) {
      const emp = await this.myEmployeeId(user);
      // ...and requests on an agency they look after (2026-12-22): a co-seller is not the "from" of a
      // transfer, yet a transfer changes who they share the agency with.
      where.OR = [
        { requestedById: user.id }, { toEmployeeId: emp ?? '__none__' }, { fromEmployeeId: emp ?? '__none__' },
        ...(emp ? [{ agency: { assignments: { some: { employeeId: emp, isActive: true } } } }] : []),
      ];
    }
    const rows = await this.prisma.agencyTransferRequest.findMany({
      where, orderBy: { createdAt: 'desc' }, take: 200,
      include: { agency: { select: { id: true, name: true, code: true } } },
    });
    // resolve ชื่อ employee/user
    const empIds = [...new Set(rows.flatMap((r) => [r.fromEmployeeId, r.toEmployeeId]).filter(Boolean))] as string[];
    const userIds = [...new Set(rows.flatMap((r) => [r.requestedById, r.decidedById]).filter(Boolean))] as string[];
    const [emps, users] = await Promise.all([
      empIds.length ? this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }) : [],
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
    ]);
    const eName = new Map(emps.map((e) => [e.id, e.name]));
    const uName = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      id: r.id, status: r.status, kind: r.kind, reason: r.reason, createdAt: r.createdAt,
      decidedAt: r.decidedAt, decisionNote: r.decisionNote,
      agency: r.agency,
      fromName: r.fromEmployeeId ? eName.get(r.fromEmployeeId) ?? '—' : 'Unassigned',
      toName: eName.get(r.toEmployeeId) ?? '—',
      requestedByName: uName.get(r.requestedById) ?? '—',
      decidedByName: r.decidedById ? uName.get(r.decidedById) ?? '—' : null,
    }));
  }

  /** manager อนุมัติ → ย้าย assignment จริง */
  async approve(user: RequestUser, id: string, note?: string) {
    if (!this.isManager(user)) throw new BadRequestException('Only a manager can approve');
    const req = await this.prisma.agencyTransferRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Request not found');
    if (req.status !== 'pending') throw new BadRequestException('This request is already decided');

    // Main and co-seller (owner, 2026-12-22). A transfer makes the new person the MAIN seller: the main
    // seller before them is taken off and the co-seller stays (it used to end every row of the agency,
    // support managers' too). A share makes them the co-seller - refused when both seats are taken.
    // Who the agency is taken FROM is read inside the transaction that ends them.
    let outgoing: string[] = [];
    // a share adds them beside the sellers, so whether they are a support manager matters there only
    const to = req.kind === 'share'
      ? await this.prisma.employee.findUnique({ where: { id: req.toEmployeeId }, select: { position: true } })
      : null;
    await this.prisma.$transaction(async (tx) => {
      const before = await readSellerRows(tx, req.agencyId);
      const change = req.kind === 'transfer'
        ? giveToMain(before, req.toEmployeeId)
        : addSeller(before, { employeeId: req.toEmployeeId, position: to?.position ?? null });
      if ('error' in change) throw new BadRequestException(change.error);
      outgoing = change.end;
      await applySellerChange(tx, req.agencyId, change, before);
      await tx.agencyTransferRequest.update({
        where: { id }, data: { status: 'approved', decidedById: user.id, decidedAt: new Date(), decisionNote: note ?? null },
      });
    });
    // An open onboarding that belonged to the outgoing seller goes with the agency; one somebody
    // else was put on by hand stays (onboarding-auto.rules.ts, `transferredOnboardingSeller`).
    // Then the ordinary rule: an open onboarding with nobody on it gets the new seller.
    if (req.kind === 'transfer' && outgoing.length) {
      await this.onboarding?.onAgencyTransferred(req.agencyId, outgoing, req.toEmployeeId, user.id);
    }
    await this.onboarding?.onSellersAssigned([req.agencyId], user.id);
    await this.audit.log(user.id, 'update', 'agency_transfer', id, { decision: 'approved', kind: req.kind }).catch(() => {});
    this.realtime.emitChange('agency-transfers', { id });
    this.realtime.emitChange('agencies', {});
    return { ok: true };
  }

  async reject(user: RequestUser, id: string, note?: string) {
    if (!this.isManager(user)) throw new BadRequestException('Only a manager can reject');
    const req = await this.prisma.agencyTransferRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Request not found');
    if (req.status !== 'pending') throw new BadRequestException('This request is already decided');
    await this.prisma.agencyTransferRequest.update({
      where: { id }, data: { status: 'rejected', decidedById: user.id, decidedAt: new Date(), decisionNote: note ?? null },
    });
    await this.audit.log(user.id, 'update', 'agency_transfer', id, { decision: 'rejected' }).catch(() => {});
    this.realtime.emitChange('agency-transfers', { id });
    return { ok: true };
  }

  /** ผู้ขอยกเลิกคำขอของตัวเอง */
  async cancel(user: RequestUser, id: string) {
    const req = await this.prisma.agencyTransferRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Request not found');
    if (req.requestedById !== user.id && !this.isManager(user)) throw new BadRequestException('Not your request');
    if (req.status !== 'pending') throw new BadRequestException('This request is already decided');
    await this.prisma.agencyTransferRequest.update({ where: { id }, data: { status: 'cancelled' } });
    // History (owner, 2026-12-01): the third way a request ends, next to approved and rejected.
    void this.audit.log(user.id, 'update', 'agency_transfer', id, { changes: ['status'], before: { status: 'pending' }, after: { status: 'cancelled' } })?.catch(() => {});
    this.realtime.emitChange('agency-transfers', { id });
    return { ok: true };
  }
}
