import { readFileSync } from 'fs';
import { join } from 'path';
import {
  MAX_PER_DAY, MAX_SPREAD_AGENCIES, isWeekend, normalisePlanItems, spreadPlan, validDay,
} from '../../src/visit/plan-spread.rules';
import { layoutToRows, perDayFor, rowsByDay, rowsToItems } from '../../../web/src/api/planSpread';
import { VisitService } from '../../src/visit/visit.service';

/**
 * Laying several agencies out over several days (owner, 2026-11-17: "choses few agency together
 * in 1 time ... assign every day the visit will have 3 or 4 agency or you can choses how many per
 * day ... customizes every agency category for the plan, and add content of the plan as wrriten").
 *
 * "Add Multiple Agencies" already made many plans at once — all on ONE date, all with the same
 * purpose and note. A week of visits meant opening it once per day.
 *
 * This is NOT the auto-scheduler the owner switched off on 2026-07-14, and a test below pins that
 * it stays off. The scheduler picked agencies and dates itself, on a timer. This is arithmetic on
 * what a person ticked, shown to them before anything is created.
 */

const ids = (n: number) => Array.from({ length: n }, (_, i) => `a${i + 1}`);

describe('the layout', () => {
  it('three a day, in the order they were chosen', () => {
    const r = spreadPlan({ agencyIds: ids(7), startDay: '2026-11-16', perDay: 3 }); // a Monday
    expect(r.days).toEqual([
      { day: '2026-11-16', agencyIds: ['a1', 'a2', 'a3'] },
      { day: '2026-11-17', agencyIds: ['a4', 'a5', 'a6'] },
      { day: '2026-11-18', agencyIds: ['a7'] },
    ]);
    expect(r.total).toBe(7);
  });

  it('everything on the first day when the number per day covers them all', () => {
    // What the dialog has always done. The old behaviour is this function with a large enough N.
    const r = spreadPlan({ agencyIds: ids(4), startDay: '2026-11-16', perDay: 4 });
    expect(r.days).toEqual([{ day: '2026-11-16', agencyIds: ['a1', 'a2', 'a3', 'a4'] }]);
  });

  it('skips the weekend when asked, and says that it did', () => {
    const r = spreadPlan({ agencyIds: ids(4), startDay: '2026-11-20', perDay: 2, skipWeekends: true }); // Fri
    expect(r.days.map((d) => d.day)).toEqual(['2026-11-20', '2026-11-23']); // Fri, then Mon
    expect(r.skipped).toEqual([{ day: '2026-11-21', reason: 'weekend' }, { day: '2026-11-22', reason: 'weekend' }]);
  });

  it('does not skip the weekend unless asked', () => {
    const r = spreadPlan({ agencyIds: ids(4), startDay: '2026-11-20', perDay: 2 });
    expect(r.days.map((d) => d.day)).toEqual(['2026-11-20', '2026-11-21']);
    expect(r.skipped).toEqual([]);
  });

  it('never lays a plan on a day the seller is off', () => {
    const r = spreadPlan({ agencyIds: ids(4), startDay: '2026-11-16', perDay: 2, offDays: ['2026-11-17'] });
    expect(r.days.map((d) => d.day)).toEqual(['2026-11-16', '2026-11-18']);
    expect(r.skipped).toEqual([{ day: '2026-11-17', reason: 'day_off' }]);
  });

  it('a first day that is itself a day off moves the whole plan, not just the first visit', () => {
    const r = spreadPlan({ agencyIds: ids(2), startDay: '2026-11-16', perDay: 2, offDays: new Set(['2026-11-16']) });
    expect(r.days).toEqual([{ day: '2026-11-17', agencyIds: ['a1', 'a2'] }]);
  });

  it('a day off on a weekend is reported as the day off', () => {
    // The more specific reason. "weekend" would hide that the seller is away.
    const r = spreadPlan({ agencyIds: ids(2), startDay: '2026-11-21', perDay: 2, skipWeekends: true, offDays: ['2026-11-21'] });
    expect(r.skipped[0]).toEqual({ day: '2026-11-21', reason: 'day_off' });
  });

  it('the same agency ticked twice is one visit', () => {
    const r = spreadPlan({ agencyIds: ['a1', 'a2', 'a1', 'a3'], startDay: '2026-11-16', perDay: 2 });
    expect(r.total).toBe(3);
    expect(r.days.flatMap((d) => d.agencyIds)).toEqual(['a1', 'a2', 'a3']);
  });

  it('crosses a month and a year end', () => {
    const r = spreadPlan({ agencyIds: ids(3), startDay: '2026-12-30', perDay: 1 });
    expect(r.days.map((d) => d.day)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
  });

  it('nothing chosen is nothing to lay out, not an error', () => {
    expect(spreadPlan({ agencyIds: [], startDay: '2026-11-16', perDay: 3 })).toEqual({ days: [], skipped: [], total: 0 });
  });
});

describe('input no layout can be made from is refused, not returned as empty', () => {
  it('a first day that is not a day', () => {
    for (const startDay of ['', '2026-02-30', '16/11/2026', 'tomorrow']) {
      expect(() => spreadPlan({ agencyIds: ids(2), startDay, perDay: 2 })).toThrow(/first day/i);
    }
  });

  it('a number per day that is not a whole number of 1 or more', () => {
    for (const perDay of [0, -1, 2.5, Number.NaN]) {
      expect(() => spreadPlan({ agencyIds: ids(2), startDay: '2026-11-16', perDay })).toThrow(/per day/i);
    }
    // ...while SPREADING: more agencies than fit in that one day. (With only two selected, 51 a
    // day is simply "both on the first day" - see 'all on one day' below.)
    expect(() => spreadPlan({ agencyIds: ids(MAX_PER_DAY + 2), startDay: '2026-11-16', perDay: MAX_PER_DAY + 1 })).toThrow(/No more than 50 agencies in one day/);
  });

  it('too many agencies for one request', () => {
    expect(() => spreadPlan({ agencyIds: ids(MAX_SPREAD_AGENCIES + 1), startDay: '2026-11-16', perDay: 5 })).toThrow(/No more than/);
  });

  it('a seller who is off for two years stops the loop instead of running it forever', () => {
    const off: string[] = [];
    const d = new Date('2026-11-16T00:00:00.000Z');
    for (let i = 0; i < 800; i++) { off.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
    expect(() => spreadPlan({ agencyIds: ids(1), startDay: '2026-11-16', perDay: 1, offDays: off })).toThrow(/two years/);
  });
});

describe('weekdays are read off the calendar, not off a clock', () => {
  it('knows a Saturday and a Sunday', () => {
    expect(isWeekend('2026-11-21')).toBe(true);
    expect(isWeekend('2026-11-22')).toBe(true);
    expect(isWeekend('2026-11-20')).toBe(false);
    expect(isWeekend('2026-11-23')).toBe(false);
  });

  it('a real day is required', () => {
    expect(validDay('2026-11-16')).toBe('2026-11-16');
    expect(validDay('2026-02-30')).toBeNull();
    expect(validDay(undefined)).toBeNull();
  });
});

describe('the rows that are created', () => {
  it('carry their own day, category and content', () => {
    const { items, problems } = normalisePlanItems([
      { agencyId: 'a1', planDate: '2026-11-16', workflowTemplate: 'routine_visit', note: ' Bring the new price list ' },
      { agencyId: 'a2', planDate: '2026-11-17', workflowTemplate: 'call_appointment', plannedCommunicationType: 'call' },
    ]);
    expect(problems).toEqual([]);
    expect(items).toEqual([
      { agencyId: 'a1', planDate: '2026-11-16', workflowTemplate: 'routine_visit', note: 'Bring the new price list' },
      { agencyId: 'a2', planDate: '2026-11-17', workflowTemplate: 'call_appointment', plannedCommunicationType: 'call' },
    ]);
  });

  it('a row that is not a real date is REPORTED, with its number', () => {
    // A plan for eleven agencies that quietly creates ten is the worst outcome available.
    const { items, problems } = normalisePlanItems([
      { agencyId: 'a1', planDate: '2026-11-16', workflowTemplate: 'routine_visit' },
      { agencyId: 'a2', planDate: '2026-02-30', workflowTemplate: 'routine_visit' },
    ]);
    expect(items).toHaveLength(1);
    expect(problems).toEqual(['Row 2: "2026-02-30" is not a date']);
  });

  it('a row with no agency is reported too', () => {
    expect(normalisePlanItems([{ planDate: '2026-11-16' }]).problems).toEqual(['Row 1: no agency']);
  });

  // Changed 2026-12-15 (owner: "category must be required"): an unknown or missing category used to
  // be left unset and the row saved; now the row is REPORTED and nothing is created.
  it('an unknown category, or none, is reported with its row number, and nothing is created', () => {
    const { items, problems } = normalisePlanItems([
      { agencyId: 'a1', planDate: '2026-11-16', workflowTemplate: 'onboarding; DROP' },
      { agencyId: 'a2', planDate: '2026-11-16' },
      { agencyId: 'a3', planDate: '2026-11-16', workflowTemplate: '   ' },
    ]);
    expect(items).toEqual([]);
    expect(problems).toEqual(['Row 1: "onboarding; DROP" is not a category', 'Row 2: Choose the category of the plan', 'Row 3: Choose the category of the plan']);
  });

  it('a Call / Text row without Call or Text is reported', () => {
    const { items, problems } = normalisePlanItems([{ agencyId: 'a1', planDate: '2026-11-16', workflowTemplate: 'call_appointment' }]);
    expect(items).toEqual([]);
    expect(problems).toEqual(['Row 1: Choose Call or Text for a Call / Text plan']);
  });

  it('the same agency on the same day twice is one plan', () => {
    const v = 'routine_visit';
    const { items } = normalisePlanItems([
      { agencyId: 'a1', planDate: '2026-11-16', workflowTemplate: v }, { agencyId: 'a1', planDate: '2026-11-16', workflowTemplate: v },
      { agencyId: 'a1', planDate: '2026-11-17', workflowTemplate: v }, // a different day is a different visit
    ]);
    expect(items).toHaveLength(2);
  });

  it('not a list, or too long a list, is a problem and not an empty success', () => {
    expect(normalisePlanItems(undefined).problems).toHaveLength(1);
    expect(normalisePlanItems(ids(MAX_SPREAD_AGENCIES + 1).map((a) => ({ agencyId: a, planDate: '2026-11-16' }))).problems[0]).toMatch(/No more than/);
  });
});

describe('the review step', () => {
  const layout = {
    days: [{ day: '2026-11-16', agencyIds: ['a1', 'a2'] }, { day: '2026-11-17', agencyIds: ['a3'] }],
    skipped: [], total: 3, alreadyPlanned: [{ agencyId: 'a2', day: '2026-11-16' }],
  };

  it('every row starts from the defaults, so the common case is no typing', () => {
    const rows = layoutToRows(layout, { category: 'routine_visit', note: 'Q4 push' });
    expect(rows.map((r) => [r.agencyId, r.day, r.category, r.note])).toEqual([
      ['a1', '2026-11-16', 'routine_visit', 'Q4 push'],
      ['a2', '2026-11-16', 'routine_visit', 'Q4 push'],
      ['a3', '2026-11-17', 'routine_visit', 'Q4 push'],
    ]);
  });

  it('marks the one this seller already has on that day', () => {
    const rows = layoutToRows(layout, {});
    expect(rows.map((r) => r.duplicate)).toEqual([false, true, false]);
  });

  it('one row changed is one row changed', () => {
    const rows = layoutToRows(layout, { category: 'routine_visit', note: 'Q4 push' });
    rows[2] = { ...rows[2], category: 'call_appointment', note: 'Call first' };
    expect(rowsToItems(rows)).toEqual([
      { agencyId: 'a1', planDate: '2026-11-16', workflowTemplate: 'routine_visit', note: 'Q4 push' },
      { agencyId: 'a2', planDate: '2026-11-16', workflowTemplate: 'routine_visit', note: 'Q4 push' },
      { agencyId: 'a3', planDate: '2026-11-17', workflowTemplate: 'call_appointment', note: 'Call first' },
    ]);
  });

  it('a blank category and blank content are left out, not sent as empty strings', () => {
    expect(rowsToItems(layoutToRows(layout, {}))[0]).toEqual({ agencyId: 'a1', planDate: '2026-11-16' });
  });

  it('groups back into days in order', () => {
    expect(rowsByDay(layoutToRows(layout, {})).map((g) => [g.day, g.rows.length])).toEqual([['2026-11-16', 2], ['2026-11-17', 1]]);
  });

  it('blank "per day" means all of them on the first day — what the dialog always did', () => {
    expect(perDayFor('', 7)).toBe(7);
    expect(perDayFor('  ', 7)).toBe(7);
    expect(perDayFor('3', 7)).toBe(3);
  });

  it('a number per day that makes no sense is refused before it is sent', () => {
    for (const bad of ['0', '-2', '2.5', 'three']) expect(perDayFor(bad, 7)).toBeNull();
    expect(perDayFor('', 0)).toBeNull();
  });
});

describe('what is and is not wired', () => {
  const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  const CTRL = SRC('visit', 'visit.controller.ts');
  const SVC = SRC('visit', 'visit.service.ts');
  const PAGE = WEB('pages', 'PlansPage.tsx');

  it('the preview route is declared before the routes that would swallow it', () => {
    const preview = CTRL.indexOf("@Post('plans/bulk/preview')");
    expect(preview).toBeGreaterThan(-1);
    expect(preview).toBeLessThan(CTRL.indexOf("@Post('plans/bulk')"));
    // Only a POST with a parameter in the second segment could swallow `POST plans/bulk/preview`
    // (as `:id = bulk`). The first version of this assertion matched ANY verb and failed on
    // `@Delete('plans/:id')`, which is two segments and a different method — the code was right
    // and the test was too broad, so the test was narrowed to the routes that can actually collide.
    const firstPostWithParam = CTRL.search(/@Post\('plans\/:id\//);
    expect(firstPostWithParam).toBeGreaterThan(-1);
    expect(preview).toBeLessThan(firstPostWithParam);
  });

  it('the preview has the same roles as the create it previews', () => {
    const i = CTRL.indexOf("@Post('plans/bulk/preview')");
    expect(CTRL.slice(i - 50, i)).toContain("@Roles('admin', 'closer', 'sales')");
    const j = CTRL.indexOf("@Post('plans/bulk')");
    expect(CTRL.slice(j - 50, j)).toContain("@Roles('admin', 'closer', 'sales')");
  });

  it('the save checks days off again rather than trusting the preview', () => {
    const i = SVC.indexOf('private async bulkCreateItems(');
    const body = SVC.slice(i, SVC.indexOf('\n  }\n', i));
    expect(body).toContain('await this.assertNotOnDayOff(dto.employeeId, dates');
    expect(body).toContain('normalisePlanItems(dto.items)');
  });

  it('pressing Create twice does not double the week', () => {
    // There is no unique constraint on visit plans, so the check has to be made by hand.
    const i = SVC.indexOf('private async bulkCreateItems(');
    const body = SVC.slice(i, SVC.indexOf('\n  }\n', i));
    expect(body).toContain("status: { not: 'cancelled' }");
    expect(body).toContain('skippedExisting: items.length - fresh.length');
  });

  it('the old one-date shape still goes down the old path', () => {
    expect(SVC).toMatch(/if \(dto\.items !== undefined\) \{\s*return this\.bulkCreateItems\(/);
    expect(SVC).toContain('skipDuplicates: true'); // the legacy createMany, untouched
  });

  it('the dialog reviews before it creates', () => {
    expect(PAGE).toContain("api.post<SpreadLayout>('/visits/plans/bulk/preview'");
    expect(PAGE).toContain('<PlanSpreadReview');
    expect(PAGE).toContain('items: rowsToItems(bulkRows),');
    expect(PAGE).toContain('`Review ${bulkSelected.length} Plans`');
  });

  it('the auto-scheduler the owner switched off is still off', () => {
    // 2026-07-14: "the system must NOT auto-generate or auto-schedule Visit Plans". Laying out a
    // person's own choices is not that, and this change must not have quietly brought it back.
    const sched = SRC('scheduling', 'scheduling.service.ts');
    expect(sched).toContain('disabled: true');
    expect(SVC).not.toContain('generateMonth');
    expect(SVC).not.toContain('@Cron');
  });
});

// ─── the service, against a fake database ─────────────────────────────────────
//
// Added after mutation testing: deleting the "already planned" filter from `bulkCreateItems` left
// every test above green, because they only asserted that the right WORDS were in the source. The
// behaviour — pressing Create twice must not double a week of visits — was not exercised at all.

type AnyRow = Record<string, any>;

function makeSvc(opts: { existing?: AnyRow[]; offDays?: string[]; scheduleThrows?: boolean } = {}) {
  const created: AnyRow[] = [];
  const prisma = {
    employee: { findUnique: async () => ({ name: 'Taisa', position: 'sales' }) },
    staffSchedule: {
      findMany: async () => {
        if (opts.scheduleThrows) throw new Error('schedule unreachable');
        return (opts.offDays ?? []).map((d) => ({ employeeId: 'emp1', type: 'day_off', date: new Date(`${d}T00:00:00.000Z`) }));
      },
    },
    visitPlan: {
      findMany: async () => (opts.existing ?? []).map((x) => ({ agencyId: x.agencyId, planDate: new Date(`${x.day}T00:00:00.000Z`) })),
      createMany: async (a: { data: AnyRow[] }) => { created.push(...a.data); return { count: a.data.length }; },
    },
    auditLog: { create: async () => ({}) },
  };
  const svc = new VisitService(prisma as never, { get: () => undefined } as never, {} as never, { emitChange: () => {} } as never);
  // The pending-report nudge is a separate rule with its own tests; here it would only add queries.
  (svc as unknown as { checkPendingReports: () => Promise<null> }).checkPendingReports = async () => null;
  return { svc, created };
}

describe('creating the reviewed layout', () => {
  const items = [
    { agencyId: 'a1', planDate: '2026-11-16', workflowTemplate: 'routine_visit', note: 'Bring the price list' },
    { agencyId: 'a2', planDate: '2026-11-17', workflowTemplate: 'call_appointment', plannedCommunicationType: 'text' },
  ];

  it('writes one plan per row, each with its own day, category and content', async () => {
    const { svc, created } = makeSvc();
    const res: AnyRow = await svc.bulkCreate({ employeeId: 'emp1', items } as never, 'u1');
    expect(res).toMatchObject({ created: 2, skippedExisting: 0 });
    expect(created.map((c) => [c.agencyId, (c.planDate as Date).toISOString().slice(0, 10), c.workflowTemplate, c.note])).toEqual([
      ['a1', '2026-11-16', 'routine_visit', 'Bring the price list'],
      ['a2', '2026-11-17', 'call_appointment', undefined],
    ]);
    for (const c of created) expect(c.employeeId).toBe('emp1');
  });

  it('pressing Create twice does not double the week', async () => {
    // The second press: both rows already exist for this seller on those days.
    const { svc, created } = makeSvc({ existing: [{ agencyId: 'a1', day: '2026-11-16' }, { agencyId: 'a2', day: '2026-11-17' }] });
    const res: AnyRow = await svc.bulkCreate({ employeeId: 'emp1', items } as never, 'u1');
    expect(created).toHaveLength(0);
    expect(res).toMatchObject({ created: 0, skippedExisting: 2 });
  });

  it('skips only the ones that exist, and says how many', async () => {
    const { svc, created } = makeSvc({ existing: [{ agencyId: 'a1', day: '2026-11-16' }] });
    const res: AnyRow = await svc.bulkCreate({ employeeId: 'emp1', items } as never, 'u1');
    expect(created.map((c) => c.agencyId)).toEqual(['a2']);
    expect(res).toMatchObject({ created: 1, skippedExisting: 1 });
  });

  it('the same agency on a DIFFERENT day is not a duplicate', async () => {
    const { svc, created } = makeSvc({ existing: [{ agencyId: 'a1', day: '2026-11-20' }] });
    await svc.bulkCreate({ employeeId: 'emp1', items } as never, 'u1');
    expect(created).toHaveLength(2);
  });

  it('a day the seller is off fails the whole request, creating nothing', async () => {
    // The preview skips days off, so reaching this means the schedule changed or a date was edited.
    const { svc, created } = makeSvc({ offDays: ['2026-11-17'] });
    await expect(svc.bulkCreate({ employeeId: 'emp1', items } as never, 'u1')).rejects.toThrow();
    expect(created).toHaveLength(0);
  });

  it('a row that is not a date fails the whole request, with the row named', async () => {
    const { svc, created } = makeSvc();
    await expect(svc.bulkCreate({ employeeId: 'emp1', items: [...items, { agencyId: 'a3', planDate: '2026-02-30' }] } as never, 'u1'))
      .rejects.toThrow(/Row 3/);
    expect(created).toHaveLength(0);
  });

  it('no seller is refused before anything is read', async () => {
    const { svc } = makeSvc();
    await expect(svc.bulkCreate({ employeeId: '', items } as never, 'u1')).rejects.toThrow(/select a seller/i);
  });
});

describe('the preview', () => {
  it('skips the days the seller is off, using the schedule the save will check', async () => {
    const { svc } = makeSvc({ offDays: ['2026-11-17'] });
    const res = await svc.previewSpread({ employeeId: 'emp1', startDate: '2026-11-16', perDay: 1, agencyIds: ['a1', 'a2'] });
    expect(res.days.map((d) => d.day)).toEqual(['2026-11-16', '2026-11-18']);
    expect(res.skipped).toEqual([{ day: '2026-11-17', reason: 'day_off' }]);
    expect(res.offDaysKnown).toBe(true);
  });

  it('says so when the days off could not be read, instead of showing a confident week', async () => {
    const { svc } = makeSvc({ scheduleThrows: true });
    const res = await svc.previewSpread({ employeeId: 'emp1', startDate: '2026-11-16', perDay: 1, agencyIds: ['a1'] });
    expect(res.offDaysKnown).toBe(false);
    expect(res.days).toHaveLength(1);
  });

  it('flags an agency the seller already has on the day it would land', async () => {
    const { svc } = makeSvc({ existing: [{ agencyId: 'a2', day: '2026-11-16' }] });
    const res = await svc.previewSpread({ employeeId: 'emp1', startDate: '2026-11-16', perDay: 2, agencyIds: ['a1', 'a2'] });
    expect(res.alreadyPlanned).toEqual([{ agencyId: 'a2', day: '2026-11-16' }]);
  });

  it('writes nothing', async () => {
    const { svc, created } = makeSvc();
    await svc.previewSpread({ employeeId: 'emp1', startDate: '2026-11-16', perDay: 2, agencyIds: ['a1', 'a2', 'a3'] });
    expect(created).toHaveLength(0);
  });

  it('refuses input no layout can be made from', async () => {
    const { svc } = makeSvc();
    await expect(svc.previewSpread({ employeeId: 'emp1', startDate: 'soon', perDay: 2, agencyIds: ['a1'] })).rejects.toThrow(/first day/i);
    await expect(svc.previewSpread({ employeeId: 'emp1', startDate: '2026-11-16', perDay: 0, agencyIds: ['a1'] })).rejects.toThrow(/per day/i);
    await expect(svc.previewSpread({ startDate: '2026-11-16', perDay: 2, agencyIds: ['a1'] })).rejects.toThrow(/select a seller/i);
  });
});

// ─── all on one day (review of #341, 2026-11-17) ──────────────────────────────

describe('all on one day', () => {
  /**
   * "Blank = all on this date" is what the field has always said, and before #341 that created
   * however many plans were ticked. #341 put a 50-a-day limit on EVERY request, and the dialog
   * sends the number selected when the field is blank - so sixty agencies with a blank field got
   * "No more than 50 agencies in one day" and could not get past Review.
   *
   * The limit is for a slip made while spreading. One day is not a spread.
   */
  it('sixty agencies, field left blank: sixty on the chosen date', () => {
    const res = spreadPlan({ agencyIds: ids(60), startDay: '2026-11-16', perDay: null });
    expect(res.days).toHaveLength(1);
    expect(res.days[0]).toEqual({ day: '2026-11-16', agencyIds: ids(60) });
    expect(res.total).toBe(60);
  });

  it('the same request from a page that has not been reloaded - the number selected', () => {
    // The bundle that shipped #341 sends `perDay: 60` for a blank field. It must work without
    // anybody refreshing their tab.
    const res = spreadPlan({ agencyIds: ids(60), startDay: '2026-11-16', perDay: 60 });
    expect(res.days).toHaveLength(1);
    expect(res.days[0].agencyIds).toHaveLength(60);
  });

  it('a number above how many there are is one day too, whatever the number', () => {
    expect(spreadPlan({ agencyIds: ids(3), startDay: '2026-11-16', perDay: 500 }).days).toEqual([
      { day: '2026-11-16', agencyIds: ids(3) },
    ]);
  });

  it('the per-day limit still stops a slip made while SPREADING', () => {
    // Control for the three above: 60 a day over 100 agencies is a spread, and is refused.
    expect(() => spreadPlan({ agencyIds: ids(100), startDay: '2026-11-16', perDay: 60 })).toThrow(/No more than 50 agencies in one day/);
    // exactly at the limit is fine
    expect(spreadPlan({ agencyIds: ids(100), startDay: '2026-11-16', perDay: MAX_PER_DAY }).days).toHaveLength(2);
  });

  it('the plan-size limit applies to one day as to any other', () => {
    expect(() => spreadPlan({ agencyIds: ids(MAX_SPREAD_AGENCIES + 1), startDay: '2026-11-16', perDay: null })).toThrow(/No more than 300 agencies in one plan/);
    expect(spreadPlan({ agencyIds: ids(MAX_SPREAD_AGENCIES), startDay: '2026-11-16', perDay: null }).days[0].agencyIds).toHaveLength(MAX_SPREAD_AGENCIES);
  });

  it('blank is not zero: a typed 0 is still refused', () => {
    expect(() => spreadPlan({ agencyIds: ids(3), startDay: '2026-11-16', perDay: 0 })).toThrow(/per day/i);
    expect(spreadPlan({ agencyIds: ids(3), startDay: '2026-11-16', perDay: null }).days).toHaveLength(1);
  });

  it('nothing selected is an empty layout, not an error', () => {
    expect(spreadPlan({ agencyIds: [], startDay: '2026-11-16', perDay: null })).toEqual({ days: [], skipped: [], total: 0 });
  });

  it('a day off still moves the one day, and says so', () => {
    const res = spreadPlan({ agencyIds: ids(60), startDay: '2026-11-16', perDay: null, offDays: ['2026-11-16'] });
    expect(res.skipped).toEqual([{ day: '2026-11-16', reason: 'day_off' }]);
    expect(res.days).toEqual([{ day: '2026-11-17', agencyIds: ids(60) }]);
  });

  it('through the preview route: absent, null and empty all mean one day', async () => {
    for (const perDay of [undefined, null, '' as unknown as number]) {
      const { svc } = makeSvc();
      const res = await svc.previewSpread({ employeeId: 'emp1', startDate: '2026-11-16', perDay, agencyIds: ids(60) });
      expect(res.days).toHaveLength(1);
      expect(res.days[0].agencyIds).toHaveLength(60);
    }
  });

  it('through the preview route: what the dialog sends today for a blank field', async () => {
    const { svc } = makeSvc();
    const perDay = perDayFor('', 60);
    expect(perDay).toBe(60);
    const res = await svc.previewSpread({ employeeId: 'emp1', startDate: '2026-11-16', perDay: perDay as number, agencyIds: ids(60) });
    expect(res.days).toHaveLength(1);
  });
});
