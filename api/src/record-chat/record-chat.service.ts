import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationService } from '../notification/notification.service';
import { RequestUser } from '../common/current-user.decorator';
import { EXTERNAL_ROLES } from '../common/deal-visibility';
import { describeError } from '../common/swallow';
import { planAccess } from '../visit/visit-access';
import { mayOpenOfficeVisit } from '../office-visit/office-visit-access';
import { templateFor, WORKFLOW_TEMPLATES } from '../visit/visit-workflow.service';
import { ManagementService } from '../management/management.service';
import { TaskService } from '../task/task.service';
import { CreateTaskDto } from '../task/dto/task.dto';
import { RECORD_MESSAGE_SOURCE } from '../task-link/task-link.rules';
import { auditTitle } from '../task/task-private.rules';
import { SellerFollowUpService } from '../seller-follow-up/seller-follow-up.service';
import { conversationOfPlan, conversationOfTask, recordsOf } from './conversation';
import {
  Conversation, MAX_TAGS, PAGE, RecordType, audienceOf, chatPage, isRecordType, keptAs, linesOf, preview, recordPage, tagsOf, textProblem,
} from './record-chat.rules';

/** A person, as the three access rules need them. Always the permanent role. */
interface Person { id: string; name: string | null; role: string; employeeId: string | null; position: string | null }

interface ChatRecord {
  type: RecordType;
  id: string;
  title: string;
  subtitle: string;
  root: Conversation;
  /** User ids of the people whose record it is: they are told about every line. */
  owners: Array<string | null>;
  agencyId: string | null;
  visitPlanId: string | null;
  auditTitle: string;
  /** The record's own rule, the one its page uses. */
  mayOpen: (who: Person) => Promise<boolean>;
}

const PERSON = { id: true, name: true, role: true, employee: { select: { id: true, position: true } } } as const;
const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });

@Injectable()
export class RecordChatService {
  private readonly logger = new Logger(RecordChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly notify: NotificationService,
    private readonly management: ManagementService,
    private readonly tasks: TaskService,
    private readonly followUps: SellerFollowUpService,
  ) {}

  // ── The record ─────────────────────────────────────────────────────────────

  private async load(type: string, id: string): Promise<ChatRecord> {
    if (!isRecordType(type)) throw new BadRequestException('There is no chat for this kind of record');
    if (type === 'visit_plan') return this.activity(id);
    return type === 'office_visit' ? this.officeVisit(id) : this.task(id);
  }

  private async activity(id: string): Promise<ChatRecord> {
    const p = await this.prisma.visitPlan.findUnique({
      where: { id },
      select: {
        id: true, agencyId: true, employeeId: true, planDate: true, actionType: true, workflowTemplate: true, purpose: true, note: true,
        agency: { select: { name: true } }, employee: { select: { name: true, userId: true } }, attendees: { select: { employeeId: true } },
      },
    });
    if (!p) throw new NotFoundException('Activity not found');
    const kind = WORKFLOW_TEMPLATES[templateFor(p)]?.label ?? 'Activity';
    return {
      type: 'visit_plan', id, title: p.agency.name, subtitle: [kind, day(p.planDate), p.employee?.name].filter(Boolean).join(' · '),
      root: await conversationOfPlan(this.prisma, id), owners: [p.employee?.userId ?? null], agencyId: p.agencyId, visitPlanId: id, auditTitle: p.agency.name,
      mayOpen: async (who) => planAccess(who, p).read,
    };
  }

  private async officeVisit(id: string): Promise<ChatRecord> {
    const v = await this.prisma.officeVisit.findUnique({
      where: { id },
      select: { id: true, customerName: true, agencyId: true, visitAt: true, visitNo: true, saleId: true, saleIds: true, createdById: true, deletedAt: true },
    });
    if (!v || v.deletedAt) throw new NotFoundException('Office visit not found');
    const owners = v.saleIds.length ? v.saleIds : [v.saleId ?? v.createdById];
    const [agency, people] = await Promise.all([
      v.agencyId ? this.prisma.agency.findUnique({ where: { id: v.agencyId }, select: { name: true } }) : null,
      this.prisma.user.findMany({ where: { id: { in: owners } }, select: { name: true } }),
    ]);
    const who = people.map((u) => u.name).filter(Boolean).join(', ');
    return {
      type: 'office_visit', id, title: [agency?.name, v.customerName].filter(Boolean).join(' · '),
      subtitle: ['Office visit', day(v.visitAt), who].filter(Boolean).join(' · '),
      root: { type: 'office_visit', id }, owners, agencyId: v.agencyId, visitPlanId: null, auditTitle: v.visitNo,
      mayOpen: async (p) => mayOpenOfficeVisit({ userId: p.id, role: p.role, position: p.position }, v),
    };
  }

  private async task(id: string): Promise<ChatRecord> {
    const t = await this.prisma.task.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Task not found');
    const held = await this.prisma.employee.findMany({ where: { id: { in: [...new Set([t.assignedToId, ...t.assigneeIds])] } }, select: { name: true, userId: true } });
    return {
      type: 'task', id, title: t.title, subtitle: ['Task', t.dueDate && `due ${day(t.dueDate)}`, held.map((e) => e.name).join(', ')].filter(Boolean).join(' · '),
      root: await conversationOfTask(this.prisma, t), owners: held.map((e) => e.userId), agencyId: t.agencyId, visitPlanId: t.visitPlanId, auditTitle: auditTitle(t),
      mayOpen: (who) => this.management.mayOpen({ id: who.id, role: who.role, activeRole: who.role } as RequestUser, t),
    };
  }

  // ── Who ────────────────────────────────────────────────────────────────────

  /** Internal, active people only: an agency's login is never in a staff conversation, tagged or not. */
  private async people(ids: string[]): Promise<Person[]> {
    if (!ids.length) return [];
    const rows = await this.prisma.user.findMany({ where: { id: { in: ids }, isActive: true, role: { notIn: EXTERNAL_ROLES as never } }, select: PERSON });
    return rows.map((u) => ({ id: u.id, name: u.name, role: u.role, employeeId: u.employee?.id ?? null, position: u.employee?.position ?? null }));
  }

  /**
   * Where this person reads the conversation, or null when they may not.
   *
   *   open     they may open this record, by the record's own rule
   *   other    they may open another record of the same conversation: the seller of the follow-up, the
   *            person whose task it became. They are sent to that one.
   *   tagged   somebody tagged them here. A tag gives the chat and nothing else, so they get the chat page
   */
  private async placeOf(who: Person, rec: ChatRecord, related?: Awaited<ReturnType<typeof recordsOf>>): Promise<{ how: 'open' | 'other' | 'tagged'; link: string } | null> {
    if (await rec.mayOpen(who)) return { how: 'open', link: recordPage(rec.type, rec.id) ?? chatPage(rec.type, rec.id) };
    const others = related ?? (await recordsOf(this.prisma, rec.root));
    const held = others.tasks.find((t) => !!who.employeeId && [t.assignedToId, ...t.assigneeIds].includes(who.employeeId));
    if (held) return { how: 'other', link: recordPage('task', held.id)! };
    const plan = others.plans.find((p) => planAccess(who, p).read);
    if (plan) return { how: 'other', link: recordPage('visit_plan', plan.id)! };
    if (rec.root.type === 'office_visit' && rec.type !== 'office_visit' && (await (await this.officeVisit(rec.root.id).catch(() => null))?.mayOpen(who))) {
      return { how: 'other', link: chatPage('office_visit', rec.root.id) };
    }
    const tags = await this.prisma.taskComment.count({ where: { AND: [linesOf(rec.root, rec.type === 'task' ? rec.id : null), { mentionIds: { has: who.id } }] } });
    return tags ? { how: 'tagged', link: chatPage(rec.type, rec.id) } : null;
  }

  private async enter(user: RequestUser, type: string, id: string) {
    const rec = await this.load(type, id);
    const [me] = await this.people([user.id]);
    const place = me ? await this.placeOf(me, rec) : null;
    if (!place) throw new ForbiddenException('You do not have access to this conversation');
    return { rec, me, place };
  }

  // ── Reading ────────────────────────────────────────────────────────────────

  async read(user: RequestUser, type: string, id: string) {
    const { rec, place } = await this.enter(user, type, id);
    const newest = await this.prisma.taskComment.findMany({
      where: linesOf(rec.root, rec.type === 'task' ? rec.id : null), orderBy: { createdAt: 'desc' }, take: PAGE + 1,
    });
    const rows = newest.slice(0, PAGE).reverse();
    const ids = [...new Set(rows.flatMap((r) => [r.authorId, ...r.mentionIds]))];
    const [names, made, follow] = await Promise.all([
      ids.length ? this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [],
      this.tasks.tasksOfMessages(user, RECORD_MESSAGE_SOURCE, rows.map((r) => r.id)),
      // the state of the work itself is for those who may open it; a tag gives the chat only
      place.how === 'tagged' ? null : this.followUps.forRecord(rec.type, rec.id),
    ]);
    const nameOf = (uid: string) => names.find((n) => n.id === uid)?.name ?? null;
    return {
      record: { type: rec.type, id: rec.id, title: rec.title, subtitle: rec.subtitle, link: place.how === 'open' ? recordPage(rec.type, rec.id) : null },
      root: rec.root,
      followUp: follow?.of ?? follow?.next ?? null,
      more: newest.length > PAGE,
      messages: rows.map((r) => ({
        id: r.id, body: r.body, reminder: r.reminder, createdAt: r.createdAt, authorId: r.authorId, authorName: nameOf(r.authorId), mine: r.authorId === user.id,
        mentions: r.mentionIds.map((m) => ({ id: m, name: nameOf(m) })), task: made.get(r.id) ?? null,
      })),
    };
  }

  // ── Writing ────────────────────────────────────────────────────────────────

  async write(user: RequestUser, type: string, id: string, body: unknown, mentions: unknown) {
    const text = typeof body === 'string' ? body.trim() : '';
    const problem = textProblem(text);
    if (problem) throw new BadRequestException(problem);
    const asked = tagsOf(mentions);
    if (asked.length > MAX_TAGS) throw new BadRequestException(`You can tag at most ${MAX_TAGS} people in one message`);
    const { rec, me } = await this.enter(user, type, id);
    const tagged = (await this.people(asked)).map((p) => p.id).filter((p) => p !== me.id);
    const line = await this.prisma.taskComment.create({ data: { ...keptAs(rec.root, rec), authorId: me.id, body: text, mentionIds: tagged } });
    // that something was said, not what: the words live in the conversation
    void this.audit.log(me.id, 'update', rec.type, rec.id, { title: rec.auditTitle, note: 'commented' });
    const notified = await this.tell(me, rec, line.id, text, tagged).catch((e) => {
      this.logger.warn(`chat of ${rec.type} ${rec.id}: nobody was told: ${describeError(e)}`);
      return 0;
    });
    this.realtime.emitChange('record_chat', { rootType: rec.root.type, rootId: rec.root.id });
    return { id: line.id, notified };
  }

  private async tell(me: Person, rec: ChatRecord, lineId: string, text: string, tagged: string[]): Promise<number> {
    const onTask = rec.type === 'task' ? rec.id : null;
    const [writers, related, first] = await Promise.all([
      this.prisma.taskComment.findMany({ where: { AND: [linesOf(rec.root, onTask), { id: { not: lineId } }] }, select: { authorId: true }, distinct: ['authorId'], take: 50 }),
      recordsOf(this.prisma, rec.root),
      // the first record's people as well: a comment on the follow-up is about their report
      rec.root.id === rec.id ? null : this.load(rec.root.type, rec.root.id).catch(() => null),
    ]);
    const to = audienceOf({ authorId: me.id, tagged, owners: [...rec.owners, ...(first?.owners ?? [])], writers: writers.map((w) => w.authorId) });
    const who = me.name ?? 'Somebody';
    const push = { tag: `chat-${rec.root.type}-${rec.root.id}`, ring: 'bell' as const };
    let told = 0;
    for (const p of await this.people([...to.tagged, ...to.others])) {
      const place = await this.placeOf(p, rec, related);
      if (!place) continue; // wrote here once and may no longer read it
      const named = to.tagged.includes(p.id);
      // a comment on a task keeps the two switches task comments have always had
      const key = rec.type !== 'task' ? 'record_chat' : named ? 'task_mention' : 'task_nudge';
      const title = named ? `${who} tagged you: ${rec.title}` : `${who} wrote: ${rec.title}`;
      const sent = await this.notify.createInAppFor(key, p.id, title, preview(text), 'record_chat', `${place.link}#chat`, push).catch((e) => {
        this.logger.warn(`chat of ${rec.type} ${rec.id}: ${p.id} was not told: ${describeError(e)}`);
        return null;
      });
      if (sent) told++;
    }
    return told;
  }

  /**
   * Make a message into a task (owner, 2026-12-08: "can send from chat the task"). Who may give it to whom,
   * and one task per message, are TaskService's rules. What it is linked to comes from the record here.
   */
  async makeTask(user: RequestUser, type: string, id: string, lineId: string, dto: CreateTaskDto) {
    const { rec, place } = await this.enter(user, type, id);
    const line = await this.prisma.taskComment.findFirst({ where: { AND: [linesOf(rec.root, rec.type === 'task' ? rec.id : null), { id: lineId }] }, select: { id: true } });
    if (!line) throw new NotFoundException('This message is not in this conversation');
    // somebody who was only tagged has the chat, not the activity: their task is not tied to it
    const linked = place.how !== 'tagged';
    const task = await this.tasks.createFromMessage(
      user,
      { ...dto, visitPlanId: (linked && rec.visitPlanId) || undefined, agencyId: (linked && rec.agencyId) || dto.agencyId },
      { sourceType: RECORD_MESSAGE_SOURCE, sourceId: line.id },
    );
    this.realtime.emitChange('record_chat', { rootType: rec.root.type, rootId: rec.root.id });
    return task;
  }
}
