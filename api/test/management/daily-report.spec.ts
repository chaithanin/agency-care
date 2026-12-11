import { BadRequestException } from '@nestjs/common';
import { bangkokToday } from '../../src/common/day-range';
import { DailyReportService } from '../../src/management/daily-report.service';
import { MarkedTask, bangkokTime, byTime, markedWhere, marksOf, reportDay } from '../../src/management/daily-report.rules';
import { Row, matches, table } from './where';

/**
 * The managers' daily report (owner, 2026-12-10: "a Make report button: what each manager is doing
 * now, today's meetings, their calls and texts, printable").
 */
const H = 3_600_000;
const TODAY = bangkokToday();
const DAY = reportDay(TODAY, TODAY)!;
/** An instant of today, Bangkok wall clock. */
const at = (hours: number, days = 0) => new Date(DAY.at.gte.getTime() + days * 24 * H + hours * H);
const dateKey = (days = 0) => new Date(DAY.keys.gte.getTime() + days * 24 * H);
const YESTERDAY = dateKey(-1).toISOString().slice(0, 10);

describe('the day of the report', () => {
  it('today when none is asked; a day still to come or not a day at all is refused', () => {
    expect(reportDay(undefined, TODAY)).toMatchObject({ ymd: TODAY, isToday: true });
    expect(reportDay(YESTERDAY, TODAY)).toMatchObject({ ymd: YESTERDAY, isToday: false });
    expect([reportDay('2999-01-01', TODAY), reportDay('2026-02-31', TODAY), reportDay('soon', TODAY)]).toEqual([null, null, null]);
  });

  it('a date column is read by its date, a timestamp by the Bangkok day', () => {
    expect(DAY.keys.gte.toISOString()).toBe(`${TODAY}T00:00:00.000Z`);
    expect(DAY.keys.gte.getTime() - DAY.at.gte.getTime()).toBe(7 * H);
    expect(bangkokTime(at(9.5))).toBe('09:30');
    expect(byTime([{ time: null }, { time: '14:00' }, { time: '09:30' }]).map((r) => r.time)).toEqual(['09:30', '14:00', null]);
  });
});

describe('what happened to a task that day', () => {
  const t = (over: Partial<MarkedTask>): MarkedTask => ({ status: 'pending', dueDate: null, carryCount: 0, doneAt: null, submittedAt: null, startedAt: null, ...over });
  it('worked on now, started, handed in, finished, or due and not finished', () => {
    expect(marksOf(t({ status: 'in_progress', startedAt: at(9) }), DAY)).toEqual(['in_progress', 'started']);
    expect(marksOf(t({ status: 'done', startedAt: at(-30), submittedAt: at(10), doneAt: at(11) }), DAY)).toEqual(['submitted', 'done']);
    expect(marksOf(t({ dueDate: dateKey(0) }), DAY)).toEqual(['due']);
    // late work the nightly job moved onto today was due on its own day
    expect(marksOf(t({ dueDate: dateKey(0), carryCount: 2 }), DAY)).toEqual([]);
    expect(marksOf(t({ status: 'done', dueDate: dateKey(0), doneAt: at(-20) }), DAY)).toEqual([]);
  });

  it('"working on it" is a fact of today only', () => {
    const yesterday = reportDay(YESTERDAY, TODAY)!;
    expect(marksOf(t({ status: 'in_progress' }), yesterday)).toEqual([]);
  });

  it('the database never leaves out a task the rule wants', () => {
    const tasks: MarkedTask[] = [];
    for (const status of ['pending', 'in_progress', 'waiting', 'submitted', 'done', 'cancelled']) {
      for (const h of [-30, -1, 3, 23, 25]) {
        tasks.push(t({ status, startedAt: at(h) }), t({ status, submittedAt: at(h) }), t({ status, doneAt: at(h) }));
      }
      for (const n of [-1, 0, 1]) for (const carryCount of [0, 1]) tasks.push(t({ status, dueDate: dateKey(n), carryCount }));
    }
    for (const day of [DAY, reportDay(YESTERDAY, TODAY)!]) {
      const wanted = tasks.filter((x) => marksOf(x, day).length);
      expect(wanted.length).toBeGreaterThan(0);
      expect(wanted.filter((x) => !matches(x, markedWhere(day)))).toEqual([]);
    }
  });
});

// ── The service, over rows ──────────────────────────────────────────────────

const TEAM = [
  { employeeId: 'e-m1', userId: 'u-m1', name: 'Mai', position: 'businessman', photoUrl: null, workload: 'normal' },
  { employeeId: 'e-m2', userId: 'u-m2', name: 'Niran', position: 'agency_support_manager', photoUrl: null, workload: 'busy' },
];
const task = (id: string, who: string, t: Row = {}): Row => ({
  id, title: id, tag: 'general', status: 'pending', assignedToId: who, assigneeIds: [who], dueDate: null, carryCount: 0,
  doneAt: null, submittedAt: null, startedAt: null, privateOwnerId: null, createdById: 'u-boss', createdAt: at(-48), sourceType: null, ...t,
});

function world() {
  const groupBy = jest.fn(async () => [{ userId: 'u-m1', _count: { _all: 5 }, _max: { createdAt: at(10.25) } }]);
  const prisma = {
    employee: table([]), user: table([]),
    task: table([
      task('working', 'e-m1', { status: 'in_progress', startedAt: at(-20) }),
      task('finished', 'e-m1', { status: 'done', doneAt: at(11) }),
      task('due', 'e-m2', { dueDate: dateKey(0) }),
      // Mai keeps it to herself and the manager above her; the boss asking made it no more than the others
      task('kept-private', 'e-m1', { status: 'in_progress', privateOwnerId: 'e-m1', createdById: 'u-m1' }),
      task('not-the-board', 'e-m1', { tag: 'a_tag_of_no_board', status: 'in_progress' }),
      task('quiet', 'e-m2', { dueDate: dateKey(5) }),
    ]),
    meeting: table([
      { id: 'mt1', title: 'Morning meeting', type: 'morning', startTime: '09:30', meetingDate: dateKey(0), attendeeIds: ['e-m1', 'e-x'], deletedAt: null },
      { id: 'mt2', title: 'Tomorrow', type: 'weekly', startTime: '09:30', meetingDate: dateKey(1), attendeeIds: ['e-m1'], deletedAt: null },
      { id: 'mt3', title: 'Deleted', type: 'other', startTime: null, meetingDate: dateKey(0), attendeeIds: ['e-m1'], deletedAt: at(1) },
    ]),
    appointment: table([
      { id: 'a1', apptDate: dateKey(0), startTime: at(14), status: 'confirmed', deletedAt: null, saleId: 'u-x', closerId: 'u-m2', coSaleIds: [], participantIds: [], meetingType: 'project_presentation', agency: { name: 'Blue Lagoon' }, report: { id: 'r1' } },
      { id: 'a2', apptDate: dateKey(0), startTime: at(16), status: 'cancelled', deletedAt: null, saleId: 'u-m2', coSaleIds: [], participantIds: [], agency: null, report: null },
    ]),
    callHistory: table([
      { employeeId: 'e-m1', direction: 'inbound', status: 'completed', durationSec: 125, contactName: 'Khun Somchai', startedAt: at(9), createdAt: at(9) },
      { employeeId: 'e-m1', direction: 'outbound', status: 'missed', durationSec: 0, contactName: null, startedAt: at(13), createdAt: at(13) },
      { employeeId: 'e-m1', direction: 'outbound', status: 'completed', durationSec: 60, contactName: 'Yesterday', startedAt: at(-5), createdAt: at(-5) },
    ]),
    visitPlan: table([
      { employeeId: 'e-m2', communicationType: 'text', communicationAt: at(15), status: 'completed', communicationPlatform: 'LINE', agency: { name: 'Sea View' } },
    ]),
    visitCheckin: table([
      { employeeId: 'e-m1', checkinAt: at(8), checkOutAt: at(9), visitPlan: { agency: { name: 'Earlier' } } },
      { employeeId: 'e-m1', checkinAt: at(12), checkOutAt: null, visitPlan: { agency: { name: 'Lagoon Realty' } } },
    ]),
    officeVisit: table([{ visitAt: at(11), deletedAt: null, saleId: null, saleIds: ['u-m2'] }]),
    auditLog: { groupBy },
  };
  const management = { team: jest.fn(async () => TEAM) };
  return { prisma, groupBy, svc: new DailyReportService(prisma as never, management as never) };
}
const BOSS = { id: 'u-boss', role: 'manager', activeRole: 'manager' } as never;

describe('GET /management/daily-report', () => {
  it('each manager: what they are on and where they are now, their tasks, meetings, calls and texts', async () => {
    const r = await world().svc.report(BOSS);
    expect([r.day, r.isToday, r.people.map((p) => p.name)]).toEqual([TODAY, true, ['Mai', 'Niran']]);
    const [mai, niran] = r.people;
    expect(mai.now).toEqual({ atAgency: { agency: 'Lagoon Realty', since: bangkokTime(at(12)) }, working: [{ id: 'working', title: 'working' }] });
    expect(mai.app).toEqual({ actions: 5, last: '10:15' });
    expect(mai.tasks.map((t) => [t.id, t.marks.map((m) => m.key)])).toEqual([['working', ['in_progress']], ['finished', ['done']]]);
    expect(mai.meetings).toEqual([expect.objectContaining({ kind: 'meeting', title: 'Morning meeting', time: '09:30' })]);
    expect(mai.calls).toMatchObject({ total: 2, incoming: 1, outgoing: 1, answered: 1, minutes: 2 });
    expect(mai.calls.rows[0]).toEqual({ time: '09:00', who: 'Khun Somchai', line: 'Incoming · 2 min 05 s' });
    expect([mai.agencyVisits, mai.officeVisits, mai.texts.total]).toEqual([2, 0, 0]);

    expect(niran.now).toEqual({ atAgency: null, working: [] });
    expect(niran.app).toEqual({ actions: 0, last: null });
    expect(niran.tasks.map((t) => t.id)).toEqual(['due']);
    expect(niran.meetings).toEqual([expect.objectContaining({ kind: 'appointment', title: 'Blue Lagoon', time: '14:00', reported: true })]);
    expect(niran.texts).toEqual({ total: 1, rows: [{ time: '15:00', who: 'Sea View', how: 'LINE' }] });
    expect(niran.officeVisits).toBe(1);
  });

  it("only the board's tasks the person asking may see", async () => {
    const ids = (await world().svc.report(BOSS)).people.flatMap((p) => p.tasks.map((t) => t.id));
    expect(ids).not.toContain('kept-private');
    expect(ids).not.toContain('not-the-board');
  });

  it('a past day has no "now", and a day still to come is refused', async () => {
    const { svc } = world();
    const r = await svc.report(BOSS, YESTERDAY);
    expect([r.isToday, r.people.map((p) => p.now)]).toEqual([false, [null, null]]);
    await expect(svc.report(BOSS, '2999-01-01')).rejects.toBeInstanceOf(BadRequestException);
  });
});
