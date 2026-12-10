import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditQuietly } from '../audit/audit-changes';
import { assertCanManageRecords, mayManageRecords } from '../common/mgmt-records-access';
import type { RequestUser } from '../common/current-user.decorator';
import { NotificationService } from '../notification/notification.service';
import { bangkokToday } from '../common/day-range';
import { assertInternal } from '../common/deal-visibility';
import { CustomerSightService, agencySightWhere } from '../common/customer-sight';
import { dealSightWhere, sightIds, sightService } from '../common/sight-ids';
import { MEETING_TYPES, isMeetingType, type MeetingType } from './meeting-types';
import { MeetingQuery, meetingWhere } from './meeting-search';
import {
  AGENDA_TOPICS, MAX_AGENDA_ITEMS, addDays, bangkokStart, newlyTagged, parseAgendaInput, reminderSource, shortDay, weekOf,
  type AgendaInput,
} from './meeting-week.rules';

/** A read a test fake or an older database may not have: the page still opens without it. */
const soft = <T>(run: () => Promise<T>, fallback: T): Promise<T> => Promise.resolve().then(run).catch(() => fallback);

/**
 * Meetings on the Management page (owner, 2026-11-30): the morning meeting, the weekly meeting and
 * any other - when, who attended, the agenda, the minutes, the files (shared attachments, entity
 * `meeting`) and the action items that came out of it.
 *
 * An action item becomes a Management task through the EXISTING `POST /management/tasks` - the page
 * creates the task there, then hands the task id back to `linkTask` here. That keeps one way to
 * create a task (its permission, its checklist, its notification to the assignee) and this module
 * only remembers which task an item became. `linkTask` claims the item with a conditional update,
 * so an item is linked once; a second attempt is refused with the id already on it.
 *
 * Everybody signed in reads. Writing is the rule in common/mgmt-records-access.ts. Deletes - of a
 * meeting or an action item - are soft and written to the audit log.
 */
export { MEETING_TYPES, isMeetingType, type MeetingType } from './meeting-types';

export const MEETING_TITLE_MAX = 200;
export const MEETING_TEXT_MAX = 20000;
export const ACTION_TEXT_MAX = 1000;
export const MAX_ATTENDEES = 200;
export const MAX_ACTION_ITEMS = 100;
export const MEETING_LIST_CAP = 300;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "YYYY-MM-DD" as a DATE column value (UTC midnight), or why not. Pure. */
export function parseDay(v: unknown, what: string): Date {
  if (typeof v !== 'string' || !DATE_RE.test(v)) throw new BadRequestException(`Please choose the ${what}`);
  const d = new Date(`${v}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) {
    throw new BadRequestException(`The ${what} is not a real date`);
  }
  return d;
}

const dayOut = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

const text = (v: unknown, max: number, what: string): string | null => {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw new BadRequestException(`The ${what} must be text`);
  const t = v.trim();
  if (t.length > max) throw new BadRequestException(`The ${what} must be under ${max} characters`);
  return t || null;
};

export interface MeetingInput {
  type?: unknown; title?: unknown; meetingDate?: unknown; startTime?: unknown;
  attendeeIds?: unknown; agenda?: unknown; minutes?: unknown;
}

/** What to store for a meeting, or why not. `partial` for an edit. Pure. */
export function parseMeetingInput(dto: MeetingInput, partial = false) {
  const out: {
    type?: MeetingType; title?: string; meetingDate?: Date; startTime?: string | null;
    attendeeIds?: string[]; agenda?: string | null; minutes?: string | null;
  } = {};
  if (!partial || dto.type !== undefined) {
    if (!isMeetingType(dto.type)) throw new BadRequestException('Please choose the type of meeting');
    out.type = dto.type;
  }
  if (!partial || dto.title !== undefined) {
    const t = text(dto.title, MEETING_TITLE_MAX, 'title');
    if (!t) throw new BadRequestException('Please enter a title');
    out.title = t;
  }
  if (!partial || dto.meetingDate !== undefined) out.meetingDate = parseDay(dto.meetingDate, 'meeting date');
  if (dto.startTime !== undefined) {
    if (dto.startTime === null || dto.startTime === '') out.startTime = null;
    else if (typeof dto.startTime === 'string' && TIME_RE.test(dto.startTime)) out.startTime = dto.startTime;
    else throw new BadRequestException('The start time must look like 08:30');
  }
  if (dto.attendeeIds !== undefined) {
    if (!Array.isArray(dto.attendeeIds) || dto.attendeeIds.some((x) => typeof x !== 'string')) {
      throw new BadRequestException('Attendees must be a list of staff');
    }
    const ids = [...new Set((dto.attendeeIds as string[]).map((s) => s.trim()).filter(Boolean))];
    if (ids.length > MAX_ATTENDEES) throw new BadRequestException(`Up to ${MAX_ATTENDEES} attendees`);
    out.attendeeIds = ids;
  }
  if (dto.agenda !== undefined) out.agenda = text(dto.agenda, MEETING_TEXT_MAX, 'agenda');
  if (dto.minutes !== undefined) out.minutes = text(dto.minutes, MEETING_TEXT_MAX, 'minutes');
  return out;
}

export interface ActionInput { text?: unknown; responsibleId?: unknown; dueDate?: unknown }

/** What to store for an action item, or why not. `partial` for an edit. Pure. */
export function parseActionInput(dto: ActionInput, partial = false) {
  const out: { text?: string; responsibleId?: string | null; dueDate?: Date | null } = {};
  if (!partial || dto.text !== undefined) {
    const t = text(dto.text, ACTION_TEXT_MAX, 'action item');
    if (!t) throw new BadRequestException('Please write what needs to be done');
    out.text = t;
  }
  if (dto.responsibleId !== undefined) {
    if (dto.responsibleId === null || dto.responsibleId === '') out.responsibleId = null;
    else if (typeof dto.responsibleId === 'string') out.responsibleId = dto.responsibleId.trim();
    else throw new BadRequestException('Please choose who is responsible');
  }
  if (dto.dueDate !== undefined) {
    out.dueDate = dto.dueDate === null || dto.dueDate === '' ? null : parseDay(dto.dueDate, 'due date');
  }
  return out;
}

@Injectable()
export class MeetingsService {
  private readonly logger = new Logger(MeetingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    // Optional so a test can build the service with the two it reads; Nest always provides it.
    @Optional() private readonly notif?: NotificationService,
  ) {}

  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= sightService(this.prisma));
  }

  types() { return MEETING_TYPES; }

  /** The departments an agenda topic can be for. */
  agendaTopics() { return AGENDA_TOPICS; }

  async access(user: RequestUser) {
    return { canManage: await mayManageRecords(this.prisma, user) };
  }

  async list(_user: RequestUser, q: MeetingQuery) {
    if (q.type && !isMeetingType(q.type)) throw new BadRequestException('Unknown meeting type');
    const rows = await this.prisma.meeting.findMany({
      where: await meetingWhere(this.prisma, q),
      orderBy: [{ meetingDate: 'desc' }, { startTime: 'desc' }, { createdAt: 'desc' }],
      take: MEETING_LIST_CAP + 1,
      include: { actionItems: { where: { deletedAt: null }, select: { id: true, taskId: true } } },
    });
    const capped = rows.length > MEETING_LIST_CAP;
    const staff = await this.namesOf(rows.flatMap((m) => m.attendeeIds));
    return {
      rows: rows.slice(0, MEETING_LIST_CAP).map((m) => ({
        id: m.id, type: m.type, title: m.title,
        meetingDate: dayOut(m.meetingDate), startTime: m.startTime,
        attendeeCount: m.attendeeIds.length,
        // a search finds a meeting by who was in it, so the row says who
        attendees: m.attendeeIds.flatMap((e) => { const name = staff.get(e); return name ? [{ id: e, name }] : []; }),
        actionItemCount: m.actionItems.length,
        linkedTaskCount: m.actionItems.filter((a) => !!a.taskId).length,
        createdAt: m.createdAt,
      })),
      capped,
      cap: MEETING_LIST_CAP,
    };
  }

  private async namesOf(employeeIds: string[]): Promise<Map<string, string>> {
    const ids = [...new Set(employeeIds)];
    if (!ids.length) return new Map();
    const rows = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    return new Map(rows.map((e) => [e.id, e.name]));
  }

  async get(user: RequestUser, id: string) {
    const m = await this.prisma.meeting.findUnique({
      where: { id },
      include: { actionItems: { where: { deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } },
    });
    if (!m || m.deletedAt) throw new NotFoundException('Meeting not found');
    const agendaItems = await this.agendaOf(user, id);
    const employeeIds = [...new Set([...m.attendeeIds, ...m.actionItems.map((a) => a.responsibleId).filter(Boolean) as string[]])];
    const taskIds = m.actionItems.map((a) => a.taskId).filter(Boolean) as string[];
    const [employees, tasks, creator] = await Promise.all([
      employeeIds.length
        ? this.prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true, position: true, userId: true } })
        : Promise.resolve([] as { id: string; name: string; position: string | null; userId: string | null }[]),
      taskIds.length
        ? this.prisma.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, title: true, status: true } })
        : Promise.resolve([] as { id: string; title: string; status: string }[]),
      m.createdById ? this.prisma.user.findUnique({ where: { id: m.createdById }, select: { name: true } }) : Promise.resolve(null),
    ]);
    const emp = new Map(employees.map((e) => [e.id, e]));
    const task = new Map(tasks.map((t) => [t.id, t]));
    return {
      id: m.id, type: m.type, title: m.title,
      meetingDate: dayOut(m.meetingDate), startTime: m.startTime,
      agenda: m.agenda, minutes: m.minutes,
      attendeeIds: m.attendeeIds,
      // An attendee whose employee row is gone is still listed, by id, rather than silently dropped.
      attendees: m.attendeeIds.map((eid) => {
        const e = emp.get(eid);
        return { id: eid, name: e?.name ?? null, position: e?.position ?? null, userId: e?.userId ?? null };
      }),
      actionItems: m.actionItems.map((a) => {
        const r = a.responsibleId ? emp.get(a.responsibleId) : undefined;
        const t = a.taskId ? task.get(a.taskId) : undefined;
        return {
          id: a.id, text: a.text,
          responsibleId: a.responsibleId, responsibleName: r?.name ?? null, responsibleUserId: r?.userId ?? null,
          dueDate: dayOut(a.dueDate),
          taskId: a.taskId,
          task: t ? { id: t.id, title: t.title, status: t.status } : null,
        };
      }),
      // the topics each person brought, oldest first, with who and for which department
      agendaItems,
      createdById: m.createdById, createdByName: creator?.name ?? null,
      createdAt: m.createdAt, updatedAt: m.updatedAt,
    };
  }

  /** The agenda items of a meeting, with the person who added each (photo) and its agency. */
  private async agendaOf(user: RequestUser, meetingId: string) {
    const rows = await soft(() => this.prisma.meetingAgendaItem.findMany({
      where: { meetingId, deletedAt: null }, orderBy: { createdAt: 'asc' }, take: MAX_AGENDA_ITEMS,
    }), [] as Array<{ id: string; text: string; topic: string; agencyId: string | null; addedById: string; createdAt: Date; updatedAt: Date }>);
    if (!rows.length) return [];
    const userIds = [...new Set(rows.map((r) => r.addedById))];
    const agencyIds = [...new Set(rows.map((r) => r.agencyId).filter(Boolean) as string[])];
    const [users, agencies] = await Promise.all([
      soft(() => this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, photoUrl: true } }), [] as { id: string; name: string; photoUrl: string | null }[]),
      agencyIds.length
        ? soft(() => this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }), [] as { id: string; name: string }[])
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const who = new Map(users.map((u) => [u.id, u]));
    const ag = new Map(agencies.map((a) => [a.id, a.name]));
    const canManage = await soft(() => mayManageRecords(this.prisma, user), false);
    return rows.map((r) => ({
      id: r.id, text: r.text, topic: r.topic,
      topicLabel: AGENDA_TOPICS.find((t) => t.key === r.topic)?.label ?? 'Other',
      agencyId: r.agencyId, agencyName: r.agencyId ? ag.get(r.agencyId) ?? null : null,
      addedById: r.addedById, addedByName: who.get(r.addedById)?.name ?? 'Former staff member',
      addedByPhoto: who.get(r.addedById)?.photoUrl ?? null,
      createdAt: r.createdAt, updatedAt: r.updatedAt,
      canChange: r.addedById === user.id || canManage,
    }));
  }

  async create(user: RequestUser, dto: MeetingInput & { actionItems?: unknown }) {
    await assertCanManageRecords(this.prisma, user);
    const data = parseMeetingInput(dto);
    const attendeeIds = await this.knownEmployees(data.attendeeIds ?? []);
    const items = Array.isArray(dto.actionItems) ? (dto.actionItems as ActionInput[]) : [];
    if (items.length > MAX_ACTION_ITEMS) throw new BadRequestException(`Up to ${MAX_ACTION_ITEMS} action items`);
    const parsedItems = items
      .filter((i) => typeof i?.text === 'string' && i.text.trim())
      .map((i) => parseActionInput(i));
    for (const i of parsedItems) if (i.responsibleId) await this.assertEmployee(i.responsibleId);

    const m = await this.prisma.meeting.create({
      data: {
        type: data.type!, title: data.title!, meetingDate: data.meetingDate!,
        startTime: data.startTime ?? null, attendeeIds,
        agenda: data.agenda ?? null, minutes: data.minutes ?? null,
        createdById: user.id, updatedById: user.id,
        actionItems: {
          create: parsedItems.map((i, n) => ({
            text: i.text!, responsibleId: i.responsibleId ?? null, dueDate: i.dueDate ?? null,
            sortOrder: n, createdById: user.id,
          })),
        },
      },
    });
    void this.audit.log(user.id, 'create', 'meeting', m.id, { type: m.type, title: m.title, meetingDate: dayOut(m.meetingDate) });
    await this.tellTagged(user, m, attendeeIds);
    return this.get(user, m.id);
  }

  async update(user: RequestUser, id: string, dto: MeetingInput) {
    await assertCanManageRecords(this.prisma, user);
    const before = await this.load(id);
    const data = parseMeetingInput(dto, true);
    if (data.attendeeIds) data.attendeeIds = await this.knownEmployees(data.attendeeIds);
    await this.prisma.meeting.update({ where: { id }, data: { ...data, updatedById: user.id } });
    // The fields that really changed, before and after (owner, 2026-12-01: "whom edit information").
    // Agenda and minutes are long free text: recorded by length, never copied into the log.
    const diff = auditChanges(
      { ...before, meetingDate: dayOut(before.meetingDate) },
      { ...data, ...(data.meetingDate ? { meetingDate: dayOut(data.meetingDate) } : {}) },
      { lengthOnly: ['agenda', 'minutes'] },
    );
    if (diff.changes.length) {
      auditQuietly(() => this.audit.log(user.id, 'update', 'meeting', id, { title: data.title ?? before.title, ...diff }));
    }
    const now = {
      id, type: data.type ?? before.type, title: data.title ?? before.title,
      meetingDate: data.meetingDate ?? before.meetingDate,
      startTime: data.startTime !== undefined ? data.startTime : before.startTime,
    };
    // the meeting moved: the tasks of the people on it move with it, and ring again at the new time
    if (data.meetingDate || data.startTime !== undefined) {
      await soft(() => this.prisma.task.updateMany({
        where: { sourceType: 'meeting_attend', sourceId: { startsWith: `${id}:` }, status: { notIn: ['done', 'cancelled'] } },
        data: { dueDate: now.meetingDate, dueTime: now.startTime ?? null, timeRemindedAt: null },
      }), null);
    }
    if (data.attendeeIds) {
      await this.tellTagged(user, now, newlyTagged(before.attendeeIds, data.attendeeIds));
      // somebody taken off the meeting: their task for it is cancelled, with the reason
      const removed = newlyTagged(data.attendeeIds, before.attendeeIds);
      if (removed.length) {
        await soft(() => this.prisma.task.updateMany({
          where: {
            sourceType: 'meeting_attend', sourceId: { in: removed.map((e) => reminderSource.attend(id, e).sourceId) },
            status: { notIn: ['done', 'cancelled'] },
          },
          data: { status: 'cancelled', reason: 'Taken off the meeting' },
        }), null);
      }
    }
    return this.get(user, id);
  }

  /**
   * The people put on a meeting (owner, 2026-12-05: "add people and tag the people ... so those
   * people can see and get notifications ringing notice and task"). Each is rung, and gets a task on
   * the meeting's day and time - so it is on their task list and calendar, and the task's time rings
   * them again when it comes. Not the person doing the tagging, and not for a meeting already past
   * (that is a record being typed up, not an invitation). Once per person per meeting.
   */
  private async tellTagged(
    user: RequestUser,
    m: { id: string; type: string; title: string; meetingDate: Date; startTime: string | null },
    employeeIds: string[],
  ): Promise<number> {
    const day = dayOut(m.meetingDate);
    if (!employeeIds.length || !day || day < bangkokToday()) return 0;
    const people = await soft(() => this.prisma.employee.findMany({
      where: { id: { in: employeeIds } }, select: { id: true, userId: true },
    }), [] as { id: string; userId: string | null }[]);
    const others = people.filter((p) => p.userId !== user.id);
    if (!others.length) return 0;
    const label = MEETING_TYPES.find((t) => t.key === m.type)?.label ?? 'Meeting';
    const when = `${shortDay(day)}${m.startTime ? ` at ${m.startTime}` : ''}`;
    const link = `/management/meetings/${m.id}`;
    await Promise.resolve().then(() => this.prisma.task.createMany({
      data: others.map((p) => ({
        title: `Meeting: ${m.title}`.slice(0, 200),
        description: `You are on the ${label.toLowerCase()} "${m.title}" on ${when}. Add your topics to its agenda: ${link}`,
        dueDate: m.meetingDate, dueTime: m.startTime ?? null,
        assignedToId: p.id, assigneeIds: [p.id], createdById: user.id,
        status: 'pending' as const, type: 'auto' as const, tag: 'general', priority: 'medium' as const,
        ...reminderSource.attend(m.id, p.id),
      })),
      skipDuplicates: true,
    })).catch((e) => this.logger.warn(`meeting ${m.id}: tasks for the people tagged were not made: ${(e as Error).message}`));
    for (const p of others) {
      if (!p.userId) continue;
      await this.notif?.createInAppFor(
        'meeting_tagged', p.userId, `📅 ${user.name ?? 'Somebody'} put you on a meeting`, `${m.title} — ${when}`, 'meeting_tagged', link,
      ).catch(() => null);
    }
    return others.length;
  }

  // ── Agenda items: anybody may bring a topic (owner, 2026-12-05) ─────────────
  /**
   * Add a topic. Anybody signed in may - "every person can add his own agenda", "every seller can
   * also share the agenda" - which is why this does not ask `assertCanManageRecords`. Adding one
   * closes the person's "send your agenda" reminder for this meeting.
   */
  async addAgendaItem(user: RequestUser, meetingId: string, dto: AgendaInput) {
    // staff only: an agency's own login is not in the company's meetings (read-only accounts are
    // refused every write by the roles guard already)
    assertInternal(user);
    await this.load(meetingId);
    const data = parseAgendaInput(dto);
    const agencyName = data.agencyId ? await this.agencyName(data.agencyId) : null;
    const count = await this.prisma.meetingAgendaItem.count({ where: { meetingId, deletedAt: null } });
    if (count >= MAX_AGENDA_ITEMS) throw new BadRequestException(`Up to ${MAX_AGENDA_ITEMS} topics on one meeting`);
    const row = await this.prisma.meetingAgendaItem.create({
      data: { meetingId, text: data.text!, topic: data.topic ?? 'other', agencyId: data.agencyId ?? null, addedById: user.id },
    });
    void this.audit.log(user.id, 'create', 'meeting_agenda_item', row.id, {
      meetingId, topic: row.topic, ...(row.agencyId ? { agencyId: row.agencyId, agencyName } : {}),
    });
    const me = await soft(() => this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } }), null);
    if (me) {
      await soft(() => this.prisma.task.updateMany({
        where: { ...reminderSource.agenda(meetingId, me.id), status: { notIn: ['done', 'cancelled'] } },
        data: { status: 'done', doneAt: new Date() },
      }), null);
    }
    return this.get(user, meetingId);
  }

  /** Change a topic: the person who added it, or somebody who manages the records. */
  async updateAgendaItem(user: RequestUser, meetingId: string, itemId: string, dto: AgendaInput) {
    const item = await this.loadAgendaItem(user, meetingId, itemId);
    const data = parseAgendaInput(dto, true);
    if (data.agencyId) await this.agencyName(data.agencyId);
    await this.prisma.meetingAgendaItem.update({ where: { id: itemId }, data });
    const diff = auditChanges(item, data, { lengthOnly: ['text'] });
    if (diff.changes.length) {
      auditQuietly(() => this.audit.log(user.id, 'update', 'meeting_agenda_item', itemId, { meetingId, ...diff }));
    }
    return this.get(user, meetingId);
  }

  async removeAgendaItem(user: RequestUser, meetingId: string, itemId: string) {
    const item = await this.loadAgendaItem(user, meetingId, itemId);
    await this.prisma.meetingAgendaItem.update({ where: { id: itemId }, data: { deletedAt: new Date(), deletedById: user.id } });
    void this.audit.log(user.id, 'delete', 'meeting_agenda_item', itemId, { meetingId, topic: item.topic, soft: true });
    return this.get(user, meetingId);
  }

  private async loadAgendaItem(user: RequestUser, meetingId: string, itemId: string) {
    await this.load(meetingId);
    const item = await this.prisma.meetingAgendaItem.findUnique({ where: { id: itemId } });
    if (!item || item.deletedAt || item.meetingId !== meetingId) throw new NotFoundException('Topic not found');
    if (item.addedById !== user.id && !(await mayManageRecords(this.prisma, user))) {
      throw new ForbiddenException('Only the person who added this topic, or a manager, can change it');
    }
    return item;
  }

  private async agencyName(id: string): Promise<string> {
    const a = await this.prisma.agency.findUnique({ where: { id }, select: { name: true } });
    if (!a) throw new BadRequestException('That agency was not found - choose it again');
    return a.name;
  }

  // ── What the Monday meeting looks at (owner, 2026-12-05) ────────────────────
  /**
   * "in monday meeting we need to see the weekly agency plan which agency they going to meet this
   * week ... and the report of last week sales and agency and data performance". Read live, so it
   * is up to date whenever the page is opened ("daily will update").
   *
   * This week = Monday to Sunday of the meeting's day; last week = the seven days before. Each
   * figure carries what it counted, so the page can list it and open each record.
   */
  async briefing(user: RequestUser, id: string) {
    const m = await this.load(id);
    // The caller's sight (owner, 2026-12-10 — common/customer-sight.ts). A manager sees every seller's
    // plans and every booking, as before. Anyone else: the plans they (or the team they lead) made and
    // the plans at agencies in their sight; the bookings in their sight. It used to show every seller's
    // week of agency plans and last week's bookings, customer names included, to anybody signed in.
    // The office-visit, call and new-lead figures are counts with no names and stay company-wide.
    const sight = await this.sight.sightFor(user);
    const ids = await sightIds(this.prisma, sight);
    const plansInSight = ids.all ? null : { OR: [{ employeeId: { in: ids.employeeIds } }, { agency: agencySightWhere(sight)! }] };
    const dealsInSight = dealSightWhere(ids);
    const day = dayOut(m.meetingDate)!;
    const week = weekOf(day);
    const last = weekOf(addDays(week.from, -7));
    const d = (k: string) => new Date(`${k}T00:00:00.000Z`);
    const at = { gte: bangkokStart(last.from), lt: bangkokStart(addDays(last.to, 1)) };
    type PlanRow = {
      id: string; planDate: Date; status: string; actionType: string | null; note: string | null; employeeId: string;
      employee: { name: string; photoUrl: string | null } | null; agency: { id: string; name: string } | null;
    };
    const planSelect = {
      id: true, planDate: true, status: true, actionType: true, note: true, employeeId: true,
      employee: { select: { name: true, photoUrl: true } }, agency: { select: { id: true, name: true } },
    };
    const [plans, lastPlans, bookings, officeVisits, calls, leads] = await Promise.all([
      soft(() => this.prisma.visitPlan.findMany({
        where: { planDate: { gte: d(week.from), lte: d(week.to) }, status: { not: 'cancelled' }, ...(plansInSight ? { AND: [plansInSight] } : {}) },
        select: planSelect, orderBy: [{ planDate: 'asc' }], take: 3000,
      }) as Promise<PlanRow[]>, [] as PlanRow[]),
      soft(() => this.prisma.visitPlan.findMany({
        where: { planDate: { gte: d(last.from), lte: d(last.to) }, ...(plansInSight ? { AND: [plansInSight] } : {}) },
        select: { status: true, employeeId: true, employee: { select: { name: true } } }, take: 5000,
      }), [] as { status: string; employeeId: string; employee: { name: string } | null }[]),
      soft(() => this.prisma.booking.findMany({
        where: { bookingDate: { gte: d(last.from), lte: d(last.to) }, deletedAt: null, ...(dealsInSight ? { AND: [dealsInSight] } : {}) },
        select: { id: true, customerName: true, projectName: true, sellingPrice: true, status: true, bookingDate: true, saleId: true },
        orderBy: { bookingDate: 'asc' }, take: 500,
      }), [] as { id: string; customerName: string | null; projectName: string | null; sellingPrice: number | null; status: string; bookingDate: Date | null; saleId: string | null }[]),
      soft(() => this.prisma.officeVisit.count({ where: { visitAt: at, deletedAt: null } }), 0),
      soft(() => this.prisma.callHistory.count({ where: { createdAt: at } }), 0),
      soft(() => this.prisma.customerLead.findMany({
        where: { createdAt: at, dataScope: { not: 'legacy' } }, select: { leadType: true }, take: 20000,
      }), [] as { leadType: string | null }[]),
    ]);

    // this week, by seller: how many, which agencies, and what they wrote as the focus
    const bySeller = new Map<string, {
      employeeId: string; name: string; photoUrl: string | null; planned: number; done: number;
      agencies: { id: string; name: string }[]; plans: { id: string; day: string; agency: string | null; purpose: string | null; note: string | null; status: string }[];
    }>();
    for (const p of plans) {
      const s = bySeller.get(p.employeeId) ?? {
        employeeId: p.employeeId, name: p.employee?.name ?? 'Former staff member', photoUrl: p.employee?.photoUrl ?? null,
        planned: 0, done: 0, agencies: [], plans: [],
      };
      s.planned += 1;
      if (p.status === 'done') s.done += 1;
      if (p.agency && !s.agencies.some((a) => a.id === p.agency!.id)) s.agencies.push(p.agency);
      if (s.plans.length < 60) {
        s.plans.push({ id: p.id, day: dayOut(p.planDate)!, agency: p.agency?.name ?? null, purpose: p.actionType, note: p.note, status: p.status });
      }
      bySeller.set(p.employeeId, s);
    }

    const lastBySeller = new Map<string, { name: string; planned: number; done: number }>();
    for (const p of lastPlans) {
      const s = lastBySeller.get(p.employeeId) ?? { name: p.employee?.name ?? 'Former staff member', planned: 0, done: 0 };
      if (p.status !== 'cancelled') s.planned += 1;
      if (p.status === 'done') s.done += 1;
      lastBySeller.set(p.employeeId, s);
    }
    const saleIds = [...new Set(bookings.map((b) => b.saleId).filter(Boolean) as string[])];
    const sellers = saleIds.length
      ? await soft(() => this.prisma.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true } }), [] as { id: string; name: string }[])
      : [];
    const sellerName = new Map(sellers.map((s) => [s.id, s.name]));
    const leadTypes: Record<string, number> = {};
    for (const l of leads) { const k = l.leadType || 'unspecified'; leadTypes[k] = (leadTypes[k] ?? 0) + 1; }

    return {
      meetingDay: day,
      thisWeek: {
        ...week,
        planned: plans.length,
        sellers: [...bySeller.values()].sort((a, b) => b.planned - a.planned),
      },
      lastWeek: {
        ...last,
        plans: {
          planned: lastPlans.filter((p) => p.status !== 'cancelled').length,
          done: lastPlans.filter((p) => p.status === 'done').length,
          bySeller: [...lastBySeller.entries()].map(([employeeId, s]) => ({ employeeId, ...s })).sort((a, b) => b.done - a.done),
        },
        bookings: {
          count: bookings.length,
          value: bookings.reduce((s, b) => s + (b.sellingPrice ?? 0), 0),
          rows: bookings.map((b) => ({
            id: b.id, customerName: b.customerName, projectName: b.projectName, price: b.sellingPrice, status: b.status,
            day: dayOut(b.bookingDate), seller: b.saleId ? sellerName.get(b.saleId) ?? null : null,
          })),
        },
        officeVisits, calls,
        leads: { total: leads.length, byType: leadTypes },
      },
    };
  }

  /** Soft delete. Its action items and files stay, unreachable while the meeting is deleted. */
  async remove(user: RequestUser, id: string) {
    await assertCanManageRecords(this.prisma, user);
    const before = await this.load(id);
    await this.prisma.meeting.update({ where: { id }, data: { deletedAt: new Date(), deletedById: user.id } });
    void this.audit.log(user.id, 'delete', 'meeting', id, {
      type: before.type, title: before.title, meetingDate: dayOut(before.meetingDate), soft: true,
    });
    return { ok: true };
  }

  // ── Action items ─────────────────────────────────────────────────────────
  async addActionItem(user: RequestUser, meetingId: string, dto: ActionInput) {
    await assertCanManageRecords(this.prisma, user);
    await this.load(meetingId);
    const data = parseActionInput(dto);
    if (data.responsibleId) await this.assertEmployee(data.responsibleId);
    const count = await this.prisma.meetingActionItem.count({ where: { meetingId, deletedAt: null } });
    if (count >= MAX_ACTION_ITEMS) throw new BadRequestException(`Up to ${MAX_ACTION_ITEMS} action items`);
    const row = await this.prisma.meetingActionItem.create({
      data: {
        meetingId, text: data.text!, responsibleId: data.responsibleId ?? null, dueDate: data.dueDate ?? null,
        sortOrder: count, createdById: user.id,
      },
    });
    void this.audit.log(user.id, 'create', 'meeting_action_item', row.id, { meetingId, text: row.text });
    return this.get(user, meetingId);
  }

  async updateActionItem(user: RequestUser, meetingId: string, itemId: string, dto: ActionInput) {
    await assertCanManageRecords(this.prisma, user);
    const item = await this.loadItem(meetingId, itemId);
    const data = parseActionInput(dto, true);
    if (data.responsibleId) await this.assertEmployee(data.responsibleId);
    await this.prisma.meetingActionItem.update({ where: { id: itemId }, data });
    const diff = auditChanges(
      { ...item, dueDate: item.dueDate ? dayOut(item.dueDate) : null },
      { ...data, ...(data.dueDate ? { dueDate: dayOut(data.dueDate) } : {}) },
    );
    if (diff.changes.length) {
      auditQuietly(() => this.audit.log(user.id, 'update', 'meeting_action_item', itemId, { meetingId, title: data.text ?? item.text, ...diff }));
    }
    return this.get(user, meetingId);
  }

  /** Soft delete. A task already made from it is NOT touched - it is somebody's work now. */
  async removeActionItem(user: RequestUser, meetingId: string, itemId: string) {
    await assertCanManageRecords(this.prisma, user);
    const item = await this.loadItem(meetingId, itemId);
    await this.prisma.meetingActionItem.update({
      where: { id: itemId }, data: { deletedAt: new Date(), deletedById: user.id },
    });
    void this.audit.log(user.id, 'delete', 'meeting_action_item', itemId, {
      meetingId, text: item.text, taskId: item.taskId, soft: true,
    });
    return this.get(user, meetingId);
  }

  /**
   * Remember which Management task an action item became. The task itself was created through
   * `POST /management/tasks`; this only stores its id - ONCE.
   *
   * The claim is a conditional update (`taskId IS NULL`), so two clicks that both got this far
   * cannot both win; the unique index on task_id is the backstop. The loser is refused with the id
   * that is already there, so the page can show the existing link instead of an error it cannot act on.
   */
  async linkTask(user: RequestUser, meetingId: string, itemId: string, taskId: unknown) {
    await assertCanManageRecords(this.prisma, user);
    if (typeof taskId !== 'string' || !taskId.trim()) throw new BadRequestException('Which task?');
    const item = await this.loadItem(meetingId, itemId);
    if (item.taskId) {
      throw new ConflictException({ message: 'This action item is already a task', taskId: item.taskId });
    }
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, select: { id: true } });
    if (!task) throw new NotFoundException('Task not found');
    let claimed: { count: number };
    try {
      claimed = await this.prisma.meetingActionItem.updateMany({
        where: { id: itemId, meetingId, taskId: null, deletedAt: null },
        data: { taskId },
      });
    } catch (e) {
      // P2002: that task is already linked to a different action item.
      if ((e as { code?: string })?.code === 'P2002') throw new ConflictException('That task is already linked to another action item');
      throw e;
    }
    if (claimed.count === 0) {
      const now = await this.prisma.meetingActionItem.findUnique({ where: { id: itemId }, select: { taskId: true } });
      throw new ConflictException({ message: 'This action item is already a task', taskId: now?.taskId ?? null });
    }
    void this.audit.log(user.id, 'update', 'meeting_action_item', itemId, { meetingId, action: 'link_task', taskId });
    return this.get(user, meetingId);
  }

  // ── helpers ──────────────────────────────────────────────────────────────
  private async load(id: string) {
    const m = await this.prisma.meeting.findUnique({ where: { id } });
    if (!m || m.deletedAt) throw new NotFoundException('Meeting not found');
    return m;
  }

  private async loadItem(meetingId: string, itemId: string) {
    await this.load(meetingId);
    const item = await this.prisma.meetingActionItem.findUnique({ where: { id: itemId } });
    if (!item || item.deletedAt || item.meetingId !== meetingId) throw new NotFoundException('Action item not found');
    return item;
  }

  /** Attendees are EMPLOYEE ids. Unknown ids are dropped rather than stored as ghosts. */
  private async knownEmployees(ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const found = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true } });
    const ok = new Set(found.map((e) => e.id));
    return ids.filter((i) => ok.has(i));
  }

  private async assertEmployee(id: string) {
    const e = await this.prisma.employee.findUnique({ where: { id }, select: { id: true } });
    if (!e) throw new BadRequestException('The responsible person was not found - choose them again');
  }
}
