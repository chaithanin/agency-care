import { AppointmentController } from '../../src/appointment/appointment.controller';
import { ACTIVITY_META } from '../../src/agency-matrix/matrix-letters.rules';
import {
  NEXT_PLAN_STATUS_COLOR, nextPlanColor, nextPlanOnCalendar,
} from '../../src/office-visit/next-plan.rules';

/**
 * The next plan on an office visit belongs on the calendar (owner, 2026-11-17).
 *
 * The report was "the next plan doesn't show in any calendar activity", and it was exactly right:
 * `office_visits.next_visit_date` was written by the dialog and read by NOTHING. Not the calendar,
 * not My Day, not the plan list — the column was never once used as a date filter anywhere in the
 * API, only `select`ed for display on the visit it was written on. The visit itself appeared on the
 * calendar on `visitAt`, the day the customer came in; the day the sale had promised to follow up
 * existed nowhere a person would look.
 *
 * ── Why these tests, and what each one would catch ──
 *
 * The fix adds a fifth source to one endpoint, so the endpoint is what is exercised here, with a
 * fake Prisma that answers the two office-visit queries separately — they ask for DIFFERENT rows
 * (a visit in October can carry a plan in November) and a fake that conflates them would let a
 * whole class of mistake through unnoticed.
 */

type Row = Record<string, any>;

const D = (iso: string) => new Date(iso);

/** A visit that happened on 17 Nov and promises a follow-up on the 18th. */
const VISIT: Row = {
  id: 'ov1',
  customerName: 'Mr. Ahktar',
  agencyId: 'ag1',
  saleId: 'u-anna',
  visitAt: D('2026-11-17T03:00:00.000Z'), // 10:00 Bangkok
  nextVisitDate: D('2026-11-18T00:00:00.000Z'), // @db.Date — UTC midnight
  nextPlanStatus: 'planned',
  nextAction: 'Need to contact and update Mr. Ahktar',
  purpose: 'appointment',
  status: 'completed',
  photos: [],
  deletedAt: null,
};

/**
 * `officeVisit.findMany` is called twice with different `where`s. The fake routes on the shape of
 * the filter rather than on call order, so a test still reads correctly if the two queries are ever
 * reordered — and `nextPlanWhere` is captured so a test can assert WHICH bounds were used.
 */
function make(opts: { visits?: Row[]; plans?: Row[]; agencies?: Row[]; users?: Row[]; followUps?: Row[] } = {}) {
  const captured: { nextPlanWhere?: any; visitWhere?: any } = {};
  const db: any = {
    appointment: { findMany: jest.fn().mockResolvedValue([]) },
    visitPlan: { findMany: jest.fn().mockResolvedValue([]) },
    task: { findMany: jest.fn().mockResolvedValue([]) },
    officeVisit: {
      findMany: jest.fn().mockImplementation((args: any) => {
        if (args?.where?.nextVisitDate) {
          captured.nextPlanWhere = args.where;
          return Promise.resolve(opts.plans ?? []);
        }
        captured.visitWhere = args?.where;
        return Promise.resolve(opts.visits ?? []);
      }),
    },
    agency: { findMany: jest.fn().mockResolvedValue(opts.agencies ?? []) },
    user: { findMany: jest.fn().mockResolvedValue(opts.users ?? []) },
    sellerFollowUp: { findMany: jest.fn().mockResolvedValue(opts.followUps ?? []) },
  };
  const ctrl = new AppointmentController(
    db,
    { emitChange: jest.fn() } as never,
    { log: jest.fn() } as never,
    { syncFromAppointment: jest.fn() } as never,
    { levelFor: jest.fn().mockResolvedValue('company'), teamScope: jest.fn() } as never,
  );
  return { ctrl, db, captured };
}

const NOV = ['2026-11-01', '2026-11-30'] as const;

describe('a next plan that became a follow-up activity (2026-12-08)', () => {
  it('is on the calendar once: as the activity, not as the plan as well', async () => {
    const { ctrl, db } = make({ visits: [VISIT], plans: [VISIT], followUps: [{ originId: VISIT.id }] });
    const events: any[] = await ctrl.calendar(...NOV);
    expect(events.some((e) => e.sourceType === 'next_plan')).toBe(false);
    expect(events.some((e) => e.sourceType === 'office_visit')).toBe(true);
    // only a follow-up that HAS an activity or a task takes its place
    expect(db.sellerFollowUp.findMany.mock.calls[0][0].where.OR).toEqual([{ planId: { not: null } }, { taskId: { not: null } }]);
  });
});

describe('a next plan reaches the calendar at all', () => {
  it('comes back on the day it is DUE, not the day the visit happened', async () => {
    const { ctrl } = make({ visits: [VISIT], plans: [VISIT] });
    const events: any[] = await ctrl.calendar(...NOV);

    const plan = events.find((e) => e.sourceType === 'next_plan');
    expect(plan).toBeDefined();
    expect(plan.date).toBe('2026-11-18');

    // Control: the visit itself is still on its own day. If this ever fails the fix has MOVED the
    // visit instead of adding an event beside it, which is a different and worse bug.
    const visit = events.find((e) => e.sourceType === 'office_visit');
    expect(visit.date).toBe('2026-11-17');
  });

  it('carries the plan text and the visit it was written on, so the day reads without opening it', async () => {
    const { ctrl } = make({ plans: [VISIT] });
    const [plan]: any[] = await ctrl.calendar(...NOV);
    expect(plan.nextAction).toBe('Need to contact and update Mr. Ahktar');
    expect(plan.plannedOn).toBe('2026-11-17');
    expect(plan.statusLabel).toBe('Planned');
  });

  it('the two events for one visit do not share an id', async () => {
    // They are rendered in the same list, keyed by id. Equal ids collide as React keys and make
    // "which one did I just click" undecidable — the reason for the `np:` prefix.
    const { ctrl } = make({ visits: [VISIT], plans: [VISIT] });
    const events: any[] = await ctrl.calendar(...NOV);
    const ids = events.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);

    const plan = events.find((e) => e.sourceType === 'next_plan');
    expect(plan.id).toBe('np:ov1');
    expect(plan.visitId).toBe('ov1'); // the id that opens the visit
  });

  it('a visit with no next plan date produces no plan event', async () => {
    // The database query is what enforces this, so the fake returns nothing for the plan query —
    // what is being checked is that no event is synthesised from the visit rows regardless.
    const { ctrl } = make({ visits: [{ ...VISIT, nextVisitDate: null, nextPlanStatus: null }], plans: [] });
    const events: any[] = await ctrl.calendar(...NOV);
    expect(events.filter((e) => e.sourceType === 'next_plan')).toHaveLength(0);
    expect(events.filter((e) => e.sourceType === 'office_visit')).toHaveLength(1);
  });
});

describe('which plans are shown', () => {
  const withStatus = (s: string | null) => ({ ...VISIT, id: `ov-${s ?? 'none'}`, nextPlanStatus: s });

  it('cancelled is dropped and done is kept', async () => {
    const { ctrl } = make({ plans: [withStatus('planned'), withStatus('in_progress'), withStatus('done'), withStatus('cancelled')] });
    const events: any[] = await ctrl.calendar(...NOV);
    const shown = events.map((e) => e.status).sort();
    // Both directions asserted together: a filter that dropped everything, or one that dropped
    // nothing, each fails on one half of this.
    expect(shown).toEqual(['done', 'in_progress', 'planned']);
  });

  it('a date with no status set is a plan — the date is the intent', async () => {
    const { ctrl } = make({ plans: [withStatus(null)] });
    const [plan]: any[] = await ctrl.calendar(...NOV);
    expect(plan.status).toBe('planned');
    expect(plan.color).toBe(NEXT_PLAN_STATUS_COLOR.planned);
  });

  it('the seller filter applies to plans, not only to visits', async () => {
    const { ctrl } = make({ plans: [VISIT, { ...VISIT, id: 'ov2', saleId: 'u-ben' }] });
    const mine: any[] = await ctrl.calendar(...NOV, undefined, undefined, 'u-ben');
    expect(mine.map((e) => e.visitId)).toEqual(['ov2']);
  });

  it('search matches the plan text as well as the name', async () => {
    const { ctrl } = make({ plans: [VISIT] });
    expect(await ctrl.calendar(...NOV, 'Ahktar')).toHaveLength(1);
    expect(await ctrl.calendar(...NOV, 'update Mr')).toHaveLength(1);
    expect(await ctrl.calendar(...NOV, 'zzz-nobody')).toHaveLength(0); // control
  });
});

describe('the parts that would have failed quietly', () => {
  it('resolves names for a plan whose own visit is outside the range', async () => {
    // The whole point of the second query: an October visit pointing at a November date. The name
    // maps used to be built from the office-visit rows alone, so this plan would have lost its
    // agency and seller names — and, worse, would have escaped the seller filter silently.
    const { ctrl } = make({
      visits: [], // the visit itself is not in this month
      plans: [VISIT],
      agencies: [{ id: 'ag1', name: 'Baan Dee Property' }],
      users: [{ id: 'u-anna', name: 'Anna' }],
    });
    const [plan]: any[] = await ctrl.calendar(...NOV);
    expect(plan.agencyName).toBe('Baan Dee Property');
    expect(plan.saleName).toBe('Anna');
  });

  it('asks the database for its own rows — the id lists cover both queries', async () => {
    const { ctrl, db } = make({ visits: [], plans: [VISIT] });
    await ctrl.calendar(...NOV);
    expect(db.agency.findMany.mock.calls[0][0].where.id.in).toContain('ag1');
    expect(db.user.findMany.mock.calls[0][0].where.id.in).toContain('u-anna');
  });

  it('bounds a @db.Date column by midnights, not by Bangkok instants', async () => {
    // `next_visit_date` is `@db.Date`: it is stored at UTC midnight and has no time of day, so the
    // gte/lte midnight pair is right and the 17:00Z business-instant pair the TIMESTAMP columns
    // need would shift it by a day. Pinned because the repository has been swept for the opposite
    // mistake twice, and a sweep that "fixes" this one would move every follow-up.
    const { ctrl, captured } = make({ plans: [VISIT] });
    await ctrl.calendar(...NOV);
    expect(captured.nextPlanWhere.nextVisitDate.gte.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(captured.nextPlanWhere.nextVisitDate.lte.getUTCDate()).toBe(30);
    expect(captured.nextPlanWhere.deletedAt).toBeNull();
  });

  it('a deleted visit cannot drag its plan onto the calendar', async () => {
    const { ctrl, captured } = make({ plans: [VISIT] });
    await ctrl.calendar(...NOV);
    // Asserted on the query rather than on a row, because the soft-delete is what the query does.
    expect(captured.nextPlanWhere).toMatchObject({ deletedAt: null });
  });
});

describe('the colour cannot be mistaken for another source', () => {
  it('no next-plan colour is one the other four sources already use', () => {
    // The calendar reads by colour before it reads by text. These are the literals in
    // appointment.controller.ts: office-visit purposes, task priorities and the appointment palette -
    // and, since 2026-12-15, a visit plan in its Agency Matrix colour (P, C, V, U, B, O ...), which
    // replaced the one site-visit green (#16A34A) this list used to hold.
    const taken = new Set([
      '#0EA5E9', '#2563EB', '#059669', '#7C3AED', '#D97706', '#64748B', // office visit purposes
      ...Object.values(ACTIVITY_META).map((m) => m.color), // site visits, and old-form V / C / B
      '#DC2626', '#EA580C', '#0284C7', // task priorities
      '#7030A0', '#E91E63', '#0F766E', '#0369A1', '#B45309', '#9333EA', '#BE123C', // appointments
    ]);
    for (const c of Object.values(NEXT_PLAN_STATUS_COLOR)) expect(taken.has(c)).toBe(false);
    // Control: the set really does hold colours, so the loop is not comparing against nothing.
    expect(taken.has(ACTIVITY_META.visit.color)).toBe(true);
  });

  it('every status has its own colour and an unknown one still gets a colour', () => {
    expect(new Set(Object.values(NEXT_PLAN_STATUS_COLOR)).size).toBe(Object.keys(NEXT_PLAN_STATUS_COLOR).length);
    expect(nextPlanColor('not_a_status')).toBe(NEXT_PLAN_STATUS_COLOR.planned);
    expect(nextPlanColor(null)).toBe(NEXT_PLAN_STATUS_COLOR.planned);
  });
});

describe('nextPlanOnCalendar', () => {
  it('needs a date before anything else', () => {
    expect(nextPlanOnCalendar({ nextVisitDate: null, nextPlanStatus: 'planned' })).toBe(false);
  });

  it('drops only the cancelled ones, and tolerates the spellings the writer normalises', () => {
    const d = D('2026-11-18T00:00:00.000Z');
    expect(nextPlanOnCalendar({ nextVisitDate: d, nextPlanStatus: 'cancelled' })).toBe(false);
    expect(nextPlanOnCalendar({ nextVisitDate: d, nextPlanStatus: 'Cancelled' })).toBe(false);
    expect(nextPlanOnCalendar({ nextVisitDate: d, nextPlanStatus: 'planned' })).toBe(true);
    expect(nextPlanOnCalendar({ nextVisitDate: d, nextPlanStatus: 'done' })).toBe(true);
    expect(nextPlanOnCalendar({ nextVisitDate: d, nextPlanStatus: null })).toBe(true);
    // A status nobody recognises is not a cancellation, so the plan stays visible rather than
    // vanishing on a typo.
    expect(nextPlanOnCalendar({ nextVisitDate: d, nextPlanStatus: 'waiting for K.Nick' })).toBe(true);
  });
});
