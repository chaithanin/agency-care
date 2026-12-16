import { AppointmentController, PLAN_CARDS_MAX } from '../../src/appointment/appointment.controller';
import { ACTIVITY_META as SERVICE_META } from '../../src/agency-matrix/agency-matrix.service';
import {
  ACTIVITY_META, matrixColor, planActionLetter, planMatrixLetter,
} from '../../src/agency-matrix/matrix-letters.rules';
import { type CardPlan, pickLastTopics, planCardsFor, plannedTopicOf } from '../../src/appointment/plan-card';
import { type AppointmentSight, visitPlanSightWhere } from '../../src/appointment/appointment-access';

/**
 * The owner's feedback of 15 Dec on the Activity Calendar:
 *   #24  "the colours should match the Agency Matrix, and show the seller's photo on each activity" -
 *        every plan was painted one green of the calendar's own.
 *   #22  "the plan card should show the agency history, notes, files, logo, last topic, planned
 *        topic, and who made the plan and when" - all stored already, none of it sent.
 *
 * These drive the controller and the card builder with hand-made fakes, the way the other calendar
 * specs do. The point of each is in its name.
 */

type Row = Record<string, any>;
const D = (iso: string) => new Date(iso);

function ctlWith(db: Row) {
  return new AppointmentController(
    db as never,
    { emitChange: jest.fn() } as never,
    { log: jest.fn() } as never,
    { syncFromAppointment: jest.fn() } as never,
    { levelFor: jest.fn().mockResolvedValue('company'), teamScope: jest.fn() } as never,
  );
}

/** A seller who sees their own work and agency ag-own only. */
const SELLER: AppointmentSight = { all: false, userIds: ['u-sam'], employeeIds: ['e-sam'], leadIds: [], agencyIds: ['ag-own'] };

// ── #24 the Matrix's letter and colour ─────────────────────────────────────────────────────────────

describe('a plan is painted as the Agency Matrix paints it', () => {
  it('a visit not yet made is P, a made one V, as on the Matrix', () => {
    expect(planMatrixLetter({ workflowTemplate: 'routine_visit', actionType: 'visit', status: 'pending' })).toBe('plan');
    expect(planMatrixLetter({ workflowTemplate: 'routine_visit', actionType: 'visit', status: 'done' })).toBe('visit');
    expect(planMatrixLetter({ actionType: 'Visit Agency Office', status: 'done' })).toBe('visit');
  });

  it('a Call / Text shows only its P until it is done, then C - the Matrix holds the C back', () => {
    expect(planMatrixLetter({ workflowTemplate: 'call_appointment', actionType: 'call', status: 'pending' })).toBe('plan');
    expect(planMatrixLetter({ workflowTemplate: 'call_appointment', actionType: 'call', status: 'done' })).toBe('call');
    // a plain call that is not the Call / Text workflow is a C on the Matrix straight away
    expect(planMatrixLetter({ workflowTemplate: null, actionType: 'call', status: 'pending' })).toBe('call');
  });

  it('a report-only type says its own letter, and U / B / O are their own', () => {
    expect(planMatrixLetter({ workflowTemplate: 'new_customer_by_agency', actionType: 'visit', status: 'done' })).toBe('bring_customer');
    expect(planMatrixLetter({ workflowTemplate: 'agency_visits_us', status: 'pending' })).toBe('visit_us');
    expect(planMatrixLetter({ workflowTemplate: 'orientation', status: 'done' })).toBe('other');
    expect(planMatrixLetter({ actionType: 'bring_customer', status: 'pending' })).toBe('bring_customer');
  });

  it('the colour is the Matrix table\'s, and an unknown letter is grey like O', () => {
    expect(matrixColor('plan')).toBe('#4472C4');
    expect(matrixColor('visit')).toBe('#70AD47');
    expect(matrixColor('nonsense')).toBe(ACTIVITY_META.other.color);
    expect(matrixColor(null)).toBe(ACTIVITY_META.other.color);
  });

  it('the Matrix service reads the same table and the same rule - there is one copy', () => {
    expect(SERVICE_META).toBe(ACTIVITY_META);
    expect(planActionLetter('call', 'pending')).toBe('call');
    expect(planActionLetter(null, 'done')).toBe('visit');
    expect(planActionLetter(undefined, 'pending')).toBe('plan');
  });
});

describe('the calendar sends each plan its Matrix colour, letter and seller', () => {
  const plan = (id: string, over: Row) => ({
    id, agencyId: 'ag1', employeeId: `e-${id}`, planDate: D('2026-12-15T00:00:00Z'), status: 'pending', actionType: 'visit',
    workflowTemplate: 'routine_visit', agency: { id: 'ag1', name: 'Phuket Homes' },
    employee: { userId: `u-${id}`, user: { id: `u-${id}`, name: `Seller ${id}` } }, ...over,
  });
  const db = {
    appointment: { findMany: jest.fn().mockResolvedValue([]) },
    visitPlan: {
      findMany: jest.fn().mockResolvedValue([
        plan('p1', {}),
        plan('p2', { status: 'done' }),
        plan('p3', { workflowTemplate: 'call_appointment', actionType: 'call', status: 'done' }),
        plan('p4', { workflowTemplate: 'agency_visits_us', actionType: 'visit_us' }),
      ]),
    },
    task: { findMany: jest.fn().mockResolvedValue([]) },
    officeVisit: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    sellerFollowUp: { findMany: jest.fn().mockResolvedValue([]) },
  };

  it('P blue, V green, C purple, U yellow - not one green for all', async () => {
    const events = await ctlWith(db).calendar('2026-12-01', '2026-12-31') as Row[];
    const by = new Map(events.map((e) => [e.id, e]));
    expect(by.get('p1')).toMatchObject({ matrixLetter: 'plan', color: ACTIVITY_META.plan.color });
    expect(by.get('p2')).toMatchObject({ matrixLetter: 'visit', color: ACTIVITY_META.visit.color });
    expect(by.get('p3')).toMatchObject({ matrixLetter: 'call', color: ACTIVITY_META.call.color });
    expect(by.get('p4')).toMatchObject({ matrixLetter: 'visit_us', color: ACTIVITY_META.visit_us.color });
    expect(events.some((e) => e.color === '#16A34A')).toBe(false);
  });

  it('each plan names its seller by user AND employee, so the face is found either way', async () => {
    const events = await ctlWith(db).calendar('2026-12-01', '2026-12-31') as Row[];
    expect(events.find((e) => e.id === 'p1')).toMatchObject({ saleId: 'u-p1', saleName: 'Seller p1', employeeId: 'e-p1' });
  });

  it('the calendar stays light: no card is read for a month of plans', async () => {
    db.user.findMany.mockClear();
    const events = await ctlWith(db).calendar('2026-12-01', '2026-12-31') as Row[];
    for (const e of events) expect(e).not.toHaveProperty('planCard');
    expect(db.user.findMany).not.toHaveBeenCalled();
  });
});

// ── #22 the plan card ─────────────────────────────────────────────────────────────────────────────

const PLAN: CardPlan & Row = {
  id: 'p-today', agencyId: 'ag-own', planDate: D('2026-12-15T00:00:00Z'), createdById: 'u-boss', createdAt: D('2026-12-10T02:30:00Z'),
  purpose: ['Inform about new project'], actionType: 'visit', requestDetails: 'Bring the new price list', note: '[matrix] Bring the new price list',
};

/** A fake with every table a card reads; `calls` counts the reads so a test can see none is per plan. */
function cardDb(opts: { previous?: Row[]; latest?: Row[]; logs?: Row[]; fail?: string[] } = {}) {
  const calls: Record<string, number> = {};
  const wheres: Row[] = [];
  const hit = (k: string) => { calls[k] = (calls[k] ?? 0) + 1; if (opts.fail?.includes(k)) throw new Error(`${k} is down`); };
  const db = {
    user: { findMany: jest.fn(async () => { hit('user'); return [{ id: 'u-boss', name: 'Khun Boss' }]; }) },
    agency: {
      findMany: jest.fn(async () => {
        hit('agency');
        return [
          { id: 'ag-own', logo: 'https://cdn/logo.png', remark: 'Pays late - ask for the deposit first' },
          { id: 'ag-other', logo: null, remark: 'Internal: owner is difficult' },
        ];
      }),
    },
    visitPlan: {
      groupBy: jest.fn(async (a: Row) => { hit('groupBy'); wheres.push(a.where); return opts.latest ?? []; }),
      findMany: jest.fn(async (a: Row) => { hit('findMany'); wheres.push(a.where); return opts.previous ?? []; }),
    },
    conversationLog: { findMany: jest.fn(async () => { hit('conversationLog'); return opts.logs ?? []; }) },
  };
  return { db, calls, wheres };
}

describe('the plan card', () => {
  it('says who made the plan and when, the agency logo and note, and the topic planned', async () => {
    const { db } = cardDb();
    const card = (await planCardsFor(db as never, { all: true }, [PLAN])).get('p-today')!;
    expect(card).toMatchObject({
      createdBy: { id: 'u-boss', name: 'Khun Boss' },
      createdAt: '2026-12-10T02:30:00.000Z',
      agencyLogo: 'https://cdn/logo.png',
      agencyNote: 'Pays late - ask for the deposit first',
      agencyInSight: true,
    });
    // the request and the note said the same once the system's [matrix] tag is taken off
    expect(card.plannedTopic).toBe('Inform about new project · Bring the new price list');
  });

  it('a plan with no creator recorded says so rather than guessing', async () => {
    const { db } = cardDb();
    const card = (await planCardsFor(db as never, { all: true }, [{ ...PLAN, createdById: null }])).get('p-today')!;
    expect(card.createdBy).toBeNull();
  });

  it('the agency note is sent only for an agency in the caller\'s sight', async () => {
    const { db } = cardDb();
    const cards = await planCardsFor(db as never, SELLER, [PLAN, { ...PLAN, id: 'p-attended', agencyId: 'ag-other' }]);
    expect(cards.get('p-today')).toMatchObject({ agencyNote: 'Pays late - ask for the deposit first', agencyInSight: true });
    // a plan they only attended: the logo is the plan's, the agency's internal note is not theirs to read
    expect(cards.get('p-attended')).toMatchObject({ agencyNote: null, agencyInSight: false });
  });

  it('the last topic is the latest activity at the agency on an EARLIER day, with what was written', async () => {
    const previous = [
      { id: 'p-old', agencyId: 'ag-own', planDate: D('2026-11-20T00:00:00Z'), employee: { name: 'Anna' }, report: { summary: 'Asked about Love It' } },
      { id: 'p-last', agencyId: 'ag-own', planDate: D('2026-12-01T00:00:00Z'), employee: { name: 'Sam' }, report: { summary: 'Wants the new price list' } },
    ];
    const { db } = cardDb({ previous, latest: [{ agencyId: 'ag-own', _max: { planDate: D('2026-12-01T00:00:00Z') } }] });
    const card = (await planCardsFor(db as never, { all: true }, [PLAN])).get('p-today')!;
    expect(card.lastTopic).toEqual({ planId: 'p-last', date: '2026-12-01', by: 'Sam', text: 'Wants the new price list' });
  });

  it('the conversation log of that activity is part of its topic', async () => {
    const previous = [{ id: 'p-last', agencyId: 'ag-own', planDate: D('2026-12-01T00:00:00Z'), employee: { name: 'Sam' }, report: null }];
    const logs = [{ visitPlanId: 'p-last', topic: 'Commission for Q1', details: 'Asked for 3%', customerNeeds: null, result: null, nextAction: null }];
    const { db } = cardDb({ previous, latest: [{ agencyId: 'ag-own', _max: { planDate: D('2026-12-01T00:00:00Z') } }], logs });
    const card = (await planCardsFor(db as never, { all: true }, [PLAN])).get('p-today')!;
    expect(card.lastTopic?.text).toBe('Conversation: Commission for Q1 · Asked for 3%');
  });

  it('the last topic is read only from plans in the caller\'s sight', async () => {
    const { db, wheres } = cardDb({ latest: [{ agencyId: 'ag-own', _max: { planDate: D('2026-12-01T00:00:00Z') } }] });
    await planCardsFor(db as never, SELLER, [PLAN]);
    expect(wheres.length).toBeGreaterThan(0);
    for (const w of wheres) expect(w.AND).toContainEqual(visitPlanSightWhere(SELLER));
  });

  it('a hundred plans cost the same few reads as one - nothing is read per plan', async () => {
    const plans = Array.from({ length: 100 }, (_, i) => ({
      ...PLAN, id: `p${i}`, agencyId: i % 2 ? 'ag-own' : 'ag-other', planDate: D(`2026-12-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00Z`),
    }));
    const { db, calls } = cardDb({
      previous: [{ id: 'x', agencyId: 'ag-own', planDate: D('2026-11-01T00:00:00Z'), employee: null, report: { summary: 'x' } }],
      latest: [{ agencyId: 'ag-own', _max: { planDate: D('2026-11-01T00:00:00Z') } }],
    });
    const cards = await planCardsFor(db as never, { all: true }, plans);
    expect(cards.size).toBe(100);
    expect(calls).toEqual({ user: 1, agency: 1, groupBy: 1, findMany: 2, conversationLog: 1 });
  });

  it('a lookup that fails leaves its part out; the card is still the plan', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { db } = cardDb({ fail: ['user', 'groupBy'] });
    const card = (await planCardsFor(db as never, { all: true }, [PLAN])).get('p-today')!;
    expect(card).toMatchObject({ createdBy: null, lastTopic: null, agencyLogo: 'https://cdn/logo.png' });
    expect(card.plannedTopic).toBeTruthy();
    warn.mockRestore();
  });

  it('no plans, no reads', async () => {
    const { db, calls } = cardDb();
    expect((await planCardsFor(db as never, { all: true }, [])).size).toBe(0);
    expect(calls).toEqual({});
  });
});

describe('choosing the last topic', () => {
  const at = (id: string, agencyId: string, day: string) => ({ id, agencyId, planDate: D(`${day}T00:00:00Z`) });

  it('newest earlier day wins; the same day and the plan itself are not "last time"', () => {
    const plans = [at('p', 'a', '2026-12-15')];
    const previous = [at('same-day', 'a', '2026-12-15'), at('p', 'a', '2026-12-15'), at('old', 'a', '2026-11-01'), at('newer', 'a', '2026-12-10')];
    expect(pickLastTopics(plans, previous).get('p')?.id).toBe('newer');
  });

  it('each plan of one agency in a month gets the one before IT, not the month\'s newest', () => {
    const plans = [at('p1', 'a', '2026-12-05'), at('p2', 'a', '2026-12-20')];
    const previous = [at('p1', 'a', '2026-12-05'), at('before', 'a', '2026-11-28')];
    const got = pickLastTopics(plans, previous);
    expect(got.get('p1')?.id).toBe('before');
    expect(got.get('p2')?.id).toBe('p1');
  });

  it('another agency\'s activity is never this agency\'s last topic', () => {
    expect(pickLastTopics([at('p', 'a', '2026-12-15')], [at('x', 'b', '2026-12-01')]).size).toBe(0);
  });

  it('the planned topic leaves out a Matrix letter that only repeats the kind', () => {
    expect(plannedTopicOf({ ...PLAN, purpose: [], actionType: 'visit', requestDetails: null, note: null })).toBeNull();
    expect(plannedTopicOf({ ...PLAN, purpose: [], actionType: 'Follow-up Deposit', requestDetails: null, note: null })).toBe('Follow-up Deposit');
  });
});

describe('the Overview sends each plan its colour and its card', () => {
  it('a plan item carries the Matrix letter, its colour and the card', async () => {
    const { db: cards } = cardDb();
    const db = {
      ...cards,
      appointment: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      visitPlan: {
        ...cards.visitPlan,
        // the Overview's own plan query names the day at the top; the card's reads do not
        findMany: jest.fn(async (a: Row) => (a.where?.planDate?.gte
          ? [{ ...PLAN, status: 'done', workflowTemplate: 'routine_visit', employeeId: 'e-sam', agency: { id: 'ag-own', name: 'Own Agency' }, employee: { user: { id: 'u-sam', name: 'Sam' } } }]
          : [])),
      },
    };
    const d = await ctlWith(db).dashboard('2026-12-15', '2026-12-15') as Row;
    const item = d.todayItems.find((i: Row) => i.id === 'p-today');
    expect(item).toMatchObject({ matrixLetter: 'visit', color: ACTIVITY_META.visit.color, employeeId: 'e-sam' });
    expect(item.planCard).toMatchObject({ createdBy: { name: 'Khun Boss' }, agencyLogo: 'https://cdn/logo.png' });
  });
});

describe('GET /appointments/plan-cards', () => {
  function endpoint(plans: Row[]) {
    const { db } = cardDb();
    const all = { ...db, visitPlan: { ...db.visitPlan, findMany: jest.fn(async (a: Row) => (a.where?.id ? plans : [])) } };
    return { ctl: ctlWith(all), find: all.visitPlan.findMany };
  }

  it('answers the cards of the ids asked for, keyed by id', async () => {
    const { ctl } = endpoint([PLAN]);
    const res = await ctl.planCards('p-today');
    expect(Object.keys(res.cards)).toEqual(['p-today']);
    expect(res.cards['p-today']).toMatchObject({ createdBy: { name: 'Khun Boss' } });
  });

  it('cleans the ids - blanks dropped, repeats once - and reads at most PLAN_CARDS_MAX', async () => {
    const { ctl, find } = endpoint([]);
    await ctl.planCards(' a, ,b,a ');
    expect(find.mock.calls[0][0].where.id).toEqual({ in: ['a', 'b'] });
    find.mockClear();
    await ctl.planCards(Array.from({ length: 500 }, (_, i) => `id${i}`).join(','));
    expect(find.mock.calls[0][0].where.id.in).toHaveLength(PLAN_CARDS_MAX);
  });

  it('nothing asked, nothing read', async () => {
    const { ctl, find } = endpoint([PLAN]);
    expect(await ctl.planCards('')).toEqual({ cards: {} });
    expect(find).not.toHaveBeenCalled();
  });

  it('a seller is answered only for plans in their sight - the calendar\'s own rule', async () => {
    const { ctl, find } = endpoint([]);
    // the sight itself is customer-sight's to work out (and its own specs'); here it is given
    jest.spyOn(ctl as any, 'sightOf').mockResolvedValue(SELLER);
    await ctl.planCards('p-today', { id: 'u-sam', role: 'sales' } as never);
    expect(find.mock.calls[0][0].where).toEqual({ id: { in: ['p-today'] }, AND: [visitPlanSightWhere(SELLER)] });
  });
});
