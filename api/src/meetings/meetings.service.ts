import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditQuietly } from '../audit/audit-changes';
import { assertCanManageRecords, mayManageRecords } from '../common/mgmt-records-access';
import type { RequestUser } from '../common/current-user.decorator';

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
export const MEETING_TYPES = [
  { key: 'morning', label: 'Morning meeting' },
  { key: 'weekly', label: 'Weekly meeting' },
  { key: 'other', label: 'Other meeting' },
] as const;
export type MeetingType = (typeof MEETING_TYPES)[number]['key'];
export const isMeetingType = (v: unknown): v is MeetingType =>
  typeof v === 'string' && MEETING_TYPES.some((t) => t.key === v);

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
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  types() { return MEETING_TYPES; }

  async access(user: RequestUser) {
    return { canManage: await mayManageRecords(this.prisma, user) };
  }

  async list(_user: RequestUser, q: { type?: string; search?: string }) {
    const where: Record<string, unknown> = { deletedAt: null };
    if (q.type) {
      if (!isMeetingType(q.type)) throw new BadRequestException('Unknown meeting type');
      where.type = q.type;
    }
    const search = (q.search ?? '').trim().slice(0, 100);
    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { agenda: { contains: search, mode: 'insensitive' } },
        { minutes: { contains: search, mode: 'insensitive' } },
      ];
    }
    const rows = await this.prisma.meeting.findMany({
      where: where as never,
      orderBy: [{ meetingDate: 'desc' }, { startTime: 'desc' }, { createdAt: 'desc' }],
      take: MEETING_LIST_CAP + 1,
      include: { actionItems: { where: { deletedAt: null }, select: { id: true, taskId: true } } },
    });
    const capped = rows.length > MEETING_LIST_CAP;
    return {
      rows: rows.slice(0, MEETING_LIST_CAP).map((m) => ({
        id: m.id, type: m.type, title: m.title,
        meetingDate: dayOut(m.meetingDate), startTime: m.startTime,
        attendeeCount: m.attendeeIds.length,
        actionItemCount: m.actionItems.length,
        linkedTaskCount: m.actionItems.filter((a) => !!a.taskId).length,
        createdAt: m.createdAt,
      })),
      capped,
      cap: MEETING_LIST_CAP,
    };
  }

  async get(_user: RequestUser, id: string) {
    const m = await this.prisma.meeting.findUnique({
      where: { id },
      include: { actionItems: { where: { deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } },
    });
    if (!m || m.deletedAt) throw new NotFoundException('Meeting not found');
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
      createdById: m.createdById, createdByName: creator?.name ?? null,
      createdAt: m.createdAt, updatedAt: m.updatedAt,
    };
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
    return this.get(user, id);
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
