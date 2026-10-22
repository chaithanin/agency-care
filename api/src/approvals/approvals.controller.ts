import { Controller, Get, Post, Patch, Body, Param, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { MessagingService } from '../notification/messaging.service';
import { NotificationService } from '../notification/notification.service';
import { ExpensesService } from '../expenses/expenses.service';
import { can, effectiveRole } from '../common/role-access';

/**
 * Who may act on the unified approvals queue — unchanged from what this controller already said.
 * Only WHICH of the person's two roles is consulted changes here, not the list.
 */
export const APPROVER_ROLES = ['admin', 'super_admin', 'closer'];

interface ReqUser { user: { id: string; activeRole?: string; role?: string; employeeId?: string } }

@Controller('approvals')
@UseGuards(JwtAuthGuard)
export class ApprovalsController {
  constructor(
    private readonly db: PrismaService,
    private readonly messaging: MessagingService,
    private readonly notif: NotificationService,
    private readonly expenses: ExpensesService,
  ) {}

  /** Unified queue — returns all pending items across all modules */
  @Get('queue')
  async queue(@Req() req: ReqUser, @Query('module') module?: string) {
    /**
     * Either role approves. This read the SWITCHED role first, so an administrator whose
     * `activeRole` said sales — which is every account made before creation started setting it —
     * was handed an empty queue with nothing on screen to explain why (owner, 2026-10-22).
     */
    if (!can(req.user, APPROVER_ROLES)) return { items: [], total: 0 };

    const results: unknown[] = [];

    if (!module || module === 'leave') {
      const leaves = await this.db.leaveRequest.findMany({
        where: { status: 'pending' },
        include: { employee: { select: { id: true, name: true, code: true } } },
        orderBy: { createdAt: 'asc' },
        take: 50,
      });
      results.push(...leaves.map(l => ({ ...l, _module: 'leave', _label: `Leave: ${l.employee.name}` })));
    }

    if (!module || module === 'pr') {
      const prs = await this.db.purchaseRequest.findMany({
        where: { status: 'waiting_approval' },
        include: { createdBy: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'asc' },
        take: 50,
      });
      results.push(...prs.map(p => ({ ...p, _module: 'pr', _label: `PR: ${p.title}` })));
    }

    if (!module || module === 'document') {
      const docs = await this.db.documentRecord.findMany({
        where: { status: 'pending_approval' },
        include: {
          employee: { select: { id: true, name: true, code: true } },
          createdBy: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'asc' },
        take: 50,
      });
      results.push(...docs.map(d => ({ ...d, _module: 'document', _label: `Doc: ${d.docNumber ?? d.id.slice(0,8)} (${d.docType.toUpperCase()})` })));
    }

    if (!module || module === 'expense') {
      const expenses = await this.db.expenseReport.findMany({
        where: { status: 'pending' },
        include: { employee: { select: { id: true, name: true, code: true } } },
        orderBy: { createdAt: 'asc' },
        take: 50,
      });
      results.push(...expenses.map(e => ({ ...e, _module: 'expense', _label: `Expense: ${e.employee.name} ฿${e.amount}` })));
    }

    if (!module || module === 'agency') {
      const agencies = await this.db.agency.findMany({
        where: { approvalStatus: 'pending' },
        include: { addedBy: { select: { name: true } } },
        orderBy: { createdAt: 'asc' },
        take: 50,
      });
      results.push(...agencies.map(a => ({ ...a, _module: 'agency', _label: `Agency: ${a.name}` })));
    }

    // คำขออนุมัติ custom — เห็นเฉพาะที่ tag ให้เราเป็นผู้อนุมัติ (ไม่ใช่ทุกคำขอในระบบ)
    if (!module || module === 'request') {
      const reqs = await this.db.approvalRequest.findMany({
        where: { status: 'pending', approverId: req.user.id },
        orderBy: { createdAt: 'asc' }, take: 50,
      }).catch(() => [] as any[]);
      const requesterIds = [...new Set(reqs.map(r => r.requesterId))];
      const users = requesterIds.length
        ? await this.db.user.findMany({ where: { id: { in: requesterIds } }, select: { id: true, name: true } })
        : [];
      const nameById = new Map(users.map(u => [u.id, u.name]));
      results.push(...reqs.map(r => ({
        ...r, _module: 'request', _label: `Request: ${r.title}`,
        createdBy: { name: nameById.get(r.requesterId) ?? '' },
      })));
    }

    results.sort((a: any, b: any) =>
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );

    return { items: results, total: results.length };
  }

  /** Approve/reject an item */
  @Patch(':module/:id/action')
  async doAction(
    @Req() req: ReqUser,
    @Param('module') module: string,
    @Param('id') id: string,
    @Body() body: { action: 'approve' | 'reject'; note?: string },
  ) {
    const { action, note } = body;
    const userId = req.user.id;
    const now = new Date();

    if (module === 'leave') {
      return this.db.leaveRequest.update({
        where: { id },
        data: {
          status: action === 'approve' ? 'approved' : 'rejected',
          approvedById: userId,
          approvedAt: now,
          ...(action === 'reject' && note ? { rejectedReason: note } : {}),
        },
      });
    }
    if (module === 'pr') {
      return this.db.purchaseRequest.update({
        where: { id },
        data: { status: action === 'approve' ? 'approved' : 'rejected', approverId: userId, approvedAt: now },
      });
    }
    if (module === 'document') {
      return this.db.documentRecord.update({
        where: { id },
        data: { status: action === 'approve' ? 'approved' : 'cancelled', approvedById: userId, approvedAt: now },
      });
    }
    if (module === 'expense') {
      // Through the expenses service, so a decision made here notifies the person who raised it and
      // follows the same rules as the Expenses page (owner, 2026-10-02).
      return this.expenses.decide(
        // the more privileged of the two, for the same reason as the queue above
        { userId, role: effectiveRole(req.user), employeeId: req.user.employeeId },
        id, action, note,
      );
    }
    if (module === 'agency') {
      return this.db.agency.update({
        where: { id },
        data: { approvalStatus: action === 'approve' ? 'approved' : 'rejected' },
      });
    }
    if (module === 'request') {
      // เฉพาะผู้อนุมัติที่ถูก tag เท่านั้นที่ตัดสินได้
      const r = await this.db.approvalRequest.findUnique({ where: { id } });
      if (!r || r.approverId !== userId) return { error: 'Not your request to approve' };
      return this.db.approvalRequest.update({
        where: { id },
        data: { status: action === 'approve' ? 'approved' : 'rejected', decisionNote: note ?? null, decidedAt: now },
      });
    }

    return { error: 'Unknown module' };
  }

  /** สร้างคำขออนุมัติ + tag ผู้อนุมัติ — ทุก role สร้างได้ */
  @Post('requests')
  async createRequest(@Req() req: ReqUser, @Body() body: { title: string; detail?: string; category?: string; approverId: string; attachments?: any[] }) {
    if (!body.title?.trim() || !body.approverId) return { error: 'title และ approver จำเป็น' };
    const created = await this.db.approvalRequest.create({
      data: {
        title: body.title.trim(), detail: body.detail ?? null, category: body.category ?? null,
        requesterId: req.user.id, approverId: body.approverId,
        attachments: (body.attachments ?? []) as never,
      },
    });
    // แจ้งผู้อนุมัติ + ลิงก์เข้า queue ของเขา
    const emp = await this.db.employee.findFirst({ where: { userId: body.approverId }, select: { id: true } }).catch(() => null);
    if (emp) {
      await this.messaging.notifyEmployeeFor('approval_requested', emp.id,
        `📋 คำขออนุมัติใหม่\n${body.title}\nโปรดตรวจสอบและอนุมัติ\n👉 ${process.env.APP_URL ?? 'https://agency.chaithanin.com'}/approvals`).catch(() => {});
    }
    await this.notif.createInAppFor('approval_requested', body.approverId, '📋 New Approval Request', body.title, 'approval', '/approvals').catch(() => {});
    return created;
  }

  /** คำขอที่ฉันสร้าง — ติดตามสถานะ */
  @Get('requests/mine')
  async myRequests(@Req() req: ReqUser) {
    const rows = await this.db.approvalRequest.findMany({
      where: { requesterId: req.user.id }, orderBy: { createdAt: 'desc' }, take: 100,
    }).catch(() => [] as any[]);
    const approverIds = [...new Set(rows.map(r => r.approverId))];
    const users = approverIds.length
      ? await this.db.user.findMany({ where: { id: { in: approverIds } }, select: { id: true, name: true } })
      : [];
    const nameById = new Map(users.map(u => [u.id, u.name]));
    return rows.map(r => ({ ...r, approverName: nameById.get(r.approverId) ?? '' }));
  }

  /** Statistics */
  @Get('stats')
  async stats() {
    const [leaves, prs, docs, expenses, agencies] = await Promise.all([
      this.db.leaveRequest.count({ where: { status: 'pending' } }),
      this.db.purchaseRequest.count({ where: { status: 'waiting_approval' } }),
      this.db.documentRecord.count({ where: { status: 'pending_approval' } }),
      this.db.expenseReport.count({ where: { status: 'pending' } }),
      this.db.agency.count({ where: { approvalStatus: 'pending' } }),
    ]);
    return { leave: leaves, pr: prs, document: docs, expense: expenses, agency: agencies, total: leaves + prs + docs + expenses + agencies };
  }
}
