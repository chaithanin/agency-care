import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  MEETING_TYPES, MeetingsService, parseActionInput, parseDay, parseMeetingInput,
} from '../../src/meetings/meetings.service';
import { AttachmentsService } from '../../src/attachments/attachments.service';

/**
 * Meetings on the Management page (owner, 2026-11-30): morning and weekly meetings - agenda,
 * minutes, attendees, files, and action items that become Management tasks with one click.
 *
 * The task is created by the EXISTING `POST /management/tasks`; this module only stores the id it
 * returned, ONCE. Same permission rule as Company Documents. Deletes are soft and recorded.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');
type Row = Record<string, any>;

const MANAGER = { id: 'u-boss', role: 'manager', activeRole: 'manager' } as never;
const BUSINESSMAN = { id: 'u-biz', role: 'sales', activeRole: 'sales' } as never;
const SALES = { id: 'u-sale', role: 'sales', activeRole: 'sales' } as never;
const POSITIONS: Record<string, string> = { 'u-biz': 'businessman', 'u-sale': 'sales' };

function make(opts: { item?: Row; claimCount?: number; task?: Row | null; meeting?: Row } = {}) {
  const meeting = opts.meeting ?? {
    id: 'm1', type: 'morning', title: 'Morning meeting', meetingDate: new Date('2026-11-30T00:00:00Z'), startTime: '08:30',
    attendeeIds: ['e1'], agenda: null, minutes: null, createdById: 'u-boss', createdAt: new Date(), updatedAt: new Date(),
    deletedAt: null, actionItems: [],
  };
  let item: Row = opts.item ?? { id: 'a1', meetingId: 'm1', text: 'Call the bank', responsibleId: 'e1', taskId: null, deletedAt: null };
  const audits: unknown[][] = [];
  const updates: Row[] = [];
  const updateMany = jest.fn(async (a: Row) => {
    if (opts.claimCount !== undefined) return { count: opts.claimCount };
    if (item.taskId) return { count: 0 };
    item = { ...item, ...a.data };
    return { count: 1 };
  });
  const prisma = {
    employee: {
      findFirst: jest.fn(async (a: Row) => ({ position: POSITIONS[a.where.userId] ?? null })),
      findMany: jest.fn(async (a: Row) => (a.where.id.in as string[]).filter((i) => i.startsWith('e')).map((id) => ({ id, name: `Name ${id}`, position: 'sales', userId: `u-${id}` }))),
      findUnique: jest.fn(async (a: Row) => (String(a.where.id).startsWith('e') ? { id: a.where.id } : null)),
    },
    meeting: {
      findUnique: jest.fn(async () => ({ ...meeting, actionItems: [item] })),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(async (a: Row) => ({ id: 'm-new', ...a.data, meetingDate: a.data.meetingDate })),
      update: jest.fn(async (a: Row) => { updates.push({ model: 'meeting', ...a }); return meeting; }),
    },
    meetingActionItem: {
      findUnique: jest.fn(async () => item),
      updateMany,
      update: jest.fn(async (a: Row) => { updates.push({ model: 'item', ...a }); return item; }),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(async (a: Row) => ({ id: 'a-new', ...a.data })),
    },
    task: {
      findUnique: jest.fn().mockResolvedValue(opts.task === undefined ? { id: 't1' } : opts.task),
      findMany: jest.fn().mockResolvedValue([{ id: 't1', title: 'Call the bank', status: 'pending' }]),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ name: 'Nina' }) },
  };
  const audit = { log: jest.fn(async (...a: unknown[]) => { audits.push(a); }) };
  const svc = new MeetingsService(prisma as never, audit as never);
  return { svc, prisma, audits, updates, updateMany, getItem: () => item };
}

describe('the input', () => {
  it('the three meeting types the owner named', () => {
    expect(MEETING_TYPES.map((t) => t.key)).toEqual(['morning', 'weekly', 'other']);
  });

  it('a date is a calendar day, and a time is HH:MM', () => {
    expect(parseDay('2026-11-30', 'date').toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(() => parseDay('2026-02-30', 'date')).toThrow(/not a real date/);
    expect(() => parseMeetingInput({ type: 'morning', title: 'x', meetingDate: '2026-11-30', startTime: '8:30pm' })).toThrow(/08:30/);
    expect(parseMeetingInput({ type: 'weekly', title: ' Weekly ', meetingDate: '2026-11-30', startTime: '10:00', attendeeIds: ['e1', 'e1', ' e2 '] }))
      .toMatchObject({ type: 'weekly', title: 'Weekly', startTime: '10:00', attendeeIds: ['e1', 'e2'] });
  });

  it('refuses an unknown type', () => {
    expect(() => parseMeetingInput({ type: 'party', title: 'x', meetingDate: '2026-11-30' })).toThrow(/type/);
  });

  it('an action item needs words; who and when are optional', () => {
    expect(() => parseActionInput({ text: ' ' })).toThrow(/needs to be done/);
    expect(parseActionInput({ text: 'Do it', responsibleId: '', dueDate: '' })).toEqual({ text: 'Do it', responsibleId: null, dueDate: null });
  });
});

describe('who may write', () => {
  it('a Businessman (a POSITION, role sales) creates a meeting', async () => {
    const { svc, prisma } = make();
    await svc.create(BUSINESSMAN, { type: 'morning', title: 'Morning meeting', meetingDate: '2026-11-30', attendeeIds: ['e1', 'ghost'] });
    const data = (prisma.meeting.create as jest.Mock).mock.calls[0][0].data;
    // attendees are EMPLOYEE ids, and an id that is no employee is dropped rather than stored
    expect(data.attendeeIds).toEqual(['e1']);
  });

  it('plain sales is refused everywhere it could write', async () => {
    const { svc, prisma, updateMany } = make();
    await expect(svc.create(SALES, { type: 'morning', title: 'x', meetingDate: '2026-11-30' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.update(SALES, 'm1', { title: 'y' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.remove(SALES, 'm1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.addActionItem(SALES, 'm1', { text: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.removeActionItem(SALES, 'm1', 'a1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.linkTask(SALES, 'm1', 'a1', 't1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.meeting.create).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('plain sales reads', async () => {
    const { svc } = make();
    await expect(svc.get(SALES, 'm1')).resolves.toMatchObject({ id: 'm1', meetingDate: '2026-11-30' });
  });
});

describe('"Make it a task" stores the task once', () => {
  it('stores the id the task route returned, with a conditional claim', async () => {
    const { svc, updateMany, getItem, audits } = make();
    await svc.linkTask(MANAGER, 'm1', 'a1', 't1');
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', meetingId: 'm1', taskId: null, deletedAt: null },
      data: { taskId: 't1' },
    });
    expect(getItem().taskId).toBe('t1');
    expect(audits).toContainEqual(['u-boss', 'update', 'meeting_action_item', 'a1', expect.objectContaining({ action: 'link_task', taskId: 't1' })]);
  });

  it('a second attempt is refused with the id that is already there', async () => {
    const { svc, updateMany } = make({ item: { id: 'a1', meetingId: 'm1', text: 'x', taskId: 't1', deletedAt: null } });
    const err = await svc.linkTask(MANAGER, 'm1', 'a1', 't2').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({ taskId: 't1' });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('two clicks that both got past the first check: the one that loses the claim is refused', async () => {
    const { svc } = make({ claimCount: 0 });
    await expect(svc.linkTask(MANAGER, 'm1', 'a1', 't1')).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses a task id that is no task', async () => {
    const { svc, updateMany } = make({ task: null });
    await expect(svc.linkTask(MANAGER, 'm1', 'a1', 'nope')).rejects.toThrow(/Task not found/);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('the detail shows the linked task with its status', async () => {
    const { svc } = make({ item: { id: 'a1', meetingId: 'm1', text: 'x', responsibleId: 'e1', taskId: 't1', deletedAt: null } });
    const m = await svc.get(SALES, 'm1');
    expect(m.actionItems[0]).toMatchObject({ taskId: 't1', task: { id: 't1', status: 'pending' }, responsibleName: 'Name e1' });
  });
});

describe('deleting is recorded', () => {
  it('a meeting: soft, with who and when, and in the audit log', async () => {
    const { svc, updates, audits } = make();
    await svc.remove(MANAGER, 'm1');
    expect(updates[0]).toMatchObject({ model: 'meeting', where: { id: 'm1' } });
    expect(updates[0].data.deletedById).toBe('u-boss');
    expect(updates[0].data.deletedAt).toBeInstanceOf(Date);
    expect(audits).toContainEqual(['u-boss', 'delete', 'meeting', 'm1', expect.objectContaining({ soft: true })]);
  });

  it('an action item: soft too, and the task made from it is not touched', async () => {
    const { svc, updates, audits, prisma } = make({ item: { id: 'a1', meetingId: 'm1', text: 'x', taskId: 't1', deletedAt: null } });
    await svc.removeActionItem(BUSINESSMAN, 'm1', 'a1');
    expect(updates[0]).toMatchObject({ model: 'item', where: { id: 'a1' }, data: { deletedById: 'u-biz' } });
    expect(audits).toContainEqual(['u-biz', 'delete', 'meeting_action_item', 'a1', expect.objectContaining({ taskId: 't1', soft: true })]);
    expect((prisma.task as Row).update).toBeUndefined();
  });
});

describe('meeting files are the shared attachments', () => {
  const db = () => ({
    companyDocument: { findUnique: jest.fn().mockResolvedValue(null) },
    meeting: { findUnique: jest.fn().mockResolvedValue({ deletedAt: null }) },
    employee: { findFirst: jest.fn(async (a: Row) => ({ position: POSITIONS[a.where.userId] ?? null })) },
    attachment: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), create: jest.fn().mockResolvedValue({ id: 'f', entity: 'meeting', entityId: 'm1', name: 'a', size: 1, createdAt: new Date() }) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  });
  const storage = { savePrivate: jest.fn().mockResolvedValue({ path: 'x' }) };
  const file = { buffer: Buffer.from('x'), originalname: 'slides.pdf', mimetype: 'application/pdf', size: 1 };

  it('sales reads, a Businessman adds, sales cannot add', async () => {
    const svc = new AttachmentsService(db() as never, storage as never);
    await expect(svc.list({ userId: 'u-sale', role: 'sales' }, 'meeting', 'm1')).resolves.toEqual([]);
    await expect(svc.add({ userId: 'u-biz', role: 'sales' }, 'meeting', 'm1', file)).resolves.toBeTruthy();
    await expect(svc.add({ userId: 'u-sale', role: 'sales' }, 'meeting', 'm1', file)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('the startup migration', () => {
  const PRISMA = SRC('api', 'src', 'prisma', 'prisma.service.ts');
  it('creates both tables, the one-task-per-item index, and logs that they are ready', () => {
    expect(PRISMA).toContain('CREATE TABLE IF NOT EXISTS "meetings"');
    expect(PRISMA).toContain('CREATE TABLE IF NOT EXISTS "meeting_action_items"');
    expect(PRISMA).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "meeting_action_items_task_id_key" ON "meeting_action_items" ("task_id")');
    expect(PRISMA).toContain("this.logger.log('Company documents and meetings tables ready')");
  });

  it('the models are in the Prisma schema and the module is registered', () => {
    const schema = SRC('api', 'prisma', 'schema.prisma');
    expect(schema).toContain('@@map("meetings")');
    expect(schema).toContain('@@map("meeting_action_items")');
    expect(schema).toMatch(/taskId\s+String\?\s+@unique @map\("task_id"\)/);
    expect(SRC('api', 'src', 'app.module.ts')).toContain('MeetingsModule,');
  });
});

describe('the web', () => {
  const APP = SRC('web', 'src', 'App.tsx');
  const MGMT = SRC('web', 'src', 'pages', 'management', 'mgmt.ts');
  const NAV = SRC('web', 'src', 'pages', 'management', 'MgmtNav.tsx');
  const DETAIL = SRC('web', 'src', 'pages', 'management', 'MeetingDetailPage.tsx');

  it('has both routes in BOTH branches', () => {
    expect(APP.match(/<Route path="\/management\/meetings" element={<MgmtMeetingsPage \/>} \/>/g)).toHaveLength(2);
    expect(APP.match(/<Route path="\/management\/meetings\/:id" element={<MgmtMeetingDetailPage \/>} \/>/g)).toHaveLength(2);
  });

  it('has a Meetings button, and the nav shows salespeople only the buttons they have a route for', () => {
    expect(MGMT).toContain("{ to: '/management/meetings', label: 'Meetings', everyone: true }");
    expect(NAV).toContain('isAboveSales(user) ? MENU : MENU.filter((m) => m.everyone)');
  });

  it('"Make it a task" goes through the existing task route, then stores the id', () => {
    const i = DETAIL.indexOf('const makeTask = async');
    const body = DETAIL.slice(i, i + 1600);
    expect(body).toContain("api.post<{ id: string }>('/management/tasks', {");
    expect(body).toContain('assignedToId: a.responsibleId');
    expect(body).toContain('`/meetings/${id}/action-items/${a.id}/task`, { taskId: task.id }');
    // Ordered: the task first, then the link.
    expect(body.indexOf("'/management/tasks'")).toBeLessThan(body.indexOf('/task`, { taskId'));
  });

  it('a linked item shows the task instead of the button', () => {
    expect(DETAIL).toContain('to={`/management/tasks/${a.taskId}`}');
    expect(DETAIL).toContain('{a.taskId ? (');
  });
});
