import 'reflect-metadata';
import { AgencyOnboardingService } from '../../src/agency-onboarding/agency-onboarding.service';
import { AgencyOnboardingController } from '../../src/agency-onboarding/agency-onboarding.controller';
import { ONBOARDING_PHASES } from '../../src/agency-onboarding/onboarding-catalogue';
import { COMPLETED, NOT_STARTED, buildPipeline, pageFiltersOf, windowStart } from '../../src/agency-onboarding/onboarding-pipeline.rules';
import {
  calendarEntries, followUpOwed, itemStamps, phaseDoneDays, sortEntries,
} from '../../src/agency-onboarding/onboarding-calendar.rules';
import { bangkokToday } from '../../src/common/day-range';

/**
 * The Onboarding page's Pipeline and Calendar views (owner, 2026-12-31: "Please add option to see as
 * Callander view or pipline view of agency onboarding … So we can easely see the information").
 *
 * The Pipeline is New Acquisition's board read through the page's own filters; the Calendar puts each
 * onboarding on its next follow-up, its start, the day each phase was finished and its completion.
 * Both are built from the Onboarding list, so they see what its cards see and nothing more.
 */

type Row = Record<string, any>;
const at = (d: string, hm = '05:00') => new Date(`${d}T${hm}:00Z`);

// ── the follow-up owed ───────────────────────────────────────────────────────

describe('the follow-up an onboarding owes', () => {
  const today = '2026-12-31';

  it('is the one set by the newest activity that set one', () => {
    const owed = followUpOwed([
      { type: 'Call', createdAt: at('2026-12-01'), nextFollowUp: at('2026-12-10', '00:00') },
      { type: 'Visit', createdAt: at('2026-12-05'), nextFollowUp: at('2027-01-08', '00:00') },
      { type: 'Meeting', createdAt: at('2026-12-06'), nextFollowUp: null },
    ], today);
    expect(owed).toEqual({ day: '2027-01-08', type: 'Visit', late: false });
  });

  it('is late once its day has passed with nothing logged since: red on the calendar', () => {
    expect(followUpOwed([{ type: 'Call', createdAt: at('2026-12-20'), nextFollowUp: at('2026-12-28', '00:00') }], today))
      .toEqual({ day: '2026-12-28', type: 'Call', late: true });
  });

  it('is made, and owed no longer, once anything is logged on or after its day', () => {
    expect(followUpOwed([
      { type: 'Call', createdAt: at('2026-12-20'), nextFollowUp: at('2026-12-28', '00:00') },
      { type: 'Visit', createdAt: at('2026-12-28', '09:00'), nextFollowUp: null },
    ], today)).toBeNull();
  });

  it('something logged before its day does not make it', () => {
    expect(followUpOwed([
      { type: 'Call', createdAt: at('2026-12-20'), nextFollowUp: at('2027-01-05', '00:00') },
      { type: 'Visit', createdAt: at('2026-12-22'), nextFollowUp: null },
    ], today)).toMatchObject({ day: '2027-01-05', late: false });
  });

  it('one set for the same day it was logged is still owed (the activity that set it is not the follow-up)', () => {
    expect(followUpOwed([{ type: 'Call', createdAt: at(today, '02:00'), nextFollowUp: at(today, '00:00') }], today))
      .toEqual({ day: today, type: 'Call', late: false });
  });

  it('none is owed when no activity set one', () => {
    expect(followUpOwed([], today)).toBeNull();
    expect(followUpOwed([{ type: 'Call', createdAt: at('2026-12-20'), nextFollowUp: null }], today)).toBeNull();
  });

  it('a finished onboarding is never late', () => {
    expect(followUpOwed([{ type: 'Call', createdAt: at('2026-12-01'), nextFollowUp: at('2026-12-10', '00:00') }], today, true))
      .toMatchObject({ late: false });
  });

  it('days are Bangkok days: a follow-up set at 00:30 Bangkok is that day', () => {
    expect(followUpOwed([{ createdAt: at('2026-12-01'), nextFollowUp: '2027-01-04T17:30:00Z' }], today)!.day).toBe('2027-01-05');
  });
});

// ── a phase's day ────────────────────────────────────────────────────────────

describe('the day a phase was finished', () => {
  const items = [
    { key: 'profile_name', phase: 1, required: true, done: true },
    { key: 'doc_owner_id', phase: 1, required: true, done: true },
    { key: 'bank_details', phase: 1, required: true, done: true },
    { key: 'profile_last_units', phase: 1, required: false, done: false },
    { key: 'p2_line_group', phase: 2, required: true, done: true },
    { key: 'p2_intro', phase: 2, required: true, done: true },
    { key: 'p3_system', phase: 3, required: true, done: false },
    { key: 'p4_profile_only', phase: 4, required: true, done: true },
  ];
  const stamps = {
    doc_owner_id: at('2026-12-03'),
    bank_details: at('2026-12-04', '18:00'), // 01:00 on the 5th in Bangkok
    p2_line_group: at('2026-12-10'),
    p2_intro: '2026-12-12T08:00:00.000Z',
    p3_system: at('2026-12-20'),
  };

  it('is the newest time on its required items, as a Bangkok day', () => {
    expect(phaseDoneDays(items, stamps)).toEqual([{ phase: 1, day: '2026-12-05' }, { phase: 2, day: '2026-12-12' }]);
  });

  it('a phase with a required item left is not finished, whatever was ticked in it', () => {
    expect(phaseDoneDays(items, stamps).some((p) => p.phase === 3)).toBe(false);
  });

  it('a phase whose items carry no time at all is not placed', () => {
    expect(phaseDoneDays(items, stamps).some((p) => p.phase === 4)).toBe(false);
  });

  it('the times come from the checklist ticks, the documents\' verification and the bank\'s last save', () => {
    expect(itemStamps({
      checklist: { p2_intro: { done: true, at: '2026-12-12T08:00:00.000Z' }, p2_undone: { done: false }, p2_no_time: { done: true } },
      docs: [{ docKey: 'owner_id', verifiedAt: at('2026-12-03') }, { docKey: 'bank_book', verifiedAt: null }],
      bankSavedAt: at('2026-12-04'),
    })).toEqual({ p2_intro: '2026-12-12T08:00:00.000Z', doc_owner_id: at('2026-12-03'), bank_details: at('2026-12-04') });
  });
});

describe('an onboarding\'s entries on the calendar', () => {
  const o = { agencyId: 'A1', agencyName: 'Sea View', agencyCode: 'AG1', status: 'in_progress', phase: 3, employeeId: 'e-ann', employeeName: 'Ann' };
  const entries = calendarEntries(o, {
    startedAt: at('2026-12-01'),
    completedAt: null,
    phasesDone: [{ phase: 1, day: '2026-12-05' }, { phase: 2, day: '2026-12-12' }],
    followUp: { day: '2026-12-28', type: 'Call', late: true },
  }, (no) => (no === 1 ? 'Pre-Onboarding' : 'Communication'));

  it('its start, each phase finished and its follow-up, in day order', () => {
    expect(entries.map((e) => [e.day, e.kind, e.label])).toEqual([
      ['2026-12-01', 'started', 'Started'],
      ['2026-12-05', 'phase_done', 'Phase 1 done'],
      ['2026-12-12', 'phase_done', 'Phase 2 done'],
      ['2026-12-28', 'follow_up', 'Follow-up'],
    ]);
    expect(entries.find((e) => e.kind === 'phase_done')).toMatchObject({ donePhase: 1, donePhaseName: 'Pre-Onboarding', id: 'A1:phase_done:1' });
    expect(entries.find((e) => e.kind === 'follow_up')).toMatchObject({ late: true, activityType: 'Call', id: 'A1:follow_up', employeeName: 'Ann' });
  });

  it('and its completion, when it is completed; only a late follow-up is late', () => {
    const done = calendarEntries({ ...o, status: 'completed' }, { startedAt: at('2026-12-01'), completedAt: at('2026-12-30'), phasesDone: [], followUp: null });
    expect(done.map((e) => e.kind)).toEqual(['started', 'completed']);
    expect(done.every((e) => !e.late)).toBe(true);
  });

  it('within a day: follow-ups first, the late ones leading', () => {
    const day = '2026-12-28';
    const sorted = sortEntries([
      { day, kind: 'completed' as const, late: false, agencyName: 'A' },
      { day, kind: 'follow_up' as const, late: false, agencyName: 'B' },
      { day, kind: 'follow_up' as const, late: true, agencyName: 'C' },
      { day: '2026-12-27', kind: 'started' as const, late: false, agencyName: 'D' },
    ]);
    expect(sorted.map((e) => e.agencyName)).toEqual(['D', 'C', 'B', 'A']);
  });
});

// ── the Pipeline view's board ────────────────────────────────────────────────

describe('the Onboarding page\'s board keeps every onboarding its filters let through', () => {
  const since = '2026-10-31';
  const ob = (agencyId: string, status: string, phase: number, addedAt: string) => ({ agencyId, agencyName: agencyId, status, phase, addedAt });
  const rows = [ob('OPEN', 'in_progress', 2, '2026-12-01T03:00:00Z'), ob('OLD-DONE', 'completed', 7, '2025-03-01T03:00:00Z')];

  it('a finished onboarding of an agency added long ago stays on it (New Acquisition drops it)', () => {
    const page = buildPipeline(ONBOARDING_PHASES, rows, [], since, { everyOnboarding: true });
    expect(page.find((c) => c.key === COMPLETED)!.cards.map((c) => c.agencyId)).toEqual(['OLD-DONE']);
    const acquisition = buildPipeline(ONBOARDING_PHASES, rows, [], since);
    expect(acquisition.find((c) => c.key === COMPLETED)!.cards).toHaveLength(0);
  });

  it('only the page filters that are set are passed on', () => {
    expect(pageFiltersOf({ status: ' waiting_agency ', phase: '', from: undefined, to: '2026-12-31' })).toEqual({ status: 'waiting_agency', to: '2026-12-31' });
    expect(pageFiltersOf({})).toEqual({});
  });
});

// ── a fake database that answers the Onboarding list's own reads ────────────

const sight = (employeeIds: string[]) => ({ all: false, employeeIds, userIds: [], teamIds: [], dealLeadIds: [], dealAgencyIds: [] });

function matchesAgency(a: Row, where: Row | undefined): boolean {
  if (!where) return true;
  if (where.AND && !where.AND.every((w: Row) => matchesAgency(a, w))) return false;
  if (where.OR) {
    const ok = where.OR.some((w: Row) => {
      if (w.assignments) return a.assignments.some((s: Row) => s.isActive && w.assignments.some.employeeId.in.includes(s.employeeId));
      if (w.id) return w.id.in.includes(a.id);
      if (w.name) return a.name.toLowerCase().includes(String(w.name.contains).toLowerCase());
      if (w.code) return a.code.toLowerCase().includes(String(w.code.contains).toLowerCase());
      return false;
    });
    if (!ok) return false;
  }
  if (where.id?.in && !where.id.in.includes(a.id)) return false;
  if (where.createdAt?.gte && !(a.createdAt >= where.createdAt.gte)) return false;
  if (where.createdAt?.lt && !(a.createdAt < where.createdAt.lt)) return false;
  return true;
}

function matchesPhase(p: Row, where: Row | undefined): boolean {
  if (!where) return true;
  if (where.agencyId?.in && !where.agencyId.in.includes(p.agencyId)) return false;
  if (where.OR) {
    return where.OR.some((w: Row) =>
      (w.agencyId && w.agencyId.in.includes(p.agencyId))
      || (w.employeeId && w.employeeId.in.includes(p.employeeId))
      || (w.participants && (p.participants ?? []).some((x: Row) => w.participants.some.employeeId.in.includes(x.employeeId))));
  }
  return true;
}

function fakeDb(db: { agencies: Row[]; phases: Row[]; activities?: Row[]; docs?: Row[]; banks?: Row[]; employees?: Row[] }) {
  const pick = (rows: Row[], q: Row) => rows.filter((r) => !q?.where?.agencyId?.in || q.where.agencyId.in.includes(r.agencyId));
  return {
    agency: { findMany: jest.fn(async (q: Row) => db.agencies.filter((a) => matchesAgency(a, q?.where)).slice(0, q?.take ?? 1e9)) },
    agencyOnboardingPhase: {
      findMany: jest.fn(async (q: Row) => db.phases.filter((p) => matchesPhase(p, q?.where)).map((p) => ({ participants: [], ...p }))),
    },
    agencyOnboardingDocument: { findMany: jest.fn(async (q: Row) => pick(db.docs ?? [], q)) },
    agencyOnboardingBank: { findMany: jest.fn(async (q: Row) => pick(db.banks ?? [], q)) },
    agencyOnboardingActivity: { findMany: jest.fn(async (q: Row) => pick(db.activities ?? [], q)) },
    employee: { findMany: jest.fn(async (q: Row) => (db.employees ?? []).filter((e) => !q?.where?.id?.in || q.where.id.in.includes(e.id))) },
    $queryRaw: jest.fn(async () => []),
  };
}

const assigned = (employeeId: string) => [{ employeeId, role: 'main', isActive: true, assignedAt: at('2026-11-01'), employee: { name: employeeId, position: 'Sales' } }];
const recent = new Date(Date.now() - 5 * 86_400_000);
const longAgo = new Date(Date.now() - 400 * 86_400_000);
const agency = (id: string, seller: string, createdAt = recent) => ({
  id, code: `AG-${id}`, name: `Agency ${id}`, province: 'Chonburi', createdAt, approvalStatus: 'active', status: 'active', assignments: assigned(seller),
});

const DB = {
  agencies: [agency('ANN-1', 'e-ann'), agency('ANN-OLD', 'e-ann', longAgo), agency('BOB-1', 'e-bob'), agency('BOB-NEW', 'e-bob'), agency('ANN-NEW', 'e-ann')],
  phases: [
    { agencyId: 'ANN-1', employeeId: 'e-ann', checklist: {}, createdAt: at('2026-12-02'), completedAt: null, updatedAt: at('2026-12-02') },
    { agencyId: 'ANN-OLD', employeeId: 'e-ann', checklist: {}, createdAt: at('2025-11-02'), completedAt: at('2025-12-20'), updatedAt: at('2025-12-20') },
    { agencyId: 'BOB-1', employeeId: 'e-bob', checklist: {}, createdAt: at('2026-12-03'), completedAt: null, updatedAt: at('2026-12-03') },
  ],
  activities: [
    { agencyId: 'ANN-1', type: 'Call', createdAt: at('2026-12-10'), nextFollowUp: at('2026-12-20', '00:00') },
    { agencyId: 'BOB-1', type: 'Visit', createdAt: at('2026-12-10'), nextFollowUp: at('2099-01-03', '00:00') },
  ],
  employees: [{ id: 'e-ann', name: 'Ann' }, { id: 'e-bob', name: 'Bob' }],
};

function service(viewerEmployeeIds: string[] | 'all') {
  const db = fakeDb(DB);
  const svc = new AgencyOnboardingService(db as never, {} as never);
  (svc as any).sightSvc = { sightFor: jest.fn(async () => (viewerEmployeeIds === 'all' ? { all: true } : sight(viewerEmployeeIds))) };
  return { svc, db };
}

/** The Bangkok day `n` days from today. */
const bangkokDay = (n: number) => new Date(Date.now() + n * 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10);
const ACTOR = { userId: 'u', role: 'sales', employeeId: 'e-ann' } as never;
const VIEWER = { id: 'u', role: 'sales', employeeId: 'e-ann' } as never;
const agenciesOn = (cols: { cards: { agencyId: string }[] }[]) => cols.flatMap((c) => c.cards.map((x) => x.agencyId)).sort();

describe('GET /agency-onboarding/pipeline?mode=onboarding', () => {
  it('builds the board from the list read with the page\'s own filters', async () => {
    const { svc } = service('all');
    const list = jest.spyOn(svc, 'list');
    await svc.pipeline(ACTOR, { mode: 'onboarding', q: ' sea ', status: 'in_progress', phase: '2', from: '2026-12-01', to: '2026-12-31' }, VIEWER);
    expect(list).toHaveBeenCalledWith(ACTOR, { q: 'sea', sellerId: undefined, status: 'in_progress', phase: '2', from: '2026-12-01', to: '2026-12-31' }, VIEWER);
  });

  it('with no filter: every onboarding (a finished one of an old agency too) and Not started as New Acquisition has it', async () => {
    const { svc } = service('all');
    const r = await svc.pipeline(ACTOR, { mode: 'onboarding' }, VIEWER);
    expect(r.columns.find((c) => c.key === COMPLETED)!.cards.map((c) => c.agencyId)).toEqual(['ANN-OLD']);
    expect(r.columns.find((c) => c.key === NOT_STARTED)!.cards.map((c) => c.agencyId).sort()).toEqual(['ANN-NEW', 'BOB-NEW']);
  });

  it('a Status or a Phase leaves Not started empty (no such agency has either), says so, and reads none of them', async () => {
    for (const filter of [{ status: 'new' }, { phase: '2' }]) {
      const { svc, db } = service('all');
      const r = await svc.pipeline(ACTOR, { mode: 'onboarding', ...filter }, VIEWER);
      expect(r.columns.find((c) => c.key === NOT_STARTED)!.cards).toHaveLength(0);
      expect(r.notStartedHidden).toBe(true);
      // one read: the list's agencies by id; never the window's agencies
      expect(db.agency.findMany.mock.calls.every(([q]) => !q.where?.createdAt)).toBe(true);
    }
  });

  it('Active from/to picks Not started by the day the agency was added (its only date)', async () => {
    const { svc } = service('all');
    const from = bangkokDay(-10), to = bangkokDay(0);
    const r = await svc.pipeline(ACTOR, { mode: 'onboarding', from, to }, VIEWER);
    expect(r.columns.find((c) => c.key === NOT_STARTED)!.cards.map((c) => c.agencyId).sort()).toEqual(['ANN-NEW', 'BOB-NEW']);
    expect(r).toMatchObject({ since: from, until: to, notStartedHidden: false });
    // a range before they were added: none
    const before = await svc.pipeline(ACTOR, { mode: 'onboarding', from: bangkokDay(-30), to: bangkokDay(-20) }, VIEWER);
    expect(before.columns.find((c) => c.key === NOT_STARTED)!.cards).toHaveLength(0);
  });

  it('the To day counts whole, and with no From day the window is two months back from To', async () => {
    const { svc, db } = service('all');
    const to = bangkokDay(-1);
    const r = await svc.pipeline(ACTOR, { mode: 'onboarding', to }, VIEWER);
    expect(r.since).toBe(windowStart(to));
    const read = db.agency.findMany.mock.calls.map(([q]) => q.where?.createdAt).find(Boolean);
    expect(read.lt.getTime() - read.gte.getTime()).toBeGreaterThan(0);
    // the day after To, Bangkok midnight (17:00 UTC of To)
    expect(read.lt.toISOString()).toBe(`${to}T17:00:00.000Z`);
  });

  it('New Acquisition (no mode) is as it was: the page\'s filters are not passed, old finished ones leave', async () => {
    const { svc } = service('all');
    const list = jest.spyOn(svc, 'list');
    const r = await svc.pipeline(ACTOR, { status: 'new', phase: '3', from: '2026-12-01', to: '2026-12-02' } as never, VIEWER);
    expect(list).toHaveBeenCalledWith(ACTOR, { q: undefined, sellerId: undefined }, VIEWER);
    expect(r.columns.find((c) => c.key === COMPLETED)!.cards).toHaveLength(0);
    // its window is its own: two months back to today, Not started as it was
    expect(r).toMatchObject({ since: windowStart(bangkokToday()), until: null, notStartedHidden: false });
    expect(r.columns.find((c) => c.key === NOT_STARTED)!.cards.map((c) => c.agencyId).sort()).toEqual(['ANN-NEW', 'BOB-NEW']);
  });

  it('the route reads the page\'s filters only when it is asked for the Onboarding page\'s board', async () => {
    const pipeline = jest.fn(async () => ({}));
    const ctl = new AgencyOnboardingController({ pipeline, actorOf: async () => ACTOR } as never, {} as never);
    await ctl.pipeline(VIEWER, undefined, 'x', undefined, 'onboarding', 'new', '2', '2026-12-01', '2026-12-31');
    expect(pipeline).toHaveBeenLastCalledWith(ACTOR, { since: undefined, q: 'x', sellerId: undefined, mode: 'onboarding', status: 'new', phase: '2', from: '2026-12-01', to: '2026-12-31' }, VIEWER);
    await ctl.pipeline(VIEWER, undefined, 'x', undefined, undefined, 'new', '2');
    expect(pipeline).toHaveBeenLastCalledWith(ACTOR, { since: undefined, q: 'x', sellerId: undefined }, VIEWER);
  });
});

describe('GET /agency-onboarding/calendar', () => {
  it('is declared before `:agencyId`, which would take "calendar" for an agency id', () => {
    const names = Object.getOwnPropertyNames(AgencyOnboardingController.prototype);
    expect(names.indexOf('calendar')).toBeGreaterThan(-1);
    expect(names.indexOf('calendar')).toBeLessThan(names.indexOf('detail'));
    expect(Reflect.getMetadata('path', AgencyOnboardingController.prototype.calendar)).toBe('calendar');
  });

  it('reads the list with the page\'s filters', async () => {
    const { svc } = service('all');
    const list = jest.spyOn(svc, 'list');
    await svc.calendar(ACTOR, { q: ' sea ', status: 'waiting_agency', phase: '', from: '2026-12-01' }, VIEWER);
    expect(list).toHaveBeenCalledWith(ACTOR, { q: 'sea', sellerId: undefined, status: 'waiting_agency', from: '2026-12-01' }, VIEWER);
  });

  it('puts each onboarding on its start, its completion and its follow-up; a passed follow-up is late', async () => {
    const { svc } = service('all');
    const r = await svc.calendar(ACTOR, {}, VIEWER);
    expect(r.today).toBe(bangkokToday());
    expect(r.onboardings).toBe(3);
    const of = (id: string) => r.entries.filter((e) => e.agencyId === id).map((e) => `${e.kind}@${e.day}${e.late ? '!' : ''}`);
    expect(of('ANN-1')).toEqual(['started@2026-12-02', 'follow_up@2026-12-20!']);
    expect(of('ANN-OLD')).toEqual(['started@2025-11-02', 'completed@2025-12-20']);
    expect(of('BOB-1')).toEqual(['started@2026-12-03', 'follow_up@2099-01-03']);
    expect(r.noFollowUp.map((o) => o.agencyId)).toEqual(['ANN-OLD']);
    // the calendar's names and sellers are the list's
    expect(r.entries.find((e) => e.agencyId === 'BOB-1')).toMatchObject({ agencyName: 'Agency BOB-1', employeeName: 'Bob' });
  });

  it('nothing to read when the filters let nothing through', async () => {
    const { svc, db } = service('all');
    jest.spyOn(svc, 'list').mockResolvedValue({ stats: {}, items: [], can: {} } as never);
    expect(await svc.calendar(ACTOR, { q: 'nobody' }, VIEWER)).toMatchObject({ onboardings: 0, entries: [], noFollowUp: [] });
    expect(db.agencyOnboardingActivity.findMany).not.toHaveBeenCalled();
  });
});

describe('a seller never sees another seller\'s agency in the Pipeline or the Calendar', () => {
  it('Pipeline: Ann sees her onboardings and her new agency, never Bob\'s', async () => {
    const r = await service(['e-ann']).svc.pipeline(ACTOR, { mode: 'onboarding' }, VIEWER);
    expect(agenciesOn(r.columns)).toEqual(['ANN-1', 'ANN-NEW', 'ANN-OLD']);
    expect(agenciesOn(r.columns).some((id) => id.startsWith('BOB'))).toBe(false);
  });

  it('Pipeline with a filter: still none of Bob\'s', async () => {
    const r = await service(['e-ann']).svc.pipeline(ACTOR, { mode: 'onboarding', status: 'new' }, VIEWER);
    expect(agenciesOn(r.columns).some((id) => id.startsWith('BOB'))).toBe(false);
  });

  it('Pipeline with Active from/to: Not started holds Ann\'s new agency, never Bob\'s', async () => {
    const r = await service(['e-ann']).svc.pipeline(ACTOR, { mode: 'onboarding', from: bangkokDay(-10), to: bangkokDay(0) }, VIEWER);
    expect(r.columns.find((c) => c.key === NOT_STARTED)!.cards.map((c) => c.agencyId)).toEqual(['ANN-NEW']);
    expect(agenciesOn(r.columns).some((id) => id.startsWith('BOB'))).toBe(false);
  });

  it('Calendar: no entry and no "no follow-up date" row of Bob\'s', async () => {
    const r = await service(['e-ann']).svc.calendar(ACTOR, {}, VIEWER);
    expect([...new Set(r.entries.map((e) => e.agencyId))].sort()).toEqual(['ANN-1', 'ANN-OLD']);
    expect(r.noFollowUp.some((o) => o.agencyId.startsWith('BOB'))).toBe(false);
    expect(r.onboardings).toBe(2);
  });

  it('a search for Bob\'s agency by name finds nothing for Ann', async () => {
    const svc = service(['e-ann']).svc;
    expect((await svc.calendar(ACTOR, { q: 'BOB-1' }, VIEWER)).entries).toHaveLength(0);
    expect(agenciesOn((await svc.pipeline(ACTOR, { mode: 'onboarding', q: 'BOB' }, VIEWER)).columns)).toEqual([]);
  });

  it('a team leader, whose sight holds the team, sees the team\'s agencies (common/customer-sight.ts)', async () => {
    const r = await service(['e-ann', 'e-bob']).svc.calendar(ACTOR, {}, VIEWER);
    expect([...new Set(r.entries.map((e) => e.agencyId))].sort()).toEqual(['ANN-1', 'ANN-OLD', 'BOB-1']);
  });
});
