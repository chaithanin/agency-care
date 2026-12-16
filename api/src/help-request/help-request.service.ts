import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditQuietly } from '../audit/audit-changes';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationService } from '../notification/notification.service';
import { MessagingService } from '../notification/messaging.service';
import { LineService } from '../notification/line.service';
import { RequestUser } from '../common/current-user.decorator';
import { CatchCron } from '../common/catch-cron';
import { can } from '../common/role-access';
import { businessInstants, dayRangeFilter } from '../common/day-range';
import { HelpTaskLinkService } from './help-task-link.service';
import { OPEN_REQUEST } from './help-task-link.rules';
import {
  ComplaintOutcome, ComplaintSubject, OUTCOME_LABEL, complaintCreateError, complaintStage,
  outcomeError,
} from './complaint.rules';
import {
  TYPED_CATEGORY, cleanContact, contactPhoneProblem, requestTypeProblem,
} from '../agency-requests/agency-request-types.rules';

const APP_URL = process.env.APP_URL ?? 'https://agency.chaithanin.com';

// 'general_support' is the Agency Requests page's own topic (owner, 2026-12-05: "Add another topic
// data here as General request support") - anything asked for on an agency's behalf that is not
// advertising or marketing materials. It is an ordinary help request underneath: same handlers,
// same SLA, same page to work it on.
export const HELP_CATEGORIES = [
  'closing_assistance', 'agency_support', 'customer_issue', 'booking', 'contract', 'document',
  'pricing_approval', 'promotion', 'technical_problem', 'payment', 'complaint', 'general_support', 'other',
] as const;
export const HELP_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export const HELP_STATUSES = ['pending', 'accepted', 'in_progress', 'waiting', 'completed', 'cancelled', 'rejected'] as const;

// SLA response time per priority (minutes)
const SLA_MINUTES: Record<string, number> = { low: 24 * 60, normal: 8 * 60, high: 2 * 60, urgent: 30 };
const PRIORITY_COLOR: Record<string, string> = { low: '#6B7280', normal: '#0369A1', high: '#F59E0B', urgent: '#EF4444' };

/**
 * The days a request was made, From–To, as the filter on `createdAt` (#40). Bangkok days, since
 * `createdAt` is a timestamp; either end may be left open. A day that is not real, or a range that
 * runs backwards, is a 400 from `dayRangeFilter`, never a list quietly wider or emptier than asked.
 */
export function helpRequestDays(from?: string, to?: string): { gte?: Date; lt?: Date } | undefined {
  return businessInstants(dayRangeFilter(from, to, 'The request dates'));
}

interface CreateDto {
  category: string; priority?: string;
  recipientType: 'role' | 'team' | 'user';
  recipientRole?: string; recipientTeamId?: string; recipientUserId?: string;
  subject: string; description?: string;
  attachments?: { path: string; name: string; type?: string; size?: number }[];
  agencyId?: string; customerLeadId?: string; appointmentId?: string; visitPlanId?: string; bookingId?: string;
  // complaint only (FRS 2026-10-19): which of the ids above is the party complained about, and
  // when the incident happened - which is not when it is being reported.
  complaintSubject?: string; incidentDate?: string;
  // General Request Support only (owner, 2026-12-15): a type a manager added, and who to contact
  // about it at the agency (agency-requests/agency-request-types.rules.ts).
  requestTypeId?: string | null; contactName?: string | null; contactPhone?: string | null;
}

// เก็บเฉพาะ field ที่คาดไว้ + จำกัดจำนวน กัน payload ปลอม
//
// FRS 2026-10-19 FR-05 asks for the person who attached each file and when. The uploader is taken
// from the signed-in user, never from the list the page sends, so it cannot be dressed up as
// somebody else's upload.
function sanitizeAttachments(
  list?: { path: string; name: string; type?: string; size?: number }[],
  uploadedById?: string,
) {
  if (!Array.isArray(list)) return [] as any;
  const at = new Date().toISOString();
  return list
    .filter((a) => a && typeof a.path === 'string' && a.path.length < 500)
    .slice(0, 20)
    .map((a) => ({
      path: a.path, name: String(a.name ?? 'file').slice(0, 200),
      type: a.type ?? null, size: typeof a.size === 'number' ? a.size : null,
      uploadedById: uploadedById ?? null, uploadedAt: at,
    }));
}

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
    private gate: NotificationGate,
    // last and optional-chained: older tests build this service positionally without it
    private taskLink?: HelpTaskLinkService,
  ) {}

  /**
   * Bring the linked management task along after this request moved (help-task-link.rules.ts).
   * Best-effort: the request has already changed and been recorded, and a task that could not follow
   * must not turn that into an error for the person who changed it.
   */
  private async syncTask(req: any, user: RequestUser) {
    await this.taskLink?.onRequestStatus(req, user)
      .catch((e) => this.logger.warn(`linked task sync ${req.requestNo}: ${(e as Error).message}`));
  }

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

  private async notifyUsers(key: 'help_request_updates' | 'help_request_sla', userIds: string[], title: string, body: string, link: string, bubble?: object) {
    // switched off for everyone on the Notification Center page → nobody is told
    if (!(await this.gate.isOn(key))) return;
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

    // A complaint needs a party and a date; nothing here applies to any other category.
    const complaintProblem = complaintCreateError(dto);
    if (complaintProblem) throw new BadRequestException(complaintProblem);

    // General Request Support: the type must be one in use, and the contact is kept as typed. Any
    // other category ignores the contact, as it always has.
    const typed = dto.category === TYPED_CATEGORY;
    const type = typeof dto.requestTypeId === 'string' && dto.requestTypeId
      ? await this.prisma.agencyRequestType.findUnique({ where: { id: dto.requestTypeId }, select: { name: true, retiredAt: true } })
      : null;
    const typeProblem = requestTypeProblem(dto.category, dto.requestTypeId, type);
    if (typeProblem) throw new BadRequestException(typeProblem);
    const contact = typed ? cleanContact(dto) : { contactName: null, contactPhone: null };
    const phoneProblem = contactPhoneProblem(contact.contactPhone);
    if (phoneProblem) throw new BadRequestException(phoneProblem);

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
        attachments: sanitizeAttachments(dto.attachments, user.id),
        agencyId: dto.agencyId ?? null,
        customerLeadId: dto.customerLeadId ?? null,
        appointmentId: dto.appointmentId ?? null,
        visitPlanId: dto.visitPlanId ?? null,
        bookingId: dto.bookingId ?? null,
        complaintSubject: dto.category === 'complaint' ? (dto.complaintSubject as ComplaintSubject) : null,
        incidentDate: dto.category === 'complaint' && dto.incidentDate ? new Date(dto.incidentDate) : null,
        requestTypeId: type ? dto.requestTypeId! : null,
        contactName: contact.contactName,
        contactPhone: contact.contactPhone,
        slaDueAt,
      },
    });
    await this.addEvent(req.id, user.id, 'created', `${user.name} requested help`);
    void this.audit.log(user.id, 'create', 'help_request', req.id, {
      after: { subject: req.subject, priority, category: dto.category, ...(type ? { requestType: type.name } : {}) },
    });
    // Owner, 2026-11-30: every new help request also shows on the Management task list, as a task
    // given to the same people it was sent to. It sends nothing itself - they are told just below.
    await this.taskLink?.createForRequest(req, recipients)
      .catch((e) => this.logger.warn(`linked task for ${req.requestNo}: ${(e as Error).message}`));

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
        { label: '🏷️ Category', value: type ? `${this.label(req.category)} · ${type.name}` : this.label(req.category), color: '#374151' },
        ...(contact.contactName || contact.contactPhone
          ? [{ label: '📞 Contact', value: [contact.contactName, contact.contactPhone].filter(Boolean).join(' · '), color: '#374151' }]
          : []),
        { label: '⏱️ Respond within', value: this.slaText(priority), color: '#6B7280' },
      ],
      buttonLabel: '👉 Accept / View',
      url: `${APP_URL}/help-requests?id=${req.id}`,
    });
    await this.notifyUsers('help_request_updates',
      recipients,
      `🆘 New Help Request — ${priority.toUpperCase()}`,
      `From ${user.name}${agency ? ` · ${agency.name}` : ''}: ${req.subject}`,
      `/help-requests?id=${req.id}`,
      bubble,
    );
    this.realtime.emitChange('help_requests', { id: req.id });
    return req;
  }

  private label(c: string) { return c.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()); }
  private slaText(p: string) { const m = SLA_MINUTES[p]; return m >= 60 ? `${m / 60} hour(s)` : `${m} minutes`; }

  private addEvent(requestId: string, actorId: string | undefined, type: string, message?: string) {
    return this.prisma.helpRequestEvent.create({ data: { requestId, actorId: actorId ?? null, type, message: message ?? null } }).catch(() => null);
  }

  // ── list (role scoped) ────────────────────────────────────────────────────
  async list(user: RequestUser, q: { status?: string; mine?: string; agencyId?: string; from?: string; to?: string; limit?: string; category?: string }) {
    const where: any = {};
    // The day a request was made, From–To (#40). The list reads at most 200, newest first, so the
    // dates are asked of the database: narrowing the rows already read would miss the older ones.
    const made = helpRequestDays(q.from, q.to);
    if (made) where.createdAt = made;
    if (q.status) where.status = { in: q.status.split(',') };
    if (q.agencyId) where.agencyId = q.agencyId;
    // Complaint Management is this page filtered to one category (FRS 2026-10-19 §2). The page was
    // already sending it and the list was ignoring it, so the counters said 0 complaints above a
    // table of every help request — a page disagreeing with itself.
    if (q.category && HELP_CATEGORIES.includes(q.category as never)) where.category = q.category;

    // Sales see only their own; handlers/managers see all
    if (!this.isHandler(user)) where.requesterId = user.id;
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

  /** The names of the request types these requests carry (2026-12-15). A failure reads as "no type". */
  private async requestTypeNames(items: { requestTypeId?: string | null }[]): Promise<Map<string, string>> {
    const ids = [...new Set(items.map((i) => i.requestTypeId).filter(Boolean) as string[])];
    if (!ids.length) return new Map();
    try {
      const rows = await this.prisma.agencyRequestType.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
      return new Map(rows.map((t) => [t.id, t.name]));
    } catch (e) {
      this.logger.warn(`request type names: ${(e as Error).message}`);
      return new Map();
    }
  }

  private async decorate(items: any[]) {
    const userIds = [...new Set(items.flatMap((i) => [i.requesterId, i.acceptedById, i.recipientUserId]).filter(Boolean) as string[])];
    const agencyIds = [...new Set(items.map((i) => i.agencyId).filter(Boolean) as string[])];
    const [users, agencies, types] = await Promise.all([
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      this.requestTypeNames(items),
    ]);
    const u = new Map(users.map((x) => [x.id, x.name]));
    const a = new Map(agencies.map((x) => [x.id, x.name]));
    return items.map((i) => ({
      ...i,
      requestTypeName: i.requestTypeId ? types.get(i.requestTypeId) ?? null : null,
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
    if (!this.isHandler(user) && req.requesterId !== user.id) throw new ForbiddenException('You can only view your own requests');
    const [decorated] = await this.decorate([req]);
    // the management task opened for it - null for requests made before tasks were linked
    const linkedTask = (await this.taskLink?.taskOf(id)) ?? null;
    const events = await this.prisma.helpRequestEvent.findMany({ where: { requestId: id }, orderBy: { createdAt: 'asc' } });
    const actorIds = [...new Set(events.map((e) => e.actorId).filter(Boolean) as string[])];
    const actors = actorIds.length ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } }) : [];
    const am = new Map(actors.map((x) => [x.id, x.name]));
    return { ...decorated, linkedTask, events: events.map((e) => ({ ...e, actorName: e.actorId ? am.get(e.actorId) ?? '' : '' })) };
  }

  /**
   * Open the management task for a request that has none - the requests made before every new one
   * got a task (those are deliberately NOT backfilled at start-up), or one whose automatic task could
   * not be made. Management only, and only while the request is still open.
   */
  async createLinkedTask(user: RequestUser, id: string) {
    if (!can(user, ['manager', 'admin', 'super_admin'])) throw new ForbiddenException('Only Management can create a task from a help request');
    if (!this.taskLink) throw new BadRequestException('Tasks are not available');
    const req = await this.prisma.helpRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Request not found');
    if (!(OPEN_REQUEST as readonly string[]).includes(req.status)) throw new BadRequestException('This request is already closed');
    const task = await this.taskLink.createForRequest(req, await this.resolveRecipients(req), user);
    if (!task) throw new BadRequestException('Nobody this request went to can hold a task, and you have no employee record either');
    auditQuietly(() => this.audit.log(user.id, 'update', 'help_request', id, { title: req.subject, note: 'opened a Management task', taskId: task.id }));
    this.realtime.emitChange('help_requests', { id });
    return { id: task.id, title: task.title, status: task.status };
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
    await this.notifyUsers('help_request_updates', [req.requesterId], title, body, `/help-requests?id=${req.id}`);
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
    void this.audit.log(user.id, 'update', 'help_request', id, { title: req.subject, changes: ['status'], before: { status: req.status }, after: { status: 'accepted' }, status: 'accepted' });
    await this.syncTask(updated, user);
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
    void this.audit.log(user.id, 'update', 'help_request', id, { title: req.subject, changes: ['status'], before: { status: req.status }, after: { status: 'rejected' }, status: 'rejected', reason });
    await this.syncTask(updated, user);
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
    void this.audit.log(user.id, 'update', 'help_request', id, { title: req.subject, changes: ['status'], before: { status: req.status }, after: { status }, status });
    await this.syncTask(updated, user);
    if (req.requesterId !== user.id) {
      await this.notifyRequester(updated, status === 'completed' ? '🎉 Help Request Completed' : `🔄 Status: ${status}`, `${req.subject} → ${status}`);
    }
    this.realtime.emitChange('help_requests', { id });
    return updated;
  }

  /**
   * Record what a manager FOUND, which is not what the seller reported (FRS FR-07).
   *
   * Its own action, deliberately separate from the status: deciding what happened and finishing
   * the work that follows are two different events, so a complaint can be decided while the action
   * it calls for is still in progress. The FRS is explicit that an allegation must not quietly
   * become a fact, and this is the field that keeps them apart.
   *
   * The note and the status are never rewritten here beyond the outcome itself, so the original
   * description — the seller's account — stays as it was written.
   */
  async setOutcome(user: RequestUser, id: string, dto: { outcome: string; outcomeNote?: string }) {
    const req = await this.prisma.helpRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Request not found');
    const role = user.role ?? user.activeRole ?? '';
    const problem = outcomeError(role, { category: req.category, status: req.status }, dto.outcome);
    if (problem) throw new ForbiddenException(problem);

    const updated = await this.prisma.helpRequest.update({
      where: { id },
      data: {
        outcome: dto.outcome as ComplaintOutcome,
        outcomeNote: dto.outcomeNote?.trim() || null,
        outcomeById: user.id,
        outcomeAt: new Date(),
      },
    });
    const label = OUTCOME_LABEL[dto.outcome as ComplaintOutcome];
    await this.addEvent(id, user.id, 'outcome', `${user.name} recorded the outcome: ${label}`);
    // both values, so an audit line about a finding can be checked rather than taken on trust
    void this.audit.log(user.id, 'update', 'help_request', id, {
      title: req.subject,
      changes: ['outcome'],
      before: { outcome: req.outcome ?? null },
      after: { outcome: dto.outcome, outcomeNote: updated.outcomeNote },
    });
    if (req.requesterId !== user.id) {
      await this.notifyRequester(updated, '⚖️ Complaint reviewed', `${req.subject} — ${label}`);
    }
    this.realtime.emitChange('help_requests', { id });
    return { ...updated, stage: complaintStage(updated.status, updated.outcome) };
  }

  async comment(user: RequestUser, id: string, message: string) {
    if (!message?.trim()) throw new BadRequestException('A message is required');
    const req = await this.prisma.helpRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Request not found');
    if (!this.isHandler(user) && req.requesterId !== user.id) throw new ForbiddenException('You do not have permission');
    await this.addEvent(id, user.id, 'comment', message.trim());
    // That a comment was written, by whom - never its words (they may name a customer).
    auditQuietly(() => this.audit.log(user.id, 'update', 'help_request', id, { title: req.subject, note: 'commented' }));
    // notify the other side
    const targets = req.requesterId === user.id
      ? (req.acceptedById ? [req.acceptedById] : await this.resolveRecipients(req))
      : [req.requesterId];
    await this.notifyUsers('help_request_updates', targets, '💬 Help Request Comment', `${user.name}: ${message.trim()}`, `/help-requests?id=${id}`);
    this.realtime.emitChange('help_requests', { id });
    return { ok: true };
  }

  // ── dashboard widget ──────────────────────────────────────────────────────
  /**
   * The counters above the list.
   *
   * `category` scopes them to one kind, which is how Complaint Management shows figures about
   * complaints rather than about every request — the owner put the over-SLA count there on
   * 2026-10-19, deliberately NOT on the rating dashboard, so an overdue complaint is never read
   * next to a star average.
   */
  async dashboard(user: RequestUser, category?: string, days: { from?: string; to?: string } = {}) {
    const scope: any = this.isHandler(user) ? {} : { requesterId: user.id };
    if (category && HELP_CATEGORIES.includes(category as never)) scope.category = category;
    // the counters count the requests the list shows, in the same dates (#40)
    const made = helpRequestDays(days.from, days.to);
    if (made) scope.createdAt = made;
    const OPEN = ['pending', 'accepted', 'in_progress', 'waiting'];
    const [pending, inProgress, completed, urgent, overdue, undecided] = await Promise.all([
      this.prisma.helpRequest.count({ where: { ...scope, status: 'pending' } }),
      this.prisma.helpRequest.count({ where: { ...scope, status: { in: ['accepted', 'in_progress', 'waiting'] } } }),
      this.prisma.helpRequest.count({ where: { ...scope, status: 'completed' } }),
      this.prisma.helpRequest.count({ where: { ...scope, status: { in: ['pending', 'accepted', 'in_progress'] }, priority: 'urgent' } }),
      // FRS §5: past its SLA and still open. The deadline is wall-clock, as the owner kept it.
      this.prisma.helpRequest.count({
        where: { ...scope, status: { in: OPEN }, slaDueAt: { lt: new Date() } },
      }),
      // open complaints with no finding yet - the queue FR-07 is actually about
      this.prisma.helpRequest.count({
        where: { ...scope, category: 'complaint', status: { in: OPEN }, outcome: null },
      }),
    ]);
    return { pending, inProgress, completed, urgent, overdue, undecided };
  }

  // ── SLA: re-notify + escalate to team leader ──────────────────────────────
  @Cron('*/15 * * * *')
  @CatchCron()
  async slaSweep() {
    const now = new Date();
    const overdue = await this.prisma.helpRequest.findMany({
      where: { status: 'pending', slaDueAt: { lt: now }, escalatedAt: null },
      take: 100,
    });
    if (!overdue.length) return { escalated: 0 };
    // switched off: still marked escalated (no backlog when switched back on) - only the messages stop
    const send = await this.gate.isOn('help_request_sla');

    for (const req of overdue) {
      const requester = await this.prisma.user.findUnique({ where: { id: req.requesterId }, select: { name: true } }).catch(() => null);
      // 1) re-notify the original recipients
      const recipients = await this.resolveRecipients(req);
      if (send) await this.notifyUsers('help_request_sla', recipients, '⏰ Help Request Overdue (SLA)',
        `${req.requestNo} "${req.subject}" from ${requester?.name ?? ''} has passed its ${this.slaText(req.priority)} SLA.`,
        `/help-requests?id=${req.id}`);

      // 2) escalate to managers + team leader
      const mgrs = await this.prisma.user.findMany({ where: { role: { in: ['manager', 'admin', 'super_admin'] as never }, isActive: true }, select: { id: true } });
      const mgrIds = mgrs.map((m) => m.id).filter((id) => !recipients.includes(id));
      if (send && mgrIds.length) {
        await this.notifyUsers('help_request_sla', mgrIds, '🚨 Help Request Escalation',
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
