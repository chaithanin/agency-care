import { BadRequestException, Controller, ForbiddenException, Get, Post, Patch, Body, Param, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { MessagingService } from '../notification/messaging.service';
import { NotificationService } from '../notification/notification.service';
import { ExpensesService, type ExpenseActor } from '../expenses/expenses.service';
import { EXPENSE_MANAGER_ROLES } from '../expenses/expenses.rules';
import { can, effectiveRole } from '../common/role-access';
import { canDecideRequest, canSeeRequest } from './approval-request.rules';
import { ApprovalRequestService } from './approval-request.service';
import { AgencyService } from '../agency/agency.service';
import { AGENCY_APPROVER_ROLES, AGENCY_AWAITING_APPROVAL } from '../agency/agency-approval.rules';
import { LeaveService } from '../leave/leave.service';
import { canApproveLeave, LEAVE_REQUESTER, mayDecideLeave, requesterOf } from '../leave/leave-approval.rules';
import { PrService } from '../pr/pr.service';
import { canApprovePr, prDecisionRefusal } from '../pr/pr-workflow';
import { DocsService } from '../docs/docs.service';
import { DOC_APPROVER_ROLES, DOC_REJECTED_STATUS } from '../docs/docs-approval.rules';

interface ReqUser { user: { id: string; activeRole?: string; role?: string; employeeId?: string; additionalRoles?: string[] } }

/**
 * Who may decide each kind of item in the Approval Center - the rule of the module's own page, so
 * the Center is another door into the same decision, not a second rule (2026-11-28). The queue
 * shows an item only to somebody who may decide it, and the action checks again. Before, the
 * action checked no role at all for leave, PR and document: any signed-in account could approve.
 */
export function decides(user: ReqUser['user'], module: string): boolean {
  switch (module) {
    case 'leave': return canApproveLeave(user); // the top tier, any role held (owner, 2026-12-01)
    case 'pr': return canApprovePr(user);
    case 'document': return (DOC_APPROVER_ROLES as readonly string[]).includes(effectiveRole(user));
    // the Expenses page's own roles (a manager included - a manager's claim goes to another manager,
    // owner 2026-12-01); which claims each may decide is ExpensesService's rule, item by item
    case 'expense': return can(user, EXPENSE_MANAGER_ROLES);
    case 'agency': return can(user, AGENCY_APPROVER_ROLES);
    default: return false;
  }
}

/**
 * The person deciding an expense here: the more privileged of their two roles for "approves expenses
 * at all", for the same reason as the queue, and every role they hold for who over whom.
 */
const expenseActor = (u: ReqUser['user']): ExpenseActor => ({
  userId: u.id, role: effectiveRole(u), employeeId: u.employeeId,
  activeRole: u.activeRole ?? null, additionalRoles: u.additionalRoles ?? [],
});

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
    // the general request's own service: create and decide live there, because the Management task
    // it opens is a second door to the same decision (owner, 2026-11-30)
    private readonly requests: ApprovalRequestService,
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
      // Only the leave this person may decide: never their own - a manager's leave is for another
      // manager (owner, 2026-12-01). The leave's own rule, per row; the requester's login and roles
      // are read for it and not handed to the page.
      const leaves = await this.db.leaveRequest.findMany({
        where: { status: 'pending' },
        include: { employee: { select: { id: true, name: true, code: true, ...LEAVE_REQUESTER } } },
        orderBy: { createdAt: 'asc' },
        take: 50,
      });
      results.push(...leaves
        .filter(l => mayDecideLeave(req.user, requesterOf(l)))
        .map(({ employee: { userId: _u, user: _r, ...employee }, ...l }) => ({ ...l, employee, canDecide: true, _module: 'leave', _label: `Leave: ${employee.name}` })));
    }

    if (wants('pr')) {
      const prs = await this.db.purchaseRequest.findMany({
        where: { status: 'waiting_approval', createdById: { not: req.user.id } },
        // the raiser's roles too: the rank rule reads them (2026-12-01); they are not sent on
        include: { createdBy: { select: { id: true, name: true, role: true, activeRole: true, additionalRoles: true } } },
        orderBy: { createdAt: 'asc' },
        take: 50,
      });
      // Only the PRs this person may decide - the PR page's own rule (prDecisionRefusal): never their
      // own, a closer only for people below a closer, a manager's PR for another manager (2026-12-01).
      results.push(...prs
        .filter(p => prDecisionRefusal(req.user, p.createdBy ?? { id: p.createdById }, 'approved') === null)
        .map(({ createdBy, ...p }) => ({
          ...p, createdBy: createdBy && { id: createdBy.id, name: createdBy.name }, _module: 'pr', _label: `PR: ${p.title}`,
        })));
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
      // only the claims this person may decide - never their own, never one above their rank, never
      // one named to somebody else who may decide it (owner, 2026-12-01)
      const mayDecide = expenses.length ? await this.expenses.decidableIds(expenseActor(req.user), expenses) : new Set<string>();
      results.push(...expenses.filter(e => mayDecide.has(e.id))
        .map(e => ({ ...e, _module: 'expense', _label: `Expense: ${e.employee.name} ฿${e.amount}` })));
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
      const tasks = (await this.requests?.tasksOf(reqs.map(r => r.id)).catch(() => null)) ?? new Map();
      results.push(...reqs.map(r => ({
        ...r, _module: 'request', _label: `Request: ${r.title}`,
        // a USER id - the requester is a login, not a staff record
        createdBy: { id: r.requesterId, name: nameById.get(r.requesterId) ?? '' },
        tagged: (r.ccUserIds ?? []).map((id: string) => ({ id, name: nameById.get(id) ?? '' })),
        // the Management task it opened (owner, 2026-11-30)
        linkedTask: tasks.get(r.id) ?? null,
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

    // Leave, PR and document decide through their own services: the same rule, the same checks
    // (a leave must still be pending, a PR rejection needs a reason, a document must be at a step
    // that allows it) and the same record and notifications as their own pages (2026-11-28).
    if (module === 'leave' || module === 'pr' || module === 'document') {
      if (!decides(req.user, module)) throw new ForbiddenException(`You may not decide this ${module === 'pr' ? 'PR' : module}`);
      if (action !== 'approve' && action !== 'reject') throw new BadRequestException('action must be approve or reject');
      const approve = action === 'approve';
      // the person, not just the id: the leave's rule grades their roles and whose leave it is
      if (module === 'leave') return approve ? this.leave.approve(id, req.user) : this.leave.reject(id, req.user, note);
      if (module === 'pr') {
        return this.prs.changeStatus(id, userId, req.user.activeRole ?? req.user.role ?? '', approve ? 'approved' : 'rejected', note, req.user);
      }
      return this.docs.changeStatus(id, userId, effectiveRole(req.user), approve ? 'approved' : DOC_REJECTED_STATUS, note);
    }
    if (module === 'expense') {
      // Through the expenses service, so a decision made here notifies the person who raised it and
      // follows the same rules as the Expenses page (owner, 2026-10-02).
      return this.expenses.decide(expenseActor(req.user), id, action, note);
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
      // Only the approver decides - through the request's own service, which the Management task it
      // opened also uses, so a decision is the same decision from either door. Refused as a 403 now,
      // not a 200 carrying an error the page read as success.
      return this.requests.decide(req.user, id, action, note, 'approval_center');
    }

    return { error: 'Unknown module' };
  }

  /** สร้างคำขออนุมัติ + tag ผู้อนุมัติ — ทุก role สร้างได้. Also opens its Management task (2026-11-30). */
  @Post('requests')
  createRequest(@Req() req: ReqUser, @Body() body: { title: string; detail?: string; category?: string; approverId: string; ccUserIds?: unknown; attachments?: any[] }) {
    return this.requests.create(req.user, body);
  }

  /** Display names for a set of logins. */
  private async userNames(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();
    const users = await this.db.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }).catch(() => []);
    return new Map(users.map(u => [u.id, u.name]));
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
    const tasks = (await this.requests?.tasksOf(rows.map(r => r.id)).catch(() => null)) ?? new Map();
    return rows
      .filter(r => canSeeRequest(req.user.id, r))
      .map(r => ({
        ...r,
        mine: r.requesterId === req.user.id ? 'requester' : 'tagged',
        requesterName: names.get(r.requesterId) ?? '',
        approverName: names.get(r.approverId) ?? '',
        tagged: (r.ccUserIds ?? []).map((id: string) => ({ id, name: names.get(id) ?? '' })),
        linkedTask: tasks.get(r.id) ?? null,
        canDecide: r.status === 'pending' && canDecideRequest(req.user.id, r),
      }));
  }

  /** One request, for the people on it - where the link on its Management task lands. */
  @Get('requests/:id')
  requestDetail(@Req() req: ReqUser, @Param('id') id: string) {
    return this.requests.detail(req.user, id);
  }

  /** Open the Management task for an older request that has none (nothing is backfilled). */
  @Post('requests/:id/task')
  createRequestTask(@Req() req: ReqUser, @Param('id') id: string) {
    return this.requests.createTaskFor(req.user, id);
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
