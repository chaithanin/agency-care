import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationService } from '../notification/notification.service';
import { MessagingService } from '../notification/messaging.service';
import { LineService } from '../notification/line.service';
import { RequestUser } from '../common/current-user.decorator';

const APP_URL = process.env.APP_URL ?? 'https://agency.chaithanin.com';

export const HELP_CATEGORIES = [
  'closing_assistance', 'agency_support', 'customer_issue', 'booking', 'contract', 'document',
  'pricing_approval', 'promotion', 'technical_problem', 'payment', 'complaint', 'other',
] as const;
export const HELP_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export const HELP_STATUSES = ['pending', 'accepted', 'in_progress', 'waiting', 'completed', 'cancelled', 'rejected'] as const;

// SLA response time per priority (minutes)
const SLA_MINUTES: Record<string, number> = { low: 24 * 60, normal: 8 * 60, high: 2 * 60, urgent: 30 };
const PRIORITY_COLOR: Record<string, string> = { low: '#6B7280', normal: '#0369A1', high: '#F59E0B', urgent: '#EF4444' };

interface CreateDto {
  category: string; priority?: string;
  recipientType: 'role' | 'team' | 'user';
  recipientRole?: string; recipientTeamId?: string; recipientUserId?: string;
  subject: string; description?: string;
  attachments?: { path: string; name: string; type?: string; size?: number }[];
  agencyId?: string; customerLeadId?: string; appointmentId?: string; visitPlanId?: string; bookingId?: string;
}

// เก็บเฉพาะ field ที่คาดไว้ + จำกัดจำนวน กัน payload ปลอม
function sanitizeAttachments(list?: { path: string; name: string; type?: string; size?: number }[]) {
  if (!Array.isArray(list)) return [] as any;
  return list
    .filter((a) => a && typeof a.path === 'string' && a.path.length < 500)
    .slice(0, 20)
    .map((a) => ({ path: a.path, name: String(a.name ?? 'file').slice(0, 200), type: a.type ?? null, size: typeof a.size === 'number' ? a.size : null }));
}

/**
 * #activity-overhaul — who was @tagged in a comment. `provided` are the ids the picker sent; `@Name`
 * written by hand is matched against the user list too (longest name first, case-insensitive, and only
 * at a word boundary so "@Ann" never tags "Annabel"). Pure, so it can be tested without a database.
 */
export function resolveMentions(message: string, users: { id: string; name: string }[], provided: string[] = []): string[] {
  const ids = new Set(provided.filter((id) => users.some((u) => u.id === id)));
  const text = String(message ?? '');
  for (const u of [...users].sort((a, b) => b.name.length - a.name.length)) {
    if (!u.name?.trim()) continue;
    const esc = u.name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`@${esc}(?![\\p{L}\\p{N}])`, 'iu').test(text)) ids.add(u.id);
  }
  return [...ids];
}

/** the subject prefix that marks a help request raised from an activity report */
export const PLAN_MESSAGE_PREFIX = 'Plan message';
export const REPORT_PROBLEM_PREFIX = 'Problem in report';

@Injectable()
export class HelpRequestService {
  private readonly logger = new Logger(HelpRequestService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private realtime: RealtimeGateway,
    private notif: NotificationService,
    private messaging: MessagingService,
    private line: LineService,
  ) {}

  private isHandler(user: RequestUser) {
    const role = user.role ?? user.activeRole ?? '';
    return ['closer', 'manager', 'admin', 'super_admin'].includes(role);
  }
  private isManager(user: RequestUser) {
    const role = user.role ?? user.activeRole ?? '';
    return ['manager', 'admin', 'super_admin'].includes(role);
  }

  /** ผู้รับ (User ids) จาก role / team / user */
  private async resolveRecipients(dto: { recipientType: string; recipientRole?: string | null; recipientTeamId?: string | null; recipientUserId?: string | null }) {
    if (dto.recipientType === 'user' && dto.recipientUserId) return [dto.recipientUserId];

    if (dto.recipientType === 'team' && dto.recipientTeamId) {
      const [team, members] = await Promise.all([
        this.prisma.team.findUnique({ where: { id: dto.recipientTeamId }, select: { leaderId: true } }),
        this.prisma.employee.findMany({ where: { teamId: dto.recipientTeamId, isActive: true }, select: { userId: true } }),
      ]);
      const ids = members.map((m) => m.userId).filter(Boolean) as string[];
      if (team?.leaderId) {
        const leader = await this.prisma.employee.findUnique({ where: { id: team.leaderId }, select: { userId: true } });
        if (leader?.userId) ids.push(leader.userId);
      }
      return [...new Set(ids)];
    }

    if (dto.recipientType === 'role' && dto.recipientRole) {
      const r = dto.recipientRole;
      // match either a User.role or an Employee.position (e.g. agency_support)
      const [byUserRole, byPosition] = await Promise.all([
        this.prisma.user.findMany({ where: { role: r as never, isActive: true }, select: { id: true } }).catch(() => []),
        this.prisma.employee.findMany({ where: { position: r as never, isActive: true }, select: { userId: true } }).catch(() => []),
      ]);
      return [...new Set([...byUserRole.map((u) => u.id), ...byPosition.map((e) => e.userId).filter(Boolean) as string[]])];
    }
    return [];
  }

  private async notifyUsers(userIds: string[], title: string, body: string, link: string, bubble?: object) {
    for (const uid of userIds) {
      // web / in-app (+ browser push)
      await this.notif.createInApp(uid, title, body, 'help_request', link).catch(() => {});
      // messaging channels (LINE card + text fallback)
      const emp = await this.prisma.employee.findFirst({ where: { userId: uid }, select: { id: true } }).catch(() => null);
      if (emp) {
        if (bubble) await this.messaging.notifyEmployeeCard(emp.id, title, bubble, `${title}\n${body}\n👉 ${APP_URL}${link}`).catch(() => {});
        else await this.messaging.notifyEmployee(emp.id, `${title}\n${body}\n👉 ${APP_URL}${link}`).catch(() => {});
      }
    }
  }

  private async nextNo() {
    const n = await this.prisma.helpRequest.count();
    return `HR-${String(n + 1).padStart(5, '0')}`;
  }

  // ── create ────────────────────────────────────────────────────────────────
  async create(user: RequestUser, dto: CreateDto) {
    if (!dto.subject?.trim()) throw new BadRequestException('Subject is required');
    if (!HELP_CATEGORIES.includes(dto.category as never)) throw new BadRequestException('Invalid category');
    const priority = HELP_PRIORITIES.includes((dto.priority ?? '') as never) ? dto.priority! : 'normal';
    if (!['role', 'team', 'user'].includes(dto.recipientType)) throw new BadRequestException('Invalid recipientType');

    const recipients = await this.resolveRecipients(dto);
    if (!recipients.length) throw new BadRequestException('No recipients found for the selection');

    const slaDueAt = new Date(Date.now() + SLA_MINUTES[priority] * 60000);
    const req = await this.prisma.helpRequest.create({
      data: {
        requestNo: await this.nextNo(),
        requesterId: user.id,
        category: dto.category,
        priority,
        recipientType: dto.recipientType,
        recipientRole: dto.recipientRole ?? null,
        recipientTeamId: dto.recipientTeamId ?? null,
        recipientUserId: dto.recipientUserId ?? null,
        subject: dto.subject.trim(),
        description: dto.description ?? null,
        attachments: sanitizeAttachments(dto.attachments),
        agencyId: dto.agencyId ?? null,
        customerLeadId: dto.customerLeadId ?? null,
        appointmentId: dto.appointmentId ?? null,
        visitPlanId: dto.visitPlanId ?? null,
        bookingId: dto.bookingId ?? null,
        slaDueAt,
      },
    });
    await this.addEvent(req.id, user.id, 'created', `${user.name} requested help`);
    void this.audit.log(user.id, 'create', 'help_request', req.id, { after: { subject: req.subject, priority, category: dto.category } });

    const agency = req.agencyId ? await this.prisma.agency.findUnique({ where: { id: req.agencyId }, select: { name: true } }).catch(() => null) : null;
    const bubble = this.line.buildCard({
      title: '🆘 New Help Request',
      headerColor: PRIORITY_COLOR[priority],
      heading: req.subject,
      subheading: req.description ?? undefined,
      rows: [
        { label: '👤 From', value: user.name, color: '#374151' },
        ...(agency ? [{ label: '🏢 Agency', value: agency.name, color: '#374151' }] : []),
        { label: '⚡ Priority', value: priority.toUpperCase(), color: PRIORITY_COLOR[priority] },
        { label: '🏷️ Category', value: this.label(req.category), color: '#374151' },
        { label: '⏱️ Respond within', value: this.slaText(priority), color: '#6B7280' },
      ],
      buttonLabel: '👉 Accept / View',
      url: `${APP_URL}/help-requests?id=${req.id}`,
    });
    await this.notifyUsers(
      recipients,
      `🆘 New Help Request — ${priority.toUpperCase()}`,
      `From ${user.name}${agency ? ` · ${agency.name}` : ''}: ${req.subject}`,
      `/help-requests?id=${req.id}`,
      bubble,
    );
    this.realtime.emitChange('help_requests', { id: req.id });
    return req;
  }

  private async wasMentioned(requestId: string, userId: string) {
    const hit = await this.prisma.helpRequestEvent.findFirst({ where: { requestId, mentionedUserIds: { has: userId } }, select: { id: true } }).catch(() => null);
    return !!hit;
  }

  /** The manager has answered (accepted / replied / completed / rejected): the waiting task is done. */
  private async answerTasks(helpRequestId: string, byUserId: string) {
    const res = await this.prisma.task.updateMany({
      where: { helpRequestId, status: { in: ['pending', 'in_progress', 'waiting', 'overdue'] as never } },
      data: { status: 'done' as never, doneAt: new Date() },
    }).catch(() => null);
    if (res?.count) this.realtime.emitChange('tasks', { helpRequestId, by: byUserId });
  }

  /**
   * #activity-overhaul — "Problem / help needed" written in an activity report. Raises ONE help request
   * to the managers (they are notified in-app with the usual alert sound, and on LINE like any help
   * request) and ONE pending Task for them that stays pending until a manager answers in the thread.
   * Re-saving the report with changed text updates that same request; it never stacks a second one.
   */
  async raiseFromReport(user: RequestUser, p: { planId: string; agencyId: string | null; agencyName: string; kindLabel: string; problem: string }) {
    const problem = p.problem.trim();
    if (!problem) return null;
    const subject = `${REPORT_PROBLEM_PREFIX}: ${p.kindLabel} — ${p.agencyName}`.slice(0, 180);
    const open = await this.prisma.helpRequest.findFirst({
      where: { visitPlanId: p.planId, subject: { startsWith: REPORT_PROBLEM_PREFIX }, status: { notIn: ['completed', 'cancelled', 'rejected'] } },
    });
    if (open) {
      if ((open.description ?? '') !== problem) {
        await this.prisma.helpRequest.update({ where: { id: open.id }, data: { description: problem } });
        await this.addEvent(open.id, user.id, 'comment', `${user.name} updated the report: ${problem}`);
        const recipients = await this.resolveRecipients({ recipientType: 'role', recipientRole: 'manager' });
        await this.notifyUsers(recipients, '🆘 Help request updated', `${p.agencyName}: ${problem}`, `/help-requests?id=${open.id}`);
      }
      return { helpRequestId: open.id, created: false };
    }

    const req = await this.create(user, {
      category: 'other', priority: 'high', recipientType: 'role', recipientRole: 'manager',
      subject, description: problem, agencyId: p.agencyId ?? undefined, visitPlanId: p.planId,
    });

    // the manager's task — pending until someone answers
    const managerUserIds = await this.resolveRecipients({ recipientType: 'role', recipientRole: 'manager' });
    const managerEmps = managerUserIds.length
      ? await this.prisma.employee.findMany({ where: { userId: { in: managerUserIds }, isActive: true }, select: { id: true } })
      : [];
    const requesterEmp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
    if (managerEmps.length) {
      await this.prisma.task.create({
        data: {
          title: `🆘 Help needed — ${p.agencyName}`.slice(0, 180),
          description: `${p.kindLabel}\n${problem}\n\nReply in the thread: ${APP_URL}/help-requests?id=${req.id}`,
          priority: 'high', status: 'pending', tag: 'help_request',
          assignedToId: managerEmps[0].id, assigneeIds: managerEmps.map((e) => e.id),
          agencyId: p.agencyId ?? undefined, visitPlanId: p.planId, helpRequestId: req.id,
          createdById: requesterEmp?.id, dueDate: new Date(new Date().toISOString().slice(0, 10)),
        } as never,
      }).catch((e) => this.logger.error(`help task failed: ${(e as Error).message}`));
      this.realtime.emitChange('tasks', { helpRequestId: req.id });
    }
    return { helpRequestId: req.id, created: true };
  }

  // ── #activity-overhaul — manager ↔ seller thread on one plan (same thread / task / bell as help requests) ──
  /** One pending task for the seller; stays pending until the seller answers in the thread. */
  private async openPlanTask(req: { id: string; recipientUserId: string | null; agencyId: string | null; visitPlanId: string | null; requesterId: string }, text: string) {
    if (!req.recipientUserId) return;
    const emp = await this.prisma.employee.findFirst({ where: { userId: req.recipientUserId }, select: { id: true } });
    if (!emp) return;
    const open = await this.prisma.task.findFirst({ where: { helpRequestId: req.id, status: { in: ['pending', 'in_progress', 'waiting', 'overdue'] as never } }, select: { id: true } });
    if (open) return;
    const creator = await this.prisma.employee.findFirst({ where: { userId: req.requesterId }, select: { id: true } });
    await this.prisma.task.create({
      data: {
        title: `💬 Answer needed — plan message`.slice(0, 180),
        description: `${text}\n\nReply in the thread: ${APP_URL}/help-requests?id=${req.id}`,
        priority: 'high', status: 'pending', tag: 'plan_message',
        assignedToId: emp.id, assigneeIds: [emp.id],
        agencyId: req.agencyId ?? undefined, visitPlanId: req.visitPlanId ?? undefined, helpRequestId: req.id,
        createdById: creator?.id, dueDate: new Date(new Date().toISOString().slice(0, 10)),
      } as never,
    }).catch((e) => this.logger.error(`plan task failed: ${(e as Error).message}`));
    this.realtime.emitChange('tasks', { helpRequestId: req.id });
  }

  /** Manager writes to the seller of a plan. Reuses the plan's open thread, otherwise starts one. */
  async sendPlanMessage(user: RequestUser, planId: string, message: string, mentionedIds: string[] = []) {
    if (!this.isHandler(user)) throw new ForbiddenException('Only a manager or closer can send a plan message');
    if (!message?.trim()) throw new BadRequestException('A message is required');
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id: planId }, select: { id: true, agencyId: true, agency: { select: { name: true } }, employee: { select: { userId: true } } },
    });
    if (!plan) throw new NotFoundException('Plan not found');
    const sellerUserId = plan.employee?.userId;
    if (!sellerUserId) throw new BadRequestException('This plan has no seller user to message');
    let req = await this.prisma.helpRequest.findFirst({
      where: { visitPlanId: planId, subject: { startsWith: PLAN_MESSAGE_PREFIX }, status: { notIn: ['cancelled', 'rejected'] } }, orderBy: { createdAt: 'desc' },
    });
    if (!req) {
      req = await this.prisma.helpRequest.create({
        data: {
          requestNo: await this.nextNo(), requesterId: user.id, category: 'other', priority: 'high',
          recipientType: 'user', recipientUserId: sellerUserId,
          subject: `${PLAN_MESSAGE_PREFIX}: ${plan.agency?.name ?? ''}`.slice(0, 180), description: message.trim(),
          agencyId: plan.agencyId, visitPlanId: planId, slaDueAt: new Date(Date.now() + SLA_MINUTES.high * 60000),
        },
      });
      await this.addEvent(req.id, user.id, 'created', `${user.name}: ${message.trim()}`);
      const everyone = await this.prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true } }).catch(() => []);
      const tagged = resolveMentions(message, everyone, mentionedIds).filter((x) => x !== user.id);
      if (tagged.length) await this.prisma.helpRequestEvent.updateMany({ where: { requestId: req.id, type: 'created' }, data: { mentionedUserIds: tagged } }).catch(() => null);
      await this.notifyUsers([sellerUserId], '💬 Message from your manager — answer needed', `${plan.agency?.name ?? ''}: ${message.trim()}`, `/help-requests?id=${req.id}`);
      if (tagged.length) await this.notifyUsers(tagged.filter((t) => t !== sellerUserId), `🏷️ ${user.name} tagged you`, `${req.subject}: ${message.trim()}`, `/help-requests?id=${req.id}`);
      await this.openPlanTask(req, message.trim());
      this.realtime.emitChange('help_requests', { id: req.id });
    } else {
      await this.comment(user, req.id, message, mentionedIds);
      await this.notifyUsers([sellerUserId], '💬 Message from your manager — answer needed', `${plan.agency?.name ?? ''}: ${message.trim()}`, `/help-requests?id=${req.id}`);
    }
    return { helpRequestId: req.id };
  }

  /** planId → { id, state } for the Action Plan list badge (pending until the seller answers). */
  async planThreads(user: RequestUser, planIds: string[]) {
    const ids = planIds.filter(Boolean).slice(0, 500);
    if (!ids.length) return {};
    const rows = await this.prisma.helpRequest.findMany({
      where: { visitPlanId: { in: ids }, subject: { startsWith: PLAN_MESSAGE_PREFIX }, ...(this.isHandler(user) ? {} : { recipientUserId: user.id }) },
      select: { id: true, visitPlanId: true, status: true, createdAt: true }, orderBy: { createdAt: 'asc' },
    });
    const pendingTasks = rows.length
      ? await this.prisma.task.findMany({ where: { helpRequestId: { in: rows.map((r) => r.id) }, status: { in: ['pending', 'in_progress', 'waiting', 'overdue'] as never } }, select: { helpRequestId: true } })
      : [];
    const waiting = new Set(pendingTasks.map((t) => t.helpRequestId));
    const out: Record<string, { id: string; state: 'pending' | 'answered' }> = {};
    for (const r of rows) if (r.visitPlanId) out[r.visitPlanId] = { id: r.id, state: waiting.has(r.id) ? 'pending' : 'answered' };
    return out;
  }

  /** Keeps ringing the seller until the plan message is answered (every hour, at most 3 days). */
  @Cron('*/30 * * * *')
  async planMessageReminders() {
    const now = new Date();
    const hourAgo = new Date(now.getTime() - 60 * 60000);
    const limit = new Date(now.getTime() - 3 * 24 * 3600 * 1000);
    const open = await this.prisma.task.findMany({
      where: { tag: 'plan_message', status: { in: ['pending', 'in_progress', 'waiting', 'overdue'] as never }, helpRequestId: { not: null }, createdAt: { gt: limit } },
      select: { helpRequestId: true }, take: 200,
    }).catch(() => []);
    let n = 0;
    for (const t of open) {
      const req = await this.prisma.helpRequest.findUnique({ where: { id: t.helpRequestId! } });
      if (!req || !req.recipientUserId) continue;
      if (req.remindedAt && req.remindedAt > hourAgo) continue;
      await this.notifyUsers([req.recipientUserId], '⏰ Reminder — your manager is waiting for an answer', req.subject, `/help-requests?id=${req.id}`);
      await this.prisma.helpRequest.update({ where: { id: req.id }, data: { remindedAt: now } }).catch(() => null);
      n++;
    }
    return { reminded: n };
  }

  private label(c: string) { return c.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()); }
  private slaText(p: string) { const m = SLA_MINUTES[p]; return m >= 60 ? `${m / 60} hour(s)` : `${m} minutes`; }

  private addEvent(requestId: string, actorId: string | undefined, type: string, message?: string) {
    return this.prisma.helpRequestEvent.create({ data: { requestId, actorId: actorId ?? null, type, message: message ?? null } }).catch(() => null);
  }

  // ── list (role scoped) ────────────────────────────────────────────────────
  async list(user: RequestUser, q: { status?: string; mine?: string; agencyId?: string; limit?: string }) {
    const where: any = {};
    if (q.status) where.status = { in: q.status.split(',') };
    if (q.agencyId) where.agencyId = q.agencyId;

    // Sales see only their own; handlers/managers see all
    if (!this.isHandler(user)) where.OR = [{ requesterId: user.id }, { recipientType: 'user', recipientUserId: user.id }];
    else if (q.mine === 'true') {
      const empTeam = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { teamId: true } }).catch(() => null);
      where.OR = [
        { recipientUserId: user.id },
        { acceptedById: user.id },
        ...(empTeam?.teamId ? [{ recipientTeamId: empTeam.teamId }] : []),
        { recipientType: 'role' },
      ];
    }

    const items = await this.prisma.helpRequest.findMany({
      where, orderBy: [{ createdAt: 'desc' }], take: Math.min(Number(q.limit ?? 100), 200),
    });
    return this.decorate(items);
  }

  private async decorate(items: any[]) {
    const userIds = [...new Set(items.flatMap((i) => [i.requesterId, i.acceptedById, i.recipientUserId]).filter(Boolean) as string[])];
    const agencyIds = [...new Set(items.map((i) => i.agencyId).filter(Boolean) as string[])];
    const [users, agencies] = await Promise.all([
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
    ]);
    const u = new Map(users.map((x) => [x.id, x.name]));
    const a = new Map(agencies.map((x) => [x.id, x.name]));
    return items.map((i) => ({
      ...i,
      requesterName: u.get(i.requesterId) ?? '',
      acceptedByName: i.acceptedById ? u.get(i.acceptedById) ?? '' : null,
      recipientUserName: i.recipientUserId ? u.get(i.recipientUserId) ?? '' : null,
      agencyName: i.agencyId ? a.get(i.agencyId) ?? '' : null,
      overdue: i.slaDueAt ? (['pending'].includes(i.status) && new Date(i.slaDueAt) < new Date()) : false,
    }));
  }

  async get(user: RequestUser, id: string) {
    const req = await this.prisma.helpRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Request not found');
    if (!this.isHandler(user) && req.requesterId !== user.id && req.recipientUserId !== user.id && !(await this.wasMentioned(id, user.id))) throw new ForbiddenException('You can only view your own requests');
    const [decorated] = await this.decorate([req]);
    const events = await this.prisma.helpRequestEvent.findMany({ where: { requestId: id }, orderBy: { createdAt: 'asc' } });
    const actorIds = [...new Set(events.map((e) => e.actorId).filter(Boolean) as string[])];
    const actors = actorIds.length ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } }) : [];
    const am = new Map(actors.map((x) => [x.id, x.name]));
    return { ...decorated, events: events.map((e) => ({ ...e, actorName: e.actorId ? am.get(e.actorId) ?? '' : '' })) };
  }

  /** ยืนยันว่า path เป็นไฟล์แนบของ request นี้จริง + ผู้ใช้มีสิทธิ์เห็น request (กันเดา path) */
  async assertAttachmentBelongs(user: RequestUser, id: string, path: string) {
    const req = await this.prisma.helpRequest.findUnique({ where: { id }, select: { requesterId: true, attachments: true } });
    if (!req) throw new NotFoundException('Request not found');
    if (!this.isHandler(user) && req.requesterId !== user.id) throw new ForbiddenException('You can only view your own requests');
    const files = Array.isArray(req.attachments) ? (req.attachments as any[]) : [];
    if (!files.some((f) => f?.path === path)) throw new NotFoundException('Attachment not found');
  }

  /** แจ้ง Sales เจ้าของคำขอเมื่อสถานะเปลี่ยน */
  private async notifyRequester(req: any, title: string, body: string) {
    await this.notifyUsers([req.requesterId], title, body, `/help-requests?id=${req.id}`);
  }

  // ── accept / reject / status / comment ────────────────────────────────────
  async accept(user: RequestUser, id: string) {
    if (!this.isHandler(user)) throw new ForbiddenException('Only the assignee can accept the task');
    const req = await this.prisma.helpRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Request not found');
    if (req.status !== 'pending') throw new BadRequestException('This request has already been processed');
    const updated = await this.prisma.helpRequest.update({
      where: { id }, data: { status: 'accepted', acceptedById: user.id, acceptedAt: new Date() },
    });
    await this.addEvent(id, user.id, 'accepted', `${user.name} accepted the request`);
    void this.audit.log(user.id, 'update', 'help_request', id, { changes: ['status'], status: 'accepted' });
    await this.answerTasks(id, user.id);
    await this.notifyRequester(updated, '✅ Help Request Accepted', `${user.name} accepted your request: ${req.subject}`);
    this.realtime.emitChange('help_requests', { id });
    return updated;
  }

  async reject(user: RequestUser, id: string, reason?: string) {
    if (!this.isHandler(user)) throw new ForbiddenException('Assignee only');
    const req = await this.prisma.helpRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Request not found');
    if (!reason?.trim()) throw new BadRequestException('Please provide a reason for rejection');
    const updated = await this.prisma.helpRequest.update({
      where: { id }, data: { status: 'rejected', rejectReason: reason.trim() },
    });
    await this.addEvent(id, user.id, 'rejected', `${user.name} rejected: ${reason.trim()}`);
    void this.audit.log(user.id, 'update', 'help_request', id, { changes: ['status'], status: 'rejected', reason });
    await this.notifyRequester(updated, '❌ Help Request Rejected', `${user.name} rejected your request: ${reason.trim()}`);
    this.realtime.emitChange('help_requests', { id });
    return updated;
  }

  async updateStatus(user: RequestUser, id: string, status: string) {
    if (!HELP_STATUSES.includes(status as never)) throw new BadRequestException('Invalid status');
    const req = await this.prisma.helpRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Request not found');
    // requester may cancel own; handlers may move any status
    const canCancel = status === 'cancelled' && req.requesterId === user.id;
    if (!this.isHandler(user) && !canCancel) throw new ForbiddenException('You do not have permission to change the status');
    const updated = await this.prisma.helpRequest.update({
      where: { id },
      data: { status, ...(status === 'completed' ? { completedAt: new Date() } : {}) },
    });
    await this.addEvent(id, user.id, status === 'completed' ? 'completed' : 'status', `${user.name} → ${status}`);
    if (this.isHandler(user) && ['accepted', 'in_progress', 'completed', 'rejected'].includes(status)) await this.answerTasks(id, user.id);
    void this.audit.log(user.id, 'update', 'help_request', id, { changes: ['status'], status });
    if (req.requesterId !== user.id) {
      await this.notifyRequester(updated, status === 'completed' ? '🎉 Help Request Completed' : `🔄 Status: ${status}`, `${req.subject} → ${status}`);
    }
    this.realtime.emitChange('help_requests', { id });
    return updated;
  }

  async comment(user: RequestUser, id: string, message: string, mentionedIds: string[] = []) {
    if (!message?.trim()) throw new BadRequestException('A message is required');
    const req = await this.prisma.helpRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Request not found');
    if (!this.isHandler(user) && req.requesterId !== user.id && req.recipientUserId !== user.id && !(await this.wasMentioned(id, user.id))) throw new ForbiddenException('You do not have permission');
    // #activity-overhaul — @tagging: who is tagged is stored on the event and each of them is notified
    const everyone = await this.prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true } }).catch(() => []);
    const mentioned = resolveMentions(message, everyone, mentionedIds).filter((x) => x !== user.id);
    await this.prisma.helpRequestEvent.create({ data: { requestId: id, actorId: user.id, type: 'comment', message: message.trim(), mentionedUserIds: mentioned } }).catch(() => null);
    // notify the other side
    const targets = req.requesterId === user.id
      ? (req.acceptedById ? [req.acceptedById] : await this.resolveRecipients(req))
      : [req.requesterId];
    await this.notifyUsers(targets.filter((t) => !mentioned.includes(t) && t !== user.id), '💬 Help Request Comment', `${user.name}: ${message.trim()}`, `/help-requests?id=${id}`);
    if (mentioned.length) await this.notifyUsers(mentioned, `🏷️ ${user.name} tagged you`, `${req.subject}: ${message.trim()}`, `/help-requests?id=${id}`);
    // a manager's reply is the "answer" the task was waiting for
    if (req.requesterId !== user.id && this.isHandler(user)) await this.answerTasks(id, user.id);
    // a plan message: the seller's reply answers it; a new manager message re-opens the seller's pending task
    if (req.subject.startsWith(PLAN_MESSAGE_PREFIX) && req.recipientUserId) {
      if (user.id === req.recipientUserId) {
        await this.answerTasks(id, user.id);
        if (req.status === 'pending') await this.prisma.helpRequest.update({ where: { id }, data: { status: 'accepted', acceptedById: user.id, acceptedAt: new Date() } }).catch(() => null);
      } else if (user.id === req.requesterId) {
        await this.openPlanTask(req, message.trim());
        await this.prisma.helpRequest.update({ where: { id }, data: { status: 'pending', remindedAt: null } }).catch(() => null);
      }
    }
    this.realtime.emitChange('help_requests', { id });
    return { ok: true, mentioned };
  }

  // ── dashboard widget ──────────────────────────────────────────────────────
  async dashboard(user: RequestUser) {
    const scope: any = this.isHandler(user) ? {} : { requesterId: user.id };
    const [pending, inProgress, completed, urgent] = await Promise.all([
      this.prisma.helpRequest.count({ where: { ...scope, status: 'pending' } }),
      this.prisma.helpRequest.count({ where: { ...scope, status: { in: ['accepted', 'in_progress', 'waiting'] } } }),
      this.prisma.helpRequest.count({ where: { ...scope, status: 'completed' } }),
      this.prisma.helpRequest.count({ where: { ...scope, status: { in: ['pending', 'accepted', 'in_progress'] }, priority: 'urgent' } }),
    ]);
    return { pending, inProgress, completed, urgent };
  }

  // ── SLA: re-notify + escalate to team leader ──────────────────────────────
  @Cron('*/15 * * * *')
  async slaSweep() {
    const now = new Date();
    const overdue = await this.prisma.helpRequest.findMany({
      where: { status: 'pending', slaDueAt: { lt: now }, escalatedAt: null },
      take: 100,
    });
    if (!overdue.length) return { escalated: 0 };

    for (const req of overdue) {
      const requester = await this.prisma.user.findUnique({ where: { id: req.requesterId }, select: { name: true } }).catch(() => null);
      // 1) re-notify the original recipients
      const recipients = await this.resolveRecipients(req);
      await this.notifyUsers(recipients, '⏰ Help Request Overdue (SLA)',
        `${req.requestNo} "${req.subject}" from ${requester?.name ?? ''} has passed its ${this.slaText(req.priority)} SLA.`,
        `/help-requests?id=${req.id}`);

      // 2) escalate to managers + team leader
      const mgrs = await this.prisma.user.findMany({ where: { role: { in: ['manager', 'admin', 'super_admin'] as never }, isActive: true }, select: { id: true } });
      const mgrIds = mgrs.map((m) => m.id).filter((id) => !recipients.includes(id));
      if (mgrIds.length) {
        await this.notifyUsers(mgrIds, '🚨 Help Request Escalation',
          `${req.requestNo} "${req.subject}" is unhandled past its SLA (${req.priority.toUpperCase()}).`,
          `/help-requests?id=${req.id}`);
      }
      await this.prisma.helpRequest.update({ where: { id: req.id }, data: { escalatedAt: now, remindedAt: now } });
      await this.addEvent(req.id, undefined, 'status', 'SLA exceeded — re-notified recipients and escalated to management');
      this.logger.warn(`SLA escalation: ${req.requestNo}`);
    }
    this.realtime.emitChange('help_requests');
    return { escalated: overdue.length };
  }
}
