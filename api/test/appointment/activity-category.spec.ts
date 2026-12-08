import { readFileSync } from 'fs';
import { join } from 'path';
import { AppointmentController } from '../../src/appointment/appointment.controller';
import {
  ACTIVITY_CATEGORIES, APPT_TYPE_CATEGORY, GALLERY_MODE_CATEGORY, MEETING_TYPE_CATEGORY, PLAN_ACTION_CATEGORY,
  PLAN_TEMPLATE_CATEGORY, activityCategoryKeys, activityCategoryOf, appointmentCategory, appointmentCategoryWhere,
  planCategory, planCategoryWhere, type ActivityCategory,
} from '../../src/appointment/activity-category';
import { activityKindOf } from '../../src/common/activity-label';
import { ACTIVITY_CATEGORIES as WEB_CATEGORIES, LIST_SOURCES, categoryFits } from '../../../web/src/utils/activityCategory';
import { selects } from './prisma-where-eval';

/**
 * ONE category list for the Activity Calendar page (owner, 2026-11-18: "show all categories here
 * including customer activities, customer plan appointment and all").
 *
 * What can go wrong, and what each block below holds against it:
 *  - the web's list and the server's list drift            -> they are compared entry by entry
 *  - a kind of item the calendar emits has no category     -> derived from the controller source
 *  - the `where` (paged list) disagrees with the function  -> both run on every combination of the
 *    (calendar, labels)                                       fields that decide a category
 *  - a filter silently filters nothing                     -> each endpoint is run with a category
 */

type Row = Record<string, any>;
const KEYS = ACTIVITY_CATEGORIES.map((c) => c.key) as ActivityCategory[];
const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', ...p), 'utf8');

describe('one list, on both sides', () => {
  it('the web offers exactly the server\'s categories - keys, words and sources', () => {
    expect(WEB_CATEGORIES.map(({ key, label, sources }) => ({ key, label, sources: [...sources] })))
      .toEqual(ACTIVITY_CATEGORIES.map(({ key, label, sources }) => ({ key, label, sources: [...sources] })));
  });

  it('keys are unique, and every rule table points at a key on the list', () => {
    expect(new Set(KEYS).size).toBe(KEYS.length);
    for (const t of [GALLERY_MODE_CATEGORY, APPT_TYPE_CATEGORY, MEETING_TYPE_CATEGORY, PLAN_TEMPLATE_CATEGORY, PLAN_ACTION_CATEGORY]) {
      for (const v of Object.values(t)) expect(KEYS).toContain(v);
    }
  });

  it('the Overview and All Appointments can hold every appointment and visit-plan category, and only those', () => {
    const listable = WEB_CATEGORIES.filter((c) => categoryFits(c.key, LIST_SOURCES)).map((c) => c.key);
    // customer_visit joined on 2026-12-08: an Old Customer report is a visit plan of that category
    expect(listable).toEqual(KEYS.filter((k) => !['customer_next_plan', 'task'].includes(k)));
  });

  it('the two old Category keys are both on it, with their old words', () => {
    expect(planCategory({ workflowTemplate: 'routine_visit' })).toBe('agency_visit');
    expect(planCategory({ workflowTemplate: 'call_appointment' })).toBe('call_text');
    expect(WEB_CATEGORIES.find((c) => c.key === 'agency_visit')!.label).toBe('Visit Agency');
    expect(WEB_CATEGORIES.find((c) => c.key === 'call_text')!.label).toBe('Call / Text');
  });

  it('the cleaner drops unknown keys and repeats', () => {
    expect(activityCategoryKeys(' task, nonsense,task ,agency_visit')).toEqual(['task', 'agency_visit']);
    expect(activityCategoryKeys(undefined)).toEqual([]);
    expect(activityCategoryKeys('routine_visit')).toEqual([]); // an old workflow key is not a category key
  });
});

// ─── every kind of item the calendar emits has a category ─────────────────────

const D = (iso: string) => new Date(iso);
const NOV = ['2026-11-01', '2026-11-30'] as const;

function calendarWith(rows: { appts?: Row[]; plans?: Row[]; visits?: Row[]; tasks?: Row[]; nextPlans?: Row[] }) {
  const db: any = {
    appointment: { findMany: jest.fn().mockResolvedValue(rows.appts ?? []) },
    visitPlan: { findMany: jest.fn().mockResolvedValue(rows.plans ?? []) },
    task: { findMany: jest.fn().mockResolvedValue(rows.tasks ?? []) },
    officeVisit: {
      findMany: jest.fn().mockImplementation((args: any) =>
        Promise.resolve(args?.where?.nextVisitDate ? rows.nextPlans ?? [] : rows.visits ?? [])),
    },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    sellerFollowUp: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return new AppointmentController(db, {} as never, {} as never, {} as never, {} as never);
}

const apptRow = (id: string, over: Row = {}) => ({
  id, apptNo: id, status: 'pending', apptType: 'showroom', meetingType: 'project_presentation', meetingMode: null,
  apptDate: D('2026-11-18T00:00:00.000Z'), startTime: D('2026-11-18T03:00:00.000Z'), endTime: D('2026-11-18T04:00:00.000Z'),
  agency: { id: 'ag1', name: 'Agency One' }, saleId: 'u1', sale: { id: 'u1', name: 'Anna' }, closerId: null, closer: null, ...over,
});
const planRow = (id: string, over: Row = {}) => ({
  id, status: 'pending', planDate: D('2026-11-18T00:00:00.000Z'), actionType: null, workflowTemplate: null, agencyId: 'ag1',
  agency: { id: 'ag1', name: 'Agency One' }, employee: { userId: 'u1', user: { id: 'u1', name: 'Anna' } }, ...over,
});
const EVERY_SOURCE = {
  appts: [apptRow('a-gal', { meetingMode: 'marina_office', apptType: 'marina_office' }), apptRow('a-old')],
  plans: [planRow('p-visit', { workflowTemplate: 'routine_visit' }), planRow('p-call', { workflowTemplate: 'call_appointment' })],
  visits: [{ id: 'ov1', customerName: 'Walk-in Wan', agencyId: null, saleId: 'u1', visitAt: D('2026-11-18T03:00:00.000Z'), purpose: 'walk_in', status: 'completed', photos: [] }],
  tasks: [{ id: 't1', title: 'Send brochure', dueDate: D('2026-11-18T00:00:00.000Z'), status: 'pending', agencyId: null, agency: null, assignedTo: { userId: 'u1', name: 'Anna' }, priority: 'medium' }],
  nextPlans: [{ id: 'ov0', customerName: 'Mr. Next', agencyId: null, saleId: 'u1', visitAt: D('2026-11-10T03:00:00.000Z'), nextVisitDate: D('2026-11-18T00:00:00.000Z'), nextPlanStatus: 'planned', nextAction: 'Call back', purpose: 'appointment' }],
};

describe('every kind of item the calendar shows is in a category', () => {
  const ctl = SRC('src', 'appointment', 'appointment.controller.ts');
  const method = ctl.slice(ctl.indexOf('async calendar('), ctl.indexOf('async list('));
  // Read off the code, not typed here: a sixth source added to the calendar shows up in this list.
  const emitted = [...new Set([...method.matchAll(/sourceType: '([a-z_]+)'/g)].map((m) => m[1]))].sort();

  it('the sweep found the calendar\'s sources (control: it is not reading nothing)', () => {
    expect(emitted).toEqual(['appointment', 'next_plan', 'office_visit', 'site_visit', 'task']);
  });

  it.each(emitted)('%s has a category on the list, and that category says it can hold it', (source) => {
    const cat = activityCategoryOf({ sourceType: source });
    expect(KEYS).toContain(cat);
    expect(ACTIVITY_CATEGORIES.find((c) => c.key === cat)!.sources as readonly string[]).toContain(source);
  });

  it('an unknown source is refused, not filed somewhere', () => {
    expect(() => activityCategoryOf({ sourceType: 'mystery' })).toThrow();
  });

  it('the calendar stamps every event with its category - one of each source in the fixture', async () => {
    const events: Row[] = await calendarWith(EVERY_SOURCE).calendar(...NOV);
    expect([...new Set(events.map((e) => e.sourceType))].sort()).toEqual(emitted); // the fixture reaches every source
    for (const e of events) {
      expect(KEYS).toContain(e.category);
      expect(ACTIVITY_CATEGORIES.find((c) => c.key === e.category)!.sources as readonly string[]).toContain(e.sourceType);
    }
    expect(Object.fromEntries(events.map((e) => [e.id, e.category]))).toEqual({
      'a-gal': 'marina_office', 'a-old': 'showroom', 'p-visit': 'agency_visit', 'p-call': 'call_text',
      ov1: 'customer_visit', t1: 'task', 'np:ov0': 'customer_next_plan',
    });
  });
});

describe('the calendar honours the Category (it used to ignore it)', () => {
  const ids = async (categories?: string) =>
    ((await calendarWith(EVERY_SOURCE).calendar(...NOV, undefined, undefined, undefined, undefined, categories)) as Row[]).map((e) => e.id).sort();

  it('no category is every event (control)', async () => {
    expect(await ids()).toHaveLength(7);
  });

  it('customer activities and plans', async () => {
    expect(await ids('customer_visit,customer_next_plan')).toEqual(['np:ov0', 'ov1']);
  });

  it('a category held by appointments AND plans takes both', async () => {
    expect(await ids('agency_visit,marina_office')).toEqual(['a-gal', 'p-visit']);
  });

  it('an unknown key is no filter, not an empty calendar', async () => {
    expect(await ids('zzz')).toHaveLength(7);
  });

  it('the seller filter now reaches tasks too (it read the single `saleId` only)', async () => {
    const ctl = calendarWith(EVERY_SOURCE);
    const someoneElse: Row[] = await ctl.calendar(...NOV, undefined, undefined, 'u-nobody');
    expect(someoneElse.find((e) => e.sourceType === 'task')).toBeUndefined();
    const mine: Row[] = await ctl.calendar(...NOV, undefined, undefined, 'u1');
    expect(mine.find((e) => e.sourceType === 'task')).toBeDefined(); // control
  });
});

// ─── the `where` and the function are the same rule ───────────────────────────

const MODES = [null, '', 'marina_office', 'online_meeting', 'project_visit', 'unknown_mode'];
const APPT_TYPES = ['showroom', 'site_visit', 'call', 'bring_customer', 'marina_office', 'odd'];
const MEETING_TYPES = [...Object.keys(MEETING_TYPE_CATEGORY), 'project_presentation', 'Walk In Customer', 'other', ''];
const APPT_ROWS = MODES.flatMap((meetingMode) => APPT_TYPES.flatMap((apptType) =>
  MEETING_TYPES.map((meetingType) => ({ meetingMode, apptType, meetingType }))));

const TEMPLATES = [null, '', ...Object.keys(PLAN_TEMPLATE_CATEGORY), 'unknown_template'];
const ACTIONS = [null, '', 'call', 'CALL', 'Line', 'bring_customer', 'Event', 'visit', 'Invite for project orientation'];
const PLAN_ROWS = TEMPLATES.flatMap((workflowTemplate) => ACTIONS.map((actionType) => ({ workflowTemplate, actionType })));

describe('the paged list\'s `where` selects exactly what the function says', () => {
  it('appointments: every category, every combination of the fields that decide it', () => {
    let covered = 0;
    for (const cat of KEYS) {
      const where = appointmentCategoryWhere([cat]);
      const byFunction = APPT_ROWS.filter((r) => appointmentCategory(r) === cat);
      if (where === false) { expect(byFunction).toEqual([]); continue; }
      expect(APPT_ROWS.filter((r) => selects(r, where!))).toEqual(byFunction);
      covered += byFunction.length;
    }
    // each row is in exactly one category: the per-category selections add up to the whole grid
    expect(covered).toBe(APPT_ROWS.length);
  });

  it('visit plans: the same, with NULL and mixed-case actions', () => {
    let covered = 0;
    for (const cat of KEYS) {
      const where = planCategoryWhere([cat]);
      const byFunction = PLAN_ROWS.filter((r) => planCategory(r) === cat);
      if (where === false) { expect(byFunction).toEqual([]); continue; }
      expect(PLAN_ROWS.filter((r) => selects(r, where!))).toEqual(byFunction);
      covered += byFunction.length;
    }
    expect(covered).toBe(PLAN_ROWS.length);
  });

  it('several categories select the union', () => {
    const cats: ActivityCategory[] = ['marina_office', 'training', 'showroom'];
    expect(APPT_ROWS.filter((r) => selects(r, appointmentCategoryWhere(cats) as Row)))
      .toEqual(APPT_ROWS.filter((r) => cats.includes(appointmentCategory(r))));
    const pcats: ActivityCategory[] = ['agency_visit', 'call_text'];
    expect(PLAN_ROWS.filter((r) => selects(r, planCategoryWhere(pcats) as Row)))
      .toEqual(PLAN_ROWS.filter((r) => pcats.includes(planCategory(r))));
  });

  it('no category is no filter; a category no row of that kind can be in is `false`, not "everything"', () => {
    expect(appointmentCategoryWhere([])).toBeNull();
    expect(planCategoryWhere([])).toBeNull();
    expect(appointmentCategoryWhere(['task', 'customer_visit'])).toBe(false);
    expect(planCategoryWhere(['marina_office', 'contract'])).toBe(false);
  });

  it('a plan\'s category agrees with the Activity Feed\'s kind where both name the same thing', () => {
    const pairs: [string, ActivityCategory][] = [['call', 'call_text'], ['line', 'call_text'], ['visit', 'agency_visit'], ['bring_customer', 'bring_customer']];
    // `onboarding` and `training` are templates activity-label.ts does not know (it falls through
    // to the action there); this list files them by the template, so they are left out here.
    let compared = 0;
    for (const r of PLAN_ROWS) {
      if (r.workflowTemplate === 'onboarding' || r.workflowTemplate === 'training') continue;
      const pair = pairs.find(([k]) => k === activityKindOf(r));
      if (!pair) continue;
      expect([r, planCategory(r)]).toEqual([r, pair[1]]);
      compared++;
    }
    expect(compared).toBeGreaterThan(40); // control: the comparison is not vacuous
  });
});

// ─── the All Appointments list applies it on the server ───────────────────────

describe('All Appointments filters by the same categories', () => {
  function listDb() {
    return {
      appointment: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      visitPlan: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
    } as any;
  }
  const list = (db: any, role: string, category?: string) =>
    (new AppointmentController(db, {} as never, {} as never, {} as never, {} as never) as any).list(
      'u-self', role, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, category);

  it('both kinds carry the category, as their own AND clause after the ownership scope', async () => {
    const db = listDb();
    await list(db, 'sales', 'agency_visit,call_text');
    const apptWhere = db.appointment.count.mock.calls[0][0].where;
    expect(apptWhere.AND[0].OR).toContainEqual({ saleId: 'u-self' }); // ownership first, untouched
    expect(apptWhere.AND).toContainEqual(appointmentCategoryWhere(['agency_visit', 'call_text']));
    const planWhere = db.visitPlan.count.mock.calls[0][0].where;
    expect(planWhere.AND[0]).toEqual({ employee: { userId: 'u-self' } });
    expect(planWhere.AND).toContainEqual(planCategoryWhere(['agency_visit', 'call_text']));
    // the count and the page are asked the same question
    expect(db.appointment.findMany.mock.calls[0][0].where).toEqual(apptWhere);
    expect(db.visitPlan.findMany.mock.calls[0][0].where).toEqual(planWhere);
  });

  it('a showroom category skips the plans; a calendar-only one skips both and lists nothing', async () => {
    const a = listDb();
    await list(a, 'manager', 'marina_office');
    expect(a.appointment.findMany).toHaveBeenCalled();
    expect(a.visitPlan.findMany).not.toHaveBeenCalled();
    const b = listDb();
    const res = await list(b, 'manager', 'task');
    expect(b.appointment.findMany).not.toHaveBeenCalled();
    expect(b.visitPlan.findMany).not.toHaveBeenCalled();
    expect(res).toEqual({ total: 0, items: [] });
  });

  it('rows come back with their category', async () => {
    const db = listDb();
    db.appointment.findMany.mockResolvedValue([{ id: 'a1', apptDate: D('2026-11-18'), meetingMode: 'online_meeting', apptType: 'online_meeting', meetingType: 'x' }]);
    db.visitPlan.findMany.mockResolvedValue([{ id: 'p1', planDate: D('2026-11-17'), status: 'pending', workflowTemplate: 'call_appointment' }]);
    const res = await list(db, 'manager');
    expect(res.items.map((i: Row) => [i.id, i.category])).toEqual([['a1', 'online_meeting'], ['p1', 'call_text']]);
  });
});

describe('the page uses the one list everywhere', () => {
  const page = SRC('..', 'web', 'src', 'pages', 'AppointmentPage.tsx');

  it('the old two-entry list and the chips\' private keys are gone', () => {
    expect(page).not.toContain('CATEGORY_OPTIONS');
    expect(page).not.toContain("'🚗 Field Visit', 'site_visit'");
    expect(page).toContain('{ACTIVITY_CATEGORIES.map(({ key: k, label: l, color: c }) => {');
  });

  it('the calendar, the list and the overview all send the category', () => {
    expect(page).toContain("if (filterCategories.length) p.set('categories', filterCategories.join(','));");
    expect(page).toContain("if (filterCategories.length) p.set('category', filterCategories.join(','));");
    expect(page).toContain("if (ovCategories.length) p.set('categories', ovCategories.join(','));");
    expect(page.match(/<CategorySelect /g)).toHaveLength(3);
  });
});
