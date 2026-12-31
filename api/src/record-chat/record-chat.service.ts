import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import type { TaskStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationService } from '../notification/notification.service';
import { RequestUser } from '../common/current-user.decorator';
import { EXTERNAL_ROLES } from '../common/deal-visibility';
import { describeError } from '../common/swallow';
import { planAccess } from '../visit/visit-access';
import { ledEmployeeIdsOf, sightServiceFor, teamOpensPlan } from '../visit/visit-team';
import type { CustomerSightService } from '../common/customer-sight';
import { mayOpenOfficeVisit } from '../office-visit/office-visit-access';
import { templateFor, WORKFLOW_TEMPLATES } from '../visit/visit-workflow.service';
import { ManagementService } from '../management/management.service';
import { TaskService } from '../task/task.service';
import { CreateTaskDto } from '../task/dto/task.dto';
import { RECORD_MESSAGE_SOURCE, closeTaskData } from '../task-link/task-link.rules';
import { bangkokToday, parseDayUTC } from '../common/day-range';
import { AgencyOnboardingService } from '../agency-onboarding/agency-onboarding.service';
import {
  ONBOARDING_TASK_TAG, asksSeller, hasReplied, isOpenTask, questionDescription, questionTitle,
} from '../agency-onboarding/onboarding-work.rules';
import { auditTitle } from '../task/task-private.rules';
import { SellerFollowUpService } from '../seller-follow-up/seller-follow-up.service';
import { conversationOfPlan, conversationOfTask, recordsOf } from './conversation';
import { MARKETING_DEPARTMENT, mayWorkOnContent } from '../marketing-content/marketing-content.rules';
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
  /** An onboarding: its seller, whom every line by somebody else asks something (owner, 2026-12-10). */
  seller?: { userId: string | null; employeeId: string; name: string | null } | null;
}

/** A question waiting for the seller of an onboarding: an open task made from a line of its chat. */
const QUESTION = (agencyId: string) => ({
  onboardingId: agencyId, tag: ONBOARDING_TASK_TAG, sourceType: RECORD_MESSAGE_SOURCE, status: { notIn: ['done', 'cancelled'] as TaskStatus[] },
});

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
    // the onboarding's own rule of who may open it (the shared seller sight); optional for the specs
    // that construct this service by hand, where an onboarding's chat is then open to nobody
    @Optional() private readonly onboardings?: AgencyOnboardingService,
  ) {}

  /** Built on first use: the specs construct this service by hand. */
  private sightSvc?: CustomerSightService;
  /**
   * The team each person leads, read at most once per person per request. `people()` builds fresh
   * Person objects for every request, so keying on the object keeps the memory to that request. A
   * failed read leaves the team empty: the person is refused as before, and the message to everyone
   * else still goes out.
   */
  private readonly ledByPerson = new WeakMap<Person, Promise<string[]>>();

  private ledOf(who: Person): Promise<string[]> {
    let led = this.ledByPerson.get(who);
    if (!led) {
      this.sightSvc ??= sightServiceFor(this.prisma);
      led = ledEmployeeIdsOf(this.sightSvc, { id: who.id, role: who.role, employeeId: who.employeeId }).catch(() => []);
      this.ledByPerson.set(who, led);
    }
    return led;
  }

  // ── The record ─────────────────────────────────────────────────────────────

  private async load(type: string, id: string): Promise<ChatRecord> {
    if (!isRecordType(type)) throw new BadRequestException('There is no chat for this kind of record');
    if (type === 'visit_plan') return this.activity(id);
    if (type === 'agency_onboarding') return this.onboarding(id);
    if (type === 'marketing_content') return this.marketingContent(id);
    return type === 'office_visit' ? this.officeVisit(id) : this.task(id);
  }

  /**
   * A Content Planner item (owner, 2026-12-30). Read and written by the planner's people and whoever is
   * on the item (marketing-content.rules.ts mayWorkOnContent); its writer, designer, approver, maker and
   * the people tagged on it hear about every line.
   */
  private async marketingContent(id: string): Promise<ChatRecord> {
    const it = await this.prisma.marketingContentItem.findUnique({
      where: { id }, select: { id: true, title: true, status: true, ownerId: true, designerId: true, approverId: true, createdById: true, taggedIds: true, publishAt: true },
    });
    if (!it) throw new NotFoundException('Content item not found');
    return {
      type: 'marketing_content', id, title: it.title,
      subtitle: ['Content', it.publishAt && `goes out ${day(it.publishAt)}`].filter(Boolean).join(' · '),
      root: { type: 'marketing_content', id }, owners: [it.ownerId, it.designerId, it.approverId, it.createdById, ...(it.taggedIds ?? [])],
      agencyId: null, visitPlanId: null, auditTitle: it.title,
      mayOpen: async (who) => {
        if (mayWorkOnContent({ id: who.id, role: who.role, activeRole: who.role }, it)) return true;
        if (!who.employeeId) return false;
        const inDept = await this.prisma.employee.count({ where: { id: who.employeeId, department: { code: MARKETING_DEPARTMENT } } });
        return inDept > 0;
      },
    };
  }

  /** An onboarding, by its agency id. Read and written by whoever may open it: the shared seller sight. */
  private async onboarding(agencyId: string): Promise<ChatRecord> {
    const row = await this.prisma.agencyOnboardingPhase.findUnique({
      where: { agencyId }, select: { agencyId: true, employeeId: true, participants: { select: { employeeId: true } } },
    });
    if (!row) throw new NotFoundException('Onboarding not found');
    const ids = [...new Set([row.employeeId, ...(row.participants ?? []).map((p) => p.employeeId)].filter((v): v is string => !!v))];
    const [agency, staff] = await Promise.all([
      this.prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true } }),
      ids.length ? this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, userId: true } }) : [],
    ]);
    const seller = staff.find((e) => e.id === row.employeeId) ?? null;
    const name = agency?.name ?? 'Agency';
    return {
      type: 'agency_onboarding', id: agencyId, title: name, subtitle: ['Onboarding', seller?.name].filter(Boolean).join(' · '),
      root: { type: 'agency_onboarding', id: agencyId }, owners: staff.map((e) => e.userId), agencyId, visitPlanId: null, auditTitle: name,
      seller: seller ? { userId: seller.userId, employeeId: seller.id, name: seller.name } : null,
      mayOpen: async (who) => {
        if (!this.onboardings) return false;
        try {
          await this.onboardings.assertSees({ id: who.id, name: who.name, role: who.role, activeRole: who.role, employeeId: who.employeeId }, agencyId);
          return true;
        } catch (e) {
          if (e instanceof ForbiddenException) return false;
          throw e;
        }
      },
    };
  }

  /** The onboarding a record's conversation is about: the onboarding itself, or a question task of it. */
  private async onboardingOf(rec: ChatRecord): Promise<ChatRecord | null> {
    if (rec.root.type !== 'agency_onboarding') return null;
    return rec.type === 'agency_onboarding' ? rec : this.onboarding(rec.root.id).catch(() => null);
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
      // A team leader reads their team's plans, so they read its conversation too (visit-team.ts)
      mayOpen: async (who) => planAccess(who, p).read || teamOpensPlan(who, p, 'read', () => this.ledOf(who)),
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
    let plan = others.plans.find((p) => planAccess(who, p).read);
    // ...or a plan of their team, if they lead one: the team is read once for this person
    for (const p of plan ? [] : others.plans) {
      if (await teamOpensPlan(who, p, 'read', () => this.ledOf(who))) { plan = p; break; }
    }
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
      place.how === 'tagged' || rec.type === 'agency_onboarding' || rec.type === 'marketing_content' ? null : this.followUps.forRecord(rec.type, rec.id),
    ]);
    const nameOf = (uid: string) => names.find((n) => n.id === uid)?.name ?? null;
    const waiting = await this.waiting(rec, user.id, rows);
    return {
      record: { type: rec.type, id: rec.id, title: rec.title, subtitle: rec.subtitle, link: place.how === 'open' ? recordPage(rec.type, rec.id) : null },
      root: rec.root,
      followUp: follow?.of ?? follow?.next ?? null,
      waiting,
      more: newest.length > PAGE,
      messages: rows.map((r) => ({
        id: r.id, body: r.body, reminder: r.reminder, createdAt: r.createdAt, authorId: r.authorId, authorName: nameOf(r.authorId), mine: r.authorId === user.id,
        mentions: r.mentionIds.map((m) => ({ id: m, name: nameOf(m) })), task: made.get(r.id) ?? null,
      })),
    };
  }

  /**
   * On an onboarding's conversation: the questions waiting for its seller, and whether the person
   * reading is that seller and may mark them answered (they have replied to the newest line). Null on
   * any other conversation.
   */
  private async waiting(rec: ChatRecord, viewerId: string, lines: { authorId: string; createdAt: Date }[]) {
    const onb = await this.onboardingOf(rec);
    if (!onb) return null;
    const seller = onb.seller ?? null;
    const open = await this.prisma.task.findMany({
      where: QUESTION(onb.id), select: { id: true, title: true, createdAt: true, assignedToId: true }, orderBy: { createdAt: 'asc' }, take: 20,
    });
    const mine = !!seller?.userId && seller.userId === viewerId;
    return {
      seller: seller ? { userId: seller.userId, name: seller.name } : null,
      questions: open.map((t) => ({ taskId: t.id, title: t.title, since: t.createdAt })),
      mine,
      replied: mine && hasReplied(lines, viewerId),
    };
  }

  // ── Writing ────────────────────────────────────────────────────────────────

  async write(user: RequestUser, type: string, id: string, body: unknown, mentions: unknown, answered?: unknown) {
    const text = typeof body === 'string' ? body.trim() : '';
    const problem = textProblem(text);
    if (problem) throw new BadRequestException(problem);
    const asked = tagsOf(mentions);
    if (asked.length > MAX_TAGS) throw new BadRequestException(`You can tag at most ${MAX_TAGS} people in one message`);
    const { rec, me } = await this.enter(user, type, id);
    const tagged = (await this.people(asked)).map((p) => p.id).filter((p) => p !== me.id);
    const line = await this.prisma.taskComment.create({ data: { ...keptAs(rec.root, rec), authorId: me.id, body: text, mentionIds: tagged } });
    // that something was said, not what: the words live in the conversation. On an onboarding it is a
    // row of its Audit Log and its card's "last activity", so it says so in the log's own words.
    void this.audit.log(me.id, 'update', rec.type, rec.id, rec.type === 'agency_onboarding'
      ? { title: rec.auditTitle, note: 'commented', kind: 'changed', field: 'Chat', after: 'Message posted', resets: false }
      : { title: rec.auditTitle, note: 'commented' });
    // a line to an onboarding's seller is a task of theirs until they answer it (owner, 2026-12-10)
    const onb = await this.onboardingOf(rec);
    const question = onb ? await this.ask(me, onb, line.id, text).catch((e) => {
      this.logger.warn(`chat of onboarding ${onb.id}: no question task: ${describeError(e)}`);
      return null;
    }) : null;
    const notified = await this.tell(me, rec, line.id, text, tagged, question ? onb?.seller?.userId ?? null : null).catch((e) => {
      this.logger.warn(`chat of ${rec.type} ${rec.id}: nobody was told: ${describeError(e)}`);
      return 0;
    });
    // "Send and mark answered": the reply is written first, so it is the answer
    const closed = onb && answered === true ? await this.close(me, onb) : 0;
    this.realtime.emitChange('record_chat', { rootType: rec.root.type, rootId: rec.root.id });
    if (question || closed) this.realtime.emitChange('tasks', { agencyId: onb?.id });
    return { id: line.id, notified, question, answered: closed };
  }

  /**
   * A line by somebody other than the seller asks them something: their open question task gets it,
   * or one is opened, due today, made from this line. Silent: the line itself rings them (`tell`).
   */
  private async ask(me: Person, onb: ChatRecord, lineId: string, text: string): Promise<string | null> {
    const seller = onb.seller;
    if (!seller || !asksSeller(me.id, seller.userId)) return null;
    const description = questionDescription(me.name ?? 'Somebody', preview(text, 400));
    const open = await this.prisma.task.findFirst({ where: { ...QUESTION(onb.id), assignedToId: seller.employeeId }, select: { id: true } });
    if (open) {
      await this.prisma.task.update({ where: { id: open.id }, data: { description } });
      return open.id;
    }
    const made = await this.prisma.task.create({
      data: {
        title: questionTitle(onb.title), description, status: 'pending', type: 'manual', priority: 'high',
        tag: ONBOARDING_TASK_TAG, dueDate: parseDayUTC(bangkokToday()) ?? null, checklist: [] as never,
        assignedToId: seller.employeeId, assigneeIds: [seller.employeeId], agencyId: onb.id, onboardingId: onb.id,
        createdById: me.employeeId ?? me.id, sourceType: RECORD_MESSAGE_SOURCE, sourceId: lineId,
      },
    });
    return made.id;
  }

  /** The seller's open questions of this onboarding, closed as answered. Their count. */
  private async close(me: Person, onb: ChatRecord): Promise<number> {
    if (!me.employeeId) return 0;
    const open = await this.prisma.task.findMany({ where: { ...QUESTION(onb.id), assigneeIds: { has: me.employeeId } } });
    for (const t of open.filter((x) => isOpenTask(x.status))) {
      await this.prisma.task.update({ where: { id: t.id }, data: closeTaskData('done', t) as never });
      void this.audit.log(me.id, 'update', 'task', t.id, { title: t.title, note: 'answered in the onboarding chat', after: { status: 'done' } });
    }
    return open.length;
  }

  /**
   * "Answered" (owner, 2026-12-10: pending "until they reply here and mark it done/answered"). Only the
   * seller's own questions, and only once they have replied to the newest line said to them.
   */
  async answered(user: RequestUser, type: string, id: string) {
    const { rec, me } = await this.enter(user, type, id);
    const onb = await this.onboardingOf(rec);
    if (!onb) throw new BadRequestException('Only the questions of an onboarding are marked answered here');
    const waiting = me.employeeId ? await this.prisma.task.count({ where: { ...QUESTION(onb.id), assigneeIds: { has: me.employeeId } } }) : 0;
    if (!waiting) throw new BadRequestException('Nothing here is waiting for your answer');
    const lines = await this.prisma.taskComment.findMany({
      where: linesOf(onb.root), orderBy: { createdAt: 'desc' }, take: 100, select: { authorId: true, createdAt: true },
    });
    if (!hasReplied(lines, me.id)) throw new BadRequestException('Reply in the chat first, then mark it answered');
    const closed = await this.close(me, onb);
    this.realtime.emitChange('record_chat', { rootType: rec.root.type, rootId: rec.root.id });
    this.realtime.emitChange('tasks', { agencyId: onb.id });
    return { answered: closed };
  }

  private async tell(me: Person, rec: ChatRecord, lineId: string, text: string, tagged: string[], askedOf: string | null = null): Promise<number> {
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
      // the seller of an onboarding is told it waits for their answer: it is a task of theirs now
      const title = p.id === askedOf ? `${who} needs your answer: ${rec.title}` : named ? `${who} tagged you: ${rec.title}` : `${who} wrote: ${rec.title}`;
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
