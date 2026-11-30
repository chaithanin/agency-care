import { BadRequestException, Controller, ForbiddenException, Get, Optional, Post, Patch, Body, Param, Query, Req, UseGuards } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { JwtAuthGuard } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { MessagingService } from '../notification/messaging.service';
import { NotificationService } from '../notification/notification.service';
import { ExpensesService } from '../expenses/expenses.service';
import { can, effectiveRole } from '../common/role-access';
import { APPROVER_ROLES } from './approvals.rules';
import { canSeeRequest, cleanTagged } from './approval-request.rules';
import { AgencyService } from '../agency/agency.service';
import { AGENCY_APPROVER_ROLES, AGENCY_AWAITING_APPROVAL } from '../agency/agency-approval.rules';
import { LeaveService } from '../leave/leave.service';
import { LEAVE_APPROVER_ROLES } from '../leave/leave-approval.rules';
import { PrService } from '../pr/pr.service';
import { canApprovePr } from '../pr/pr-workflow';
import { DocsService } from '../docs/docs.service';
import { DOC_APPROVER_ROLES, DOC_REJECTED_STATUS } from '../docs/docs-approval.rules';

const APP_URL = () => process.env.APP_URL ?? 'https://agency.chaithanin.com';

interface ReqUser { user: { id: string; activeRole?: string; role?: string; employeeId?: string; additionalRoles?: string[] } }

/**
 * Who may decide each kind of item in the Approval Center - the rule of the module's own page, so
 * the Center is another door into the same decision, not a second rule (2026-11-28). The queue
 * shows an item only to somebody who may decide it, and the action checks again. Before, the
 * action checked no role at all for leave, PR and document: any signed-in account could approve.
 */
export function decides(user: ReqUser['user'], module: string): boolean {
  switch (module) {
    case 'leave': return can(user, LEAVE_APPROVER_ROLES);
    case 'pr': return canApprovePr(user);
    case 'document': return (DOC_APPROVER_ROLES as readonly string[]).includes(effectiveRole(user));
    case 'expense': return can(user, APPROVER_ROLES); // ExpensesService.decide applies its own rules too
    case 'agency': return can(user, AGENCY_APPROVER_ROLES);
    default: return false;
  }
}

@Controller('approvals')
@UseGuards(JwtAuthGuard)
export class ApprovalsController {
  constructor(
    private readonly db: PrismaService,
    private readonly messaging: MessagingService,
    private readonly notif: NotificationService,
    private readonly expenses: ExpensesService,
    private readonly agencies: AgencyService,
    private readonly leave: LeaveService,
    private readonly prs: PrService,
    private readonly docs: DocsService,
    // Optional and last: tests build this controller positionally without it. Leave, PR, expense
    // and agency decisions are audited by their own services; the custom requests below live here,
    // so they are audited here - for the History drawer on Approvals (owner, 2026-11-30).
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** Unified queue — returns all pending items across all modules */
  @Get('queue')
  async queue(@Req() req: ReqUser, @Query('module') module?: string) {
    /**
     * Either role approves. This read the SWITCHED role first, so an administrator whose
     * `activeRole` said sales — which is every account made before creation started setting it —
     * was handed an empty queue with nothing on screen to explain why (owner, 2026-10-22).
     */
    // A request addressed to somebody is theirs to decide whatever their role (2026-11-18). The
    // dialog offers managers as approvers, and a manager is not in APPROVER_ROLES - so a request
    // sent to a manager waited in a queue the manager was shown as empty.
    const wants = (m: string) => (!module || module === m) && decides(req.user, m);
    if (module && module !== 'request' && !decides(req.user, module)) return { items: [], total: 0 };

    const results: unknown[] = [];

    if (wants('leave')) {
      const leaves = await this.db.leaveRequest.findMany({
        where: { status: 'pending' },
        include: { employee: { select: { id: true, name: true, code: true } } },
        orderBy: { createdAt: 'asc' },
        take: 50,
      });
      results.push(...leaves.map(l => ({ ...l, _module: 'leave', _label: `Leave: ${l.employee.name}` })));
    }

    if (wants('pr')) {
      const prs = await this.db.purchaseRequest.findMany({
        where: { status: 'waiting_approval' },
        include: { createdBy: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'asc' },
        take: 50,
      });
      results.push(...prs.map(p => ({ ...p, _module: 'pr', _label: `PR: ${p.title}` })));
    }

    if (wants('document')) {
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

    if (wants('expense')) {
      const expenses = await this.db.expenseReport.findMany({
        where: { status: 'pending' },
        include: { employee: { select: { id: true, name: true, code: true } } },
        orderBy: { createdAt: 'asc' },
        take: 50,
      });
      results.push(...expenses.map(e => ({ ...e, _module: 'expense', _label: `Expense: ${e.employee.name} ฿${e.amount}` })));
    }

    if (wants('agency')) {
      const agencies = await this.db.agency.findMany({
        where: { approvalStatus: AGENCY_AWAITING_APPROVAL },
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
      const nameById = await this.userNames(reqs.flatMap(r => [r.requesterId, ...(r.ccUserIds ?? [])]));
      results.push(...reqs.map(r => ({
        ...r, _module: 'request', _label: `Request: ${r.title}`,
        // a USER id - the requester is a login, not a staff record
        createdBy: { id: r.requesterId, name: nameById.get(r.requesterId) ?? '' },
        tagged: (r.ccUserIds ?? []).map((id: string) => ({ id, name: nameById.get(id) ?? '' })),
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

    // Leave, PR and document decide through their own services: the same rule, the same checks
    // (a leave must still be pending, a PR rejection needs a reason, a document must be at a step
    // that allows it) and the same record and notifications as their own pages (2026-11-28).
    if (module === 'leave' || module === 'pr' || module === 'document') {
      if (!decides(req.user, module)) throw new ForbiddenException(`You may not decide this ${module === 'pr' ? 'PR' : module}`);
      if (action !== 'approve' && action !== 'reject') throw new BadRequestException('action must be approve or reject');
      const approve = action === 'approve';
      if (module === 'leave') return approve ? this.leave.approve(id, userId) : this.leave.reject(id, userId, note);
      if (module === 'pr') {
        return this.prs.changeStatus(id, userId, req.user.activeRole ?? req.user.role ?? '', approve ? 'approved' : 'rejected', note, req.user);
      }
      return this.docs.changeStatus(id, userId, effectiveRole(req.user), approve ? 'approved' : DOC_REJECTED_STATUS, note);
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
      // Through AgencyService, so a decision made here is the one the Agency Approvals page makes:
      // audited, onboarding started, the agency welcomed - and a rejection sends it back to draft.
      if (!decides(req.user, 'agency')) throw new ForbiddenException('Only an administrator decides on a new agency');
      if (action === 'approve') return this.agencies.approveAgency(id, userId);
      if (action === 'reject') return this.agencies.rejectAgency(id, userId, note);
      throw new BadRequestException('action must be approve or reject');
    }
    if (module === 'request') {
      // เฉพาะผู้อนุมัติที่ถูก tag เท่านั้นที่ตัดสินได้
      const r = await this.db.approvalRequest.findUnique({ where: { id } });
      if (!r || r.approverId !== userId) return { error: 'Not your request to approve' };
      const decided = await this.db.approvalRequest.update({
        where: { id },
        data: { status: action === 'approve' ? 'approved' : 'rejected', decisionNote: note ?? null, decidedAt: now },
      });
      void this.audit?.log(userId, action === 'approve' ? 'approve' : 'update', 'approval_request', id, {
        after: { title: r.title }, ...(action === 'reject' ? { note: 'rejected', reason: note ?? null } : {}),
      });
      // The requester and everybody tagged hear the outcome - being told is what tagging is for.
      const outcome = action === 'approve' ? 'Approved' : 'Rejected';
      for (const who of [r.requesterId, ...(r.ccUserIds ?? [])]) {
        await this.tell('approval_request_decided', who, `${outcome}: ${r.title}`,
          note?.trim() ? `Note: ${note.trim()}` : `The request was ${outcome.toLowerCase()}.`);
      }
      return decided;
    }

    return { error: 'Unknown module' };
  }

  /** สร้างคำขออนุมัติ + tag ผู้อนุมัติ — ทุก role สร้างได้ */
  @Post('requests')
  async createRequest(@Req() req: ReqUser, @Body() body: { title: string; detail?: string; category?: string; approverId: string; ccUserIds?: unknown; attachments?: any[] }) {
    if (!body.title?.trim() || !body.approverId) throw new BadRequestException('A title and an approver are required');
    // Tagged people (2026-11-18): told about the request now and told its outcome later. Only
    // people who can sign in - a tag on an account that cannot would notify nobody, silently.
    const asked = cleanTagged(body.ccUserIds, { requesterId: req.user.id, approverId: body.approverId });
    const live = asked.length
      ? await this.db.user.findMany({ where: { id: { in: asked }, isActive: true }, select: { id: true } })
      : [];
    const liveIds = new Set(live.map(u => u.id));
    const ccUserIds = asked.filter(id => liveIds.has(id));
    const created = await this.db.approvalRequest.create({
      data: {
        title: body.title.trim(), detail: body.detail ?? null, category: body.category ?? null,
        requesterId: req.user.id, approverId: body.approverId, ccUserIds,
        attachments: (body.attachments ?? []) as never,
      },
    });
    void this.audit?.log(req.user.id, 'create', 'approval_request', created.id, { after: { title: created.title } });
    // แจ้งผู้อนุมัติ + ลิงก์เข้า queue ของเขา
    const emp = await this.db.employee.findFirst({ where: { userId: body.approverId }, select: { id: true } }).catch(() => null);
    if (emp) {
      await this.messaging.notifyEmployeeFor('approval_requested', emp.id,
        `📋 New approval request\n${body.title}\nPlease review and approve\n👉 ${process.env.APP_URL ?? 'https://agency.chaithanin.com'}/approvals`).catch(() => {});
    }
    await this.notif.createInAppFor('approval_requested', body.approverId, '📋 New Approval Request', body.title, 'approval', '/approvals').catch(() => {});
    const requester = (await this.userNames([req.user.id])).get(req.user.id) || 'Someone';
    for (const who of ccUserIds) {
      await this.tell('approval_tagged', who, `🏷️ ${requester} tagged you on a request`, created.title);
    }
    return created;
  }

  /** Display names for a set of logins. */
  private async userNames(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();
    const users = await this.db.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }).catch(() => []);
    return new Map(users.map(u => [u.id, u.name]));
  }

  /**
   * One person told about a request: in the app, and on LINE when they have a staff record to
   * reach them by. Never fatal - the request is saved whatever a channel does.
   */
  private async tell(key: string, userId: string, title: string, body: string) {
    const link = '/approvals?view=mine';
    const emp = await this.db.employee.findFirst({ where: { userId }, select: { id: true } }).catch(() => null);
    if (emp) await this.messaging.notifyEmployeeFor(key, emp.id, `${title}\n${body}\n👉 ${APP_URL()}${link}`).catch(() => {});
    await this.notif.createInAppFor(key, userId, title, body, 'approval', link).catch(() => {});
  }

  /** คำขอที่ฉันสร้าง — ติดตามสถานะ */
  @Get('requests/mine')
  async myRequests(@Req() req: ReqUser) {
    // Requests I wrote, and requests I was tagged on (2026-11-18) - the tag's notification links here.
    const rows = await this.db.approvalRequest.findMany({
      where: { OR: [{ requesterId: req.user.id }, { ccUserIds: { has: req.user.id } }] },
      orderBy: { createdAt: 'desc' }, take: 100,
    }).catch(() => [] as any[]);
    const names = await this.userNames(rows.flatMap(r => [r.requesterId, r.approverId, ...(r.ccUserIds ?? [])]));
    return rows
      .filter(r => canSeeRequest(req.user.id, r))
      .map(r => ({
        ...r,
        mine: r.requesterId === req.user.id ? 'requester' : 'tagged',
        requesterName: names.get(r.requesterId) ?? '',
        approverName: names.get(r.approverId) ?? '',
        tagged: (r.ccUserIds ?? []).map((id: string) => ({ id, name: names.get(id) ?? '' })),
      }));
  }

  /** Statistics */
  @Get('stats')
  async stats() {
    const [leaves, prs, docs, expenses, agencies] = await Promise.all([
      this.db.leaveRequest.count({ where: { status: 'pending' } }),
      this.db.purchaseRequest.count({ where: { status: 'waiting_approval' } }),
      this.db.documentRecord.count({ where: { status: 'pending_approval' } }),
      this.db.expenseReport.count({ where: { status: 'pending' } }),
      this.db.agency.count({ where: { approvalStatus: AGENCY_AWAITING_APPROVAL } }),
    ]);
    return { leave: leaves, pr: prs, document: docs, expense: expenses, agency: agencies, total: leaves + prs + docs + expenses + agencies };
  }
}
