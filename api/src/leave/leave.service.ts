import { Injectable, NotFoundException, ForbiddenException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { dayRangeFilter } from '../common/day-range';

export interface CreateLeaveDto {
  leaveType: string;
  startDate: string; // ISO date
  endDate: string;
  days: number;
  reason?: string;
}

@Injectable()
export class LeaveService {
  constructor(
    private prisma: PrismaService,
    // Optional and last: the tests build this service positionally with a fake Prisma alone.
    // Every write below goes into the shared audit log, so the History drawer on the Leave page
    // can show who asked, approved, rejected or cancelled (owner, 2026-11-30).
    @Optional() private audit?: AuditService,
  ) {}

  /** Fire-and-forget: AuditService swallows its own failures, so a leave is never lost to it. */
  private logged<T extends { id: string }>(
    userId: string | undefined, action: 'create' | 'update' | 'approve', row: T, meta: Record<string, unknown>,
  ): T {
    void this.audit?.log(userId, action, 'leave_request', row.id, meta);
    return row;
  }

  private calcDays(start: string, end: string): number {
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    return Math.max(1, Math.round((e - s) / 86400000) + 1);
  }

  async create(employeeId: string, dto: CreateLeaveDto, actorUserId?: string) {
    const days = dto.days || this.calcDays(dto.startDate, dto.endDate);
    const row = await this.prisma.leaveRequest.create({
      data: {
        employeeId,
        leaveType: dto.leaveType,
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
        days,
        reason: dto.reason,
        status: 'pending',
      },
      include: { employee: { select: { id: true, name: true, code: true } } },
    });
    return this.logged(actorUserId, 'create', row, {
      after: { name: row.employee?.name, leaveType: row.leaveType, days: row.days },
    });
  }

  async list(filters: { employeeId?: string; status?: string; month?: string }) {
    const where: any = {};
    if (filters.employeeId) where.employeeId = filters.employeeId;
    if (filters.status) where.status = filters.status;
    if (filters.month) {
      const [year, mon] = filters.month.split('-').map(Number);
      where.startDate = {
        gte: new Date(year, mon - 1, 1),
        lt: new Date(year, mon, 1),
      };
    }
    return this.prisma.leaveRequest.findMany({
      where,
      include: {
        employee: { select: { id: true, name: true, code: true, position: true } },
        approvedBy: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async approve(id: string, approvedById: string) {
    const req = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Leave request not found');
    if (req.status !== 'pending') throw new ForbiddenException('Only pending requests can be approved');
    const row = await this.prisma.leaveRequest.update({
      where: { id },
      data: { status: 'approved', approvedById, approvedAt: new Date() },
      include: { employee: { select: { id: true, name: true, code: true } } },
    });
    return this.logged(approvedById, 'approve', row, { name: row.employee?.name });
  }

  async reject(id: string, approvedById: string, reason?: string) {
    const req = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Leave request not found');
    if (req.status !== 'pending') throw new ForbiddenException('Only pending requests can be rejected');
    const row = await this.prisma.leaveRequest.update({
      where: { id },
      data: { status: 'rejected', approvedById, approvedAt: new Date(), rejectedReason: reason },
      include: { employee: { select: { id: true, name: true, code: true } } },
    });
    return this.logged(approvedById, 'update', row, { name: row.employee?.name, note: 'rejected', reason: reason ?? null });
  }

  async cancel(id: string, employeeId: string, actorUserId?: string) {
    const req = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Leave request not found');
    if (req.employeeId !== employeeId) throw new ForbiddenException('Cannot cancel others\' requests');
    if (req.status === 'approved') throw new ForbiddenException('Cannot cancel approved requests');
    const row = await this.prisma.leaveRequest.update({
      where: { id },
      data: { status: 'cancelled' },
    });
    return this.logged(actorUserId, 'update', row, { note: 'cancelled' });
  }

  /**
   * The Leave History tab's data (owner, 2026-10-30).
   *
   * The page has called `GET /leave/history` since it was built and no such route existed, so the
   * tab has only ever shown a load error. Found by sweeping every API path the web calls against
   * every route the controllers declare — the same class as the Employee Details dialog.
   *
   * ## Approved only
   *
   * `HistoryRecord` on the page carries no status field, so a row cannot say what it is. Including
   * pending or rejected requests would therefore print a refused request as leave that was taken.
   * The pending ones are visible on the Requests tab, which does show status.
   *
   * ## The range is on the leave, not on the request
   *
   * A leave spanning the end of the range still counts: the filter asks for leaves that OVERLAP
   * [from, to] — `startDate < to+1day AND endDate >= from` — rather than ones that start inside it.
   * `to` is taken as the whole of its day, because `lte` on a bare date silently drops everything
   * recorded on the last day of the range.
   */
  async history(filters: { employeeId?: string; dateFrom?: string; dateTo?: string; leaveType?: string }) {
    const where: Record<string, unknown> = { status: 'approved' };
    if (filters.employeeId) where.employeeId = filters.employeeId;
    if (filters.leaveType) where.leaveType = filters.leaveType;
    // An OVERLAP, so the two bounds go on opposite columns — but both still have to be real days.
    // Built by hand here first, which left the holes `dayRangeFilter` exists to close: `?dateTo=x`
    // was a 500 out of Prisma, and `?dateTo=2026-02-30` quietly became 2 March.
    const asked = dayRangeFilter(filters.dateFrom, filters.dateTo, 'The leave date range');
    if (asked?.gte) where.endDate = { gte: asked.gte };
    if (asked?.lt) where.startDate = { lt: asked.lt };

    const rows = await this.prisma.leaveRequest.findMany({
      where,
      include: { employee: { select: { id: true, name: true, code: true } } },
      orderBy: { startDate: 'desc' },
      take: 1000,
    });

    // Summed from the SAME rows the page lists, so the tiles and the table can never disagree —
    // and `take` is above any realistic count for a filtered range rather than a cap the totals
    // are quietly computed from.
    const sum = (list: typeof rows) => list.reduce((n, r) => n + (r.days || 0), 0);
    return {
      rows: rows.map((r) => ({
        id: r.id,
        employee: r.employee,
        leaveType: r.leaveType,
        date: r.startDate,
        endDate: r.endDate,
        count: r.days,
        reason: r.reason,
      })),
      summary: {
        totalOffDays: sum(rows),
        sickDaysUsed: sum(rows.filter((r) => r.leaveType === 'sick')),
        // No `warningsCount`. There is no warnings table in this schema — the page's third tile
        // was reading a number that has never existed, and it is removed rather than filled with
        // a zero that would read as "no warnings" instead of "nobody records warnings".
      },
      truncated: rows.length >= 1000,
    };
  }

  async summary(month: string) {
    const [year, mon] = month.split('-').map(Number);
    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        status: 'approved',
        startDate: { gte: new Date(year, mon - 1, 1), lt: new Date(year, mon, 1) },
      },
      include: { employee: { select: { id: true, name: true, code: true } } },
    });
    return rows;
  }
}
