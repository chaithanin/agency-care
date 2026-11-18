import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { AppointmentController } from '../../src/appointment/appointment.controller';

/**
 * "Extend the Overview to the same range as the calendar" (owner, 2026-10-26).
 *
 * The Overview counted TODAY while the Calendar tab beside it showed a month, so one page described
 * two periods — and the cards were labelled for a day. Widening the counts without moving the
 * labels would have been worse than leaving it: a card reading "Today's Appointments" over a
 * month's figures is wrong in a way a reader has no way to notice.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const PAGE = fs.readFileSync(repo('web', 'src', 'pages', 'AppointmentPage.tsx'), 'utf8');

function db() {
  const capture: any[] = [];
  const count = jest.fn((args: any) => { capture.push(args); return Promise.resolve(0); });
  return {
    capture,
    prisma: {
      appointment: { count, findMany: jest.fn().mockResolvedValue([]) },
      visitPlan: { findMany: jest.fn().mockResolvedValue([]) },
    } as never,
  };
}
const make = (prisma: never) =>
  new AppointmentController(prisma, { emitChange: jest.fn() } as never, { log: jest.fn() } as never, { syncFromAppointment: jest.fn() } as never);

describe('the Overview counts the range it is given', () => {
  it('a month, when the calendar is showing a month', async () => {
    const { prisma, capture } = db();
    const res: any = await make(prisma).dashboard('2026-10-01', '2026-10-31');
    const where = capture[0].where.apptDate;
    expect(where.gte.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(where.lte.toISOString()).toBe('2026-10-31T23:59:59.999Z');
    expect(res.range).toMatchObject({ from: '2026-10-01', to: '2026-10-31', isToday: false });
  });

  it('and still means TODAY with no range — every existing caller is unchanged', async () => {
    const { prisma, capture } = db();
    const res: any = await make(prisma).dashboard();
    const from = capture[0].where.apptDate.gte.toISOString().slice(0, 10);
    expect(res.range.from).toBe(from);
    expect(res.range.from).toBe(res.range.to);
    expect(res.range.isToday).toBe(true);
  });

  it('an impossible date falls back rather than reaching the database', async () => {
    // `2026-02-30` is a valid Date of 2 March — the round-trip check in dayStringOr refuses it
    const { prisma } = db();
    const res: any = await make(prisma).dashboard('2026-02-30', 'nonsense');
    expect(res.range.isToday).toBe(true);
  });

  it('the plans feed uses the same window as the counts', async () => {
    const { prisma } = db();
    await make(prisma).dashboard('2026-10-01', '2026-10-31');
    const planArg = (prisma as any).visitPlan.findMany.mock.calls[0][0];
    expect(planArg.where.planDate.gte.toISOString()).toBe('2026-10-01T00:00:00.000Z');
  });

  it('nothing in that method is still named for a day it no longer means', async () => {
    const src = fs.readFileSync(repo('api', 'src', 'appointment', 'appointment.controller.ts'), 'utf8');
    const method = src.slice(src.indexOf('async dashboard('), src.indexOf("@Get('calendar')"));
    // `bkkToday` is genuinely today and stays; the range variables must not pretend to be a day
    expect(method).not.toMatch(/todayStart|todayEnd|apptToday|plansToday/);
    expect(method).toMatch(/rangeStart|rangeEnd/);
  });
});

describe('the page labels what it counted', () => {
  it('one definition of the calendar window, read by both fetches', () => {
    expect(PAGE).toMatch(/const calRange = useMemo\(/);
    // the calendar fetch reads it directly ...
    expect(PAGE.match(/new URLSearchParams\(\{ from: calRange\.from, to: calRange\.to \}\)/g)).toHaveLength(1);
    // ... and the overview reads it as its default (2026-11-18: the overview gained its own dates;
    // blank dates still mean the calendar's window - overviewRange in utils/overviewBuckets.ts)
    expect(PAGE).toContain('const ovRange = overviewRange(ovFrom, ovTo, calRange);');
    expect(PAGE).toContain('const p = new URLSearchParams({ from: ovRange.from, to: ovRange.to });');
  });

  it('the card stops saying "Today" once the range is not today', () => {
    expect(PAGE).toMatch(/dashboard\.range\?\.isToday === false \? 'Appointments in view' : "Today's Appointments"/);
  });

  it('and the list header shows the period instead of today\'s date', () => {
    expect(PAGE).toMatch(/dashboard\.range && !dashboard\.range\.isToday/);
  });

  it('both fetches re-run when the calendar moves', () => {
    // the overview's range is derived from calRange each render, so it re-runs when the calendar
    // moves (while no overview dates are typed) and when the overview's own dates or sellers change
    // 2026-11-18: + closers, categories and status on the overview; + categories on the calendar
    expect(PAGE).toMatch(/\}, \[ovRange\.from, ovRange\.to, ovRange\.error, ovSellers, ovClosers, ovCategories, ovStatus\]\);/);
    expect(PAGE).toMatch(/\}, \[calRange, filterSearch, filterSellers, filterCategories\]\);/);
  });
});
