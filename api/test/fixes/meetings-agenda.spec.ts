import { readFileSync } from 'fs';
import { join } from 'path';
import {
  AGENDA_TOPICS, addDays, mondayOf, newlyTagged, nextMonday, parseAgendaInput, reminderSource, weekOf,
} from '../../src/meetings/meeting-week.rules';
import { MeetingsService } from '../../src/meetings/meetings.service';
import { MeetingRemindersService } from '../../src/meetings/meeting-reminders.service';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';

/**
 * Meetings (owner, 2026-12-05): tag people (rung, and a task), everybody brings their own topics for a
 * department and an agency, Friday and Saturday reminders for the Monday agenda and for sellers'
 * next-week plans, and the Monday meeting shows this week's plans and last week's figures.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');

describe('the week around a Monday meeting', () => {
  it('a week runs Monday to Sunday; a Sunday belongs to the week before', () => {
    expect(mondayOf('2026-12-09')).toBe('2026-12-07'); // Wed
    expect(mondayOf('2026-12-07')).toBe('2026-12-07'); // Mon
    expect(mondayOf('2026-12-13')).toBe('2026-12-07'); // Sun
    expect(weekOf('2026-12-07')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('Friday and Saturday reminders are for the Monday after', () => {
    expect(nextMonday('2026-12-11')).toBe('2026-12-14'); // Fri
    expect(nextMonday('2026-12-12')).toBe('2026-12-14'); // Sat
  });
  it('the people to tell are only the ones newly on it', () => {
    expect(newlyTagged(['a', 'b'], ['b', 'c', 'c', 'd'])).toEqual(['c', 'd']);
    expect(newlyTagged(['a'], ['a'])).toEqual([]);
  });
  it('a reminder task is made once per person: the source pair is unique on a task', () => {
    expect(reminderSource.agenda('m1', 'e1')).toEqual({ sourceType: 'meeting_agenda', sourceId: 'm1:e1' });
    expect(reminderSource.weekPlan('2026-12-14', 'e1')).toEqual({ sourceType: 'week_plan', sourceId: '2026-12-14:e1' });
    expect(read('api', 'prisma', 'schema.prisma')).toContain('@@unique([sourceType, sourceId])');
  });
  it('a topic is for a department; NEGATIVE - an empty topic or an unknown department is refused', () => {
    expect(AGENDA_TOPICS.map((t) => t.key)).toEqual(['sales', 'agency', 'marketing', 'management', 'admin', 'finance', 'other']);
    expect(parseAgendaInput({ text: ' New promotion ', topic: 'marketing', agencyId: 'ag1' })).toEqual({ text: 'New promotion', topic: 'marketing', agencyId: 'ag1' });
    expect(parseAgendaInput({ text: 'x' })).toEqual({ text: 'x', topic: 'other' });
    expect(() => parseAgendaInput({ text: '  ' })).toThrow(/write the topic/);
    expect(() => parseAgendaInput({ text: 'x', topic: 'party' })).toThrow(/department/);
  });
});

const SELLER = { id: 'u-sam', role: 'sales', activeRole: 'sales', name: 'Sam' } as never;
const BOSS = { id: 'u-boss', role: 'manager', activeRole: 'manager', name: 'Boss' } as never;

function meetingDb(opts: { meetingDate?: string; attendeeIds?: string[]; item?: Record<string, unknown> } = {}) {
  const created: any[] = [];
  const tasks: any[] = [];
  const closed: any[] = [];
  const notified: { userId: string; key: string; type: string }[] = [];
  const meeting = {
    id: 'm1', type: 'weekly', title: 'Monday meeting', meetingDate: new Date(`${opts.meetingDate ?? '2099-01-05'}T00:00:00.000Z`),
    startTime: '09:00', attendeeIds: opts.attendeeIds ?? ['e-boss'], agenda: null, minutes: null, deletedAt: null,
    createdById: 'u-boss', createdAt: new Date(), updatedAt: new Date(), actionItems: [],
  };
  const prisma: any = {
    meeting: { findUnique: async () => meeting, update: async () => meeting },
    meetingAgendaItem: {
      count: async () => 0,
      create: async (a: any) => { created.push(a.data); return { id: 'ai1', ...a.data }; },
      findMany: async () => [],
      findUnique: async () => opts.item ?? null,
      update: async () => ({}),
    },
    employee: {
      findFirst: async (a: any) => (a.where.userId === 'u-sam' ? { id: 'e-sam', position: 'sales' } : { id: 'e-boss', position: 'manager' }),
      findMany: async (a: any) => (a.where.id.in as string[]).map((id) => ({ id, userId: id === 'e-boss' ? 'u-boss' : `u-${id.slice(2)}` })),
    },
    agency: { findUnique: async (a: any) => (a.where.id === 'ag1' ? { name: 'Phuket Homes' } : null), findMany: async () => [] },
    task: {
      updateMany: async (a: any) => { closed.push(a); return { count: 1 }; },
      createMany: async (a: any) => { tasks.push(...a.data); return { count: a.data.length }; },
      findMany: async () => [],
    },
    user: { findUnique: async () => ({ name: 'Boss' }), findMany: async () => [] },
  };
  const notif = { createInAppFor: async (key: string, userId: string, _t: string, _b: string, type: string) => { notified.push({ userId, key, type }); return { id: 'n' }; } };
  const svc = new MeetingsService(prisma, { log: async () => undefined } as never, notif as never);
  return { svc, created, tasks, closed, notified };
}

describe('everybody brings their own topics', () => {
  it('a seller adds a topic about an agency, and their agenda reminder closes', async () => {
    const t = meetingDb();
    await t.svc.addAgendaItem(SELLER, 'm1', { text: 'Phuket Homes wants a training', topic: 'agency', agencyId: 'ag1' });
    expect(t.created).toEqual([{ meetingId: 'm1', text: 'Phuket Homes wants a training', topic: 'agency', agencyId: 'ag1', addedById: 'u-sam' }]);
    expect(t.closed[0].where).toMatchObject({ sourceType: 'meeting_agenda', sourceId: 'm1:e-sam', status: { notIn: ['done', 'cancelled'] } });
    expect(t.closed[0].data.status).toBe('done');
  });
  it('NEGATIVE - an agency login cannot, and an unknown agency is refused', async () => {
    const t = meetingDb();
    await expect(t.svc.addAgendaItem({ id: 'u-ag', role: 'agency_user' } as never, 'm1', { text: 'x' })).rejects.toThrow(/agency accounts/);
    await expect(t.svc.addAgendaItem(SELLER, 'm1', { text: 'x', agencyId: 'nope' })).rejects.toThrow(/agency was not found/);
    expect(t.created).toEqual([]);
  });
  it('NEGATIVE - somebody else\'s topic can be changed by a manager only', async () => {
    const t = meetingDb({ item: { id: 'ai1', meetingId: 'm1', text: 'x', topic: 'sales', addedById: 'u-other', deletedAt: null } });
    await expect(t.svc.updateAgendaItem(SELLER, 'm1', 'ai1', { text: 'changed' })).rejects.toThrow(/Only the person who added/);
    await expect(t.svc.updateAgendaItem(BOSS, 'm1', 'ai1', { text: 'changed' })).resolves.toBeDefined();
  });
});

describe('people put on a meeting are rung and get a task', () => {
  it('the newly added ones, not the person adding them, on the meeting\'s day and time', async () => {
    const t = meetingDb({ attendeeIds: ['e-boss'] });
    await t.svc.update(BOSS, 'm1', { attendeeIds: ['e-boss', 'e-sam', 'e-ann'] });
    expect(t.tasks.map((x) => x.assignedToId)).toEqual(['e-sam', 'e-ann']);
    expect(t.tasks[0]).toMatchObject({ title: 'Meeting: Monday meeting', dueTime: '09:00', sourceType: 'meeting_attend', sourceId: 'm1:e-sam', tag: 'general' });
    expect(t.notified).toEqual([
      { userId: 'u-sam', key: 'meeting_tagged', type: 'meeting_tagged' },
      { userId: 'u-ann', key: 'meeting_tagged', type: 'meeting_tagged' },
    ]);
  });
  it('NEGATIVE - a meeting already past is a record, not an invitation: nobody is rung', async () => {
    const t = meetingDb({ meetingDate: '2020-01-06', attendeeIds: [] });
    await t.svc.update(BOSS, 'm1', { attendeeIds: ['e-sam'] });
    expect(t.tasks).toEqual([]);
    expect(t.notified).toEqual([]);
  });
  it('somebody taken off has their task cancelled with the reason', async () => {
    const t = meetingDb({ meetingDate: '2020-01-06', attendeeIds: ['e-boss', 'e-sam'] });
    await t.svc.update(BOSS, 'm1', { attendeeIds: ['e-boss'] });
    const c = t.closed.find((x) => x.data.status === 'cancelled');
    expect(c.where.sourceId).toEqual({ in: ['m1:e-sam'] });
    expect(c.data.reason).toBe('Taken off the meeting');
  });
});

function reminderDb(opts: { meeting?: { id: string } | null; topicsBy?: string[]; plannedSellers?: string[] }) {
  const tasks: any[] = [];
  const closed: any[] = [];
  const made: any[] = [];
  const rung: { userId: string; key: string; type: string }[] = [];
  const prisma: any = {
    user: { findMany: async () => [{ id: 'u-boss' }, { id: 'u-mia' }] },
    employee: {
      findMany: async (a: any) => (a.where.position
        ? [{ id: 'e-sam', userId: 'u-sam' }, { id: 'e-tom', userId: 'u-tom' }]
        : [{ id: 'e-boss', userId: 'u-boss' }, { id: 'e-mia', userId: 'u-mia' }]),
    },
    meeting: {
      findFirst: async () => opts.meeting ?? null,
      create: async (a: any) => { made.push(a.data); return { id: 'm-new' }; },
    },
    meetingAgendaItem: { findMany: async () => (opts.topicsBy ?? []).map((addedById) => ({ addedById })) },
    visitPlan: { findMany: async () => (opts.plannedSellers ?? []).map((employeeId) => ({ employeeId })) },
    task: {
      createMany: async (a: any) => { tasks.push(...a.data); return { count: a.data.length }; },
      updateMany: async (a: any) => { closed.push(a); return { count: a.where.sourceId.in.length }; },
    },
  };
  const notif = { createInAppFor: async (key: string, userId: string, _t: string, _b: string, type: string) => { rung.push({ userId, key, type }); return { id: 'n' }; } };
  const gate = { isOn: async () => true };
  return { svc: new MeetingRemindersService(prisma, notif as never, gate as never), tasks, closed, made, rung };
}

describe('Friday: send your agenda, plan next week', () => {
  const FRIDAY = new Date('2026-12-11T02:00:00Z'); // 09:00 Bangkok, Friday 11 Dec

  it('makes the Monday meeting if nobody has, with the managers on it', async () => {
    const t = reminderDb({ meeting: null });
    const r = await t.svc.friday(FRIDAY);
    expect(r.meetingId).toBe('m-new');
    expect(t.made[0]).toMatchObject({ type: 'weekly', startTime: '09:00', attendeeIds: ['e-boss', 'e-mia'] });
    expect(t.made[0].meetingDate.toISOString()).toBe('2026-12-14T00:00:00.000Z');
  });
  it('a task due Saturday 17:00 for each manager without a topic yet, and they are rung', async () => {
    const t = reminderDb({ meeting: { id: 'm1' }, topicsBy: ['u-mia'] });
    await t.svc.friday(FRIDAY);
    const agenda = t.tasks.filter((x) => x.sourceType === 'meeting_agenda');
    expect(agenda.map((x) => x.sourceId)).toEqual(['m1:e-boss']);
    expect(agenda[0].dueDate.toISOString().slice(0, 10)).toBe('2026-12-12');
    expect(agenda[0].dueTime).toBe('17:00');
    expect(t.rung).toContainEqual({ userId: 'u-boss', key: 'meeting_agenda_reminder', type: 'task_remind' });
    expect(t.rung).not.toContainEqual(expect.objectContaining({ userId: 'u-mia', key: 'meeting_agenda_reminder' }));
  });
  it('sellers with nothing planned next week get a task to plan it', async () => {
    const t = reminderDb({ meeting: { id: 'm1' }, plannedSellers: ['e-tom'] });
    await t.svc.friday(FRIDAY);
    const plans = t.tasks.filter((x) => x.sourceType === 'week_plan');
    expect(plans.map((x) => x.sourceId)).toEqual(['2026-12-14:e-sam']);
    expect(t.rung).toContainEqual({ userId: 'u-sam', key: 'week_plan_reminder', type: 'task_remind' });
  });
});

describe('Saturday: the last reminder', () => {
  const SATURDAY = new Date('2026-12-12T03:00:00Z');
  it('rings managers still without a topic; closes the plan task of sellers who planned', async () => {
    const t = reminderDb({ meeting: { id: 'm1' }, topicsBy: ['u-boss'], plannedSellers: ['e-sam'] });
    const r = await t.svc.saturday(SATURDAY);
    expect(r.managersReminded).toBe(1);
    expect(t.rung).toContainEqual({ userId: 'u-mia', key: 'meeting_agenda_reminder', type: 'task_remind' });
    expect(t.closed[0].where.sourceId).toEqual({ in: ['2026-12-14:e-sam'] });
    expect(t.rung).toContainEqual({ userId: 'u-tom', key: 'week_plan_reminder', type: 'task_remind' });
    expect(t.rung).not.toContainEqual(expect.objectContaining({ userId: 'u-sam' }));
  });
  it('NEGATIVE - Saturday never makes a meeting', async () => {
    const t = reminderDb({ meeting: null });
    await t.svc.saturday(SATURDAY);
    expect(t.made).toEqual([]);
  });
});

describe('the Monday meeting reads the week', () => {
  it('this week\'s plans by seller with their agencies; last week\'s bookings, visits and leads', async () => {
    const plan = (id: string, emp: string, name: string, agency: string, status = 'pending') => ({
      id, planDate: new Date('2026-12-08T00:00:00Z'), status, actionType: 'visit', note: 'Push the new project', employeeId: emp,
      employee: { name, photoUrl: null }, agency: { id: `ag-${agency}`, name: agency },
    });
    let n = 0;
    const prisma: any = {
      meeting: { findUnique: async () => ({ id: 'm1', meetingDate: new Date('2026-12-07T00:00:00Z'), deletedAt: null }) },
      visitPlan: {
        findMany: async () => (n++ === 0
          ? [plan('p1', 'e-sam', 'Sam', 'Phuket Homes'), plan('p2', 'e-sam', 'Sam', 'Patong Realty', 'done'), plan('p3', 'e-tom', 'Tom', 'Phuket Homes')]
          : [{ status: 'done', employeeId: 'e-sam', employee: { name: 'Sam' } }, { status: 'pending', employeeId: 'e-sam', employee: { name: 'Sam' } }, { status: 'cancelled', employeeId: 'e-tom', employee: { name: 'Tom' } }]),
      },
      booking: { findMany: async () => [{ id: 'b1', customerName: 'Mr. Lee', projectName: 'Sea View', sellingPrice: 5000000, status: 'booked', bookingDate: new Date('2026-12-02T00:00:00Z'), saleId: 'u-sam' }] },
      officeVisit: { count: async () => 4 },
      callHistory: { count: async () => 12 },
      customerLead: { findMany: async () => [{ leadType: 'online' }, { leadType: 'online' }, { leadType: 'walk_in' }] },
      user: { findMany: async () => [{ id: 'u-sam', name: 'Sam' }] },
    };
    const svc = new MeetingsService(prisma, {} as never);
    const b = await svc.briefing(BOSS, 'm1');
    expect(b.thisWeek).toMatchObject({ from: '2026-12-07', to: '2026-12-13', planned: 3 });
    expect(b.thisWeek.sellers.map((s) => [s.name, s.planned, s.done, s.agencies.length])).toEqual([['Sam', 2, 1, 2], ['Tom', 1, 0, 1]]);
    expect(b.lastWeek).toMatchObject({ from: '2026-11-30', to: '2026-12-06', officeVisits: 4, calls: 12 });
    expect(b.lastWeek.plans).toMatchObject({ planned: 2, done: 1 });
    expect(b.lastWeek.bookings).toMatchObject({ count: 1, value: 5000000 });
    expect(b.lastWeek.bookings.rows[0].seller).toBe('Sam');
    expect(b.lastWeek.leads).toEqual({ total: 3, byType: { online: 2, walk_in: 1 } });
  });
});

describe('wired', () => {
  it('the table, routes, jobs, switches and ring', () => {
    expect(read('api', 'src', 'prisma', 'prisma.service.ts')).toContain('CREATE TABLE IF NOT EXISTS "meeting_agenda_items"');
    const c = read('api', 'src', 'meetings', 'meetings.controller.ts');
    for (const r of ["@Get('agenda-topics')", "@Get(':id/briefing')", "@Post(':id/agenda-items')", "@Patch(':id/agenda-items/:itemId')", "@Delete(':id/agenda-items/:itemId')"]) {
      expect(c).toContain(r);
    }
    expect(c.indexOf("@Get('agenda-topics')")).toBeLessThan(c.indexOf("@Get(':id')"));
    const mod = read('api', 'src', 'meetings', 'meetings.module.ts');
    // the reminders are provided and can notify; the feed of Company News came later (2026-12-08)
    expect(mod).toContain('providers: [MeetingsService, MeetingRemindersService, MeetingFeedService],');
    expect(mod).toContain('imports: [NotificationModule, AttachmentsModule],');
    const jobs = read('api', 'src', 'meetings', 'meeting-reminders.service.ts');
    expect(jobs).toContain("@Cron('0 9 * * 5', { timeZone: 'Asia/Bangkok' })\n  @CatchCron()");
    expect(jobs).toContain("@Cron('0 10 * * 6', { timeZone: 'Asia/Bangkok' })\n  @CatchCron()");
    for (const key of ['meeting_tagged', 'meeting_agenda_reminder', 'week_plan_reminder']) {
      expect(NOTIFICATIONS.find((x) => x.key === key)).toBeDefined();
    }
    expect(read('web', 'src', 'components', 'NotificationToaster.tsx')).toContain("'task_mention', 'meeting_tagged'])");
  });
  it('the meeting page shows the team\'s agenda and, for a Monday meeting, the week', () => {
    const p = read('web', 'src', 'pages', 'management', 'MeetingDetailPage.tsx');
    expect(p).toContain('<TeamAgenda<Meeting> meetingId={m.id} items={m.agendaItems ?? []} onChanged={setM} />');
    expect(p).toContain("const isMondayMeeting = m.type === 'weekly' ||");
    expect(p).toContain('<MeetingBriefing meetingId={m.id} />');
    const a = read('web', 'src', 'pages', 'management', 'MeetingAgenda.tsx');
    expect(a).toContain('api.post<M>(`/meetings/${meetingId}/agenda-items`');
    expect(a).toContain("navigate(`/visits/${p.id}`)");
    expect(a).toContain("navigate(`/deals?open=${b.id}`)");
    expect(a).toContain('navigate(`/office-visits?from=${lw.from}&to=${lw.to}`)');
  });
});
