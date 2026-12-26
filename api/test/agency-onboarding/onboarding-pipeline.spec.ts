import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { AgencyOnboardingService } from '../../src/agency-onboarding/agency-onboarding.service';
import { AgencyOnboardingController } from '../../src/agency-onboarding/agency-onboarding.controller';
import { ONBOARDING_PHASES } from '../../src/agency-onboarding/onboarding-catalogue';
import {
  COMPLETED, NOT_STARTED, NOT_STARTED_CAP, bangkokDayOf, buildPipeline, columnOf, onBoard,
  pipelineColumns, validDay, windowStart,
} from '../../src/agency-onboarding/onboarding-pipeline.rules';
import { bangkokToday } from '../../src/common/day-range';

/**
 * Agencies → New Acquisition: the new-agency pipeline (owner, 2026-12-26). The board is the
 * onboarding list laid out by phase, with the agencies added in the last two months that have no
 * onboarding yet in front.
 */

describe('the window: agencies added in the last two months', () => {
  it('starts on the same day two months back', () => {
    expect(windowStart('2026-12-26')).toBe('2026-10-26');
    expect(windowStart('2026-01-15')).toBe('2025-11-15');
  });

  it('or on that month\'s last day when it has no such day', () => {
    expect(windowStart('2026-12-31')).toBe('2026-10-31');
    expect(windowStart('2026-04-30')).toBe('2026-02-28');
    expect(windowStart('2028-04-30')).toBe('2028-02-29');
  });

  it('a day is read only when it is a real one', () => {
    expect(validDay(' 2026-02-28 ')).toBe('2026-02-28');
    expect(validDay('2026-02-30')).toBeNull();
    expect(validDay('26/12/2026')).toBeNull();
    expect(validDay(undefined)).toBeNull();
  });

  it('an agency added at 00:30 in Bangkok is added that day, not the day before (UTC)', () => {
    expect(bangkokDayOf('2026-10-25T17:30:00Z')).toBe('2026-10-26');
    expect(bangkokDayOf(null)).toBeNull();
  });
});

describe('the columns', () => {
  it('Not started, the seven onboarding phases, then Completed', () => {
    const cols = pipelineColumns(ONBOARDING_PHASES);
    expect(cols.map((c) => c.key)).toEqual([
      NOT_STARTED, 'phase_1', 'phase_2', 'phase_3', 'phase_4', 'phase_5', 'phase_6', 'phase_7', COMPLETED,
    ]);
    expect(cols[1].label).toBe('1. Pre-Onboarding');
    expect(cols[7].label).toBe('7. Relationship Maintenance');
  });

  it('every header is dark enough for its white text', () => {
    const lum = (hex: string) => {
      const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    for (const c of pipelineColumns(ONBOARDING_PHASES)) expect(1.05 / (lum(c.color) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it('an onboarding goes in the phase its checklist is at; a finished one in Completed', () => {
    expect(columnOf({ status: 'in_progress', phase: 3 })).toBe('phase_3');
    expect(columnOf({ status: 'need_attention', phase: 7 })).toBe('phase_7');
    expect(columnOf({ status: 'completed', phase: 7 })).toBe(COMPLETED);
    expect(columnOf({ status: 'new', phase: 0 })).toBe('phase_1');
    expect(columnOf({ status: 'new', phase: 9 })).toBe('phase_7');
  });
});

describe('who is on the board', () => {
  const since = '2026-10-26';

  it('every onboarding still open, however long ago its agency was added', () => {
    expect(onBoard({ status: 'in_progress', addedAt: '2025-01-01T00:00:00Z' }, since)).toBe(true);
    expect(onBoard({ status: 'new', addedAt: null }, since)).toBe(true);
  });

  it('a finished one only when its agency was added in the window', () => {
    expect(onBoard({ status: 'completed', addedAt: '2026-11-02T03:00:00Z' }, since)).toBe(true);
    expect(onBoard({ status: 'completed', addedAt: '2026-10-25T03:00:00Z' }, since)).toBe(false);
    expect(onBoard({ status: 'completed', addedAt: null }, since)).toBe(false);
  });
});

describe('the board', () => {
  const since = '2026-10-26';
  const ob = (agencyId: string, status: string, phase: number, addedAt: string | null) =>
    ({ agencyId, agencyName: `Agency ${agencyId}`, status, phase, addedAt });

  const cols = buildPipeline(ONBOARDING_PHASES, [
    ob('A1', 'in_progress', 2, '2026-12-01T03:00:00Z'),
    ob('A2', 'need_attention', 2, '2026-11-01T03:00:00Z'),
    ob('A3', 'in_progress', 2, '2026-12-20T03:00:00Z'),
    ob('OLD', 'waiting_agency', 5, '2025-06-01T03:00:00Z'),
    ob('DONE', 'completed', 7, '2026-11-10T03:00:00Z'),
    ob('GONE', 'completed', 7, '2026-01-10T03:00:00Z'),
  ], [
    { agencyId: 'N1', agencyName: 'New One', addedAt: '2026-12-25T03:00:00Z' },
    { agencyId: 'N0', agencyName: 'Too Old', addedAt: '2026-09-01T03:00:00Z' },
  ], since);
  const col = (key: string) => cols.find((c) => c.key === key)!;

  it('puts each card in its column', () => {
    expect(col(NOT_STARTED).cards.map((c) => c.agencyId)).toEqual(['N1']);
    expect(col('phase_2').cards.map((c) => c.agencyId)).toEqual(['A2', 'A3', 'A1']);
    expect(col('phase_5').cards.map((c) => c.agencyId)).toEqual(['OLD']);
    expect(col(COMPLETED).cards.map((c) => c.agencyId)).toEqual(['DONE']);
  });

  it('a finished onboarding of an agency added before the window has left the board', () => {
    expect(cols.flatMap((c) => c.cards).some((c) => c.agencyId === 'GONE')).toBe(false);
  });

  it('within a column: waiting on somebody first, then the newest agency', () => {
    // A2 needs attention, so it leads although A3 and A1 were added after it
    expect(col('phase_2').cards[0]).toMatchObject({ agencyId: 'A2', kind: 'onboarding' });
  });

  it('counts the cards, the ones waiting on somebody and the ones added in the window', () => {
    expect(col('phase_2')).toMatchObject({ count: 3, attention: 1, added: 3 });
    expect(col('phase_5')).toMatchObject({ count: 1, attention: 1, added: 0 });
    expect(col(NOT_STARTED)).toMatchObject({ count: 1, added: 1 });
    expect(col(NOT_STARTED).cards[0].kind).toBe('not_started');
  });
});

// ── the service ──────────────────────────────────────────────────────────────

type Row = Record<string, any>;
const day = (d: string) => new Date(`${d}T05:00:00Z`);

function fakeDb(agencies: Row[], phases: Row[]) {
  return {
    agency: {
      findMany: jest.fn(async (q: Row) => {
        const gte: Date = q.where.createdAt.gte;
        const words: string | undefined = q.where.OR?.[0]?.name?.contains;
        return agencies
          .filter((a) => a.createdAt >= gte)
          .filter((a) => !words || a.name.toLowerCase().includes(words.toLowerCase()) || a.code.toLowerCase().includes(words.toLowerCase()))
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, q.take);
      }),
    },
    agencyOnboardingPhase: {
      findMany: jest.fn(async (q: Row) => phases.filter((p) => q.where.agencyId.in.includes(p.agencyId)).map((p) => ({ agencyId: p.agencyId }))),
    },
  };
}

const seller = (employeeId: string, name: string, role = 'main') =>
  ({ employeeId, role, isActive: true, assignedAt: day('2026-11-01'), employee: { name, position: 'Sales' } });

function service(agencies: Row[], phases: Row[], listed: Row[] = [], reassign = true) {
  const db = fakeDb(agencies, phases);
  const svc = new AgencyOnboardingService(db as never, {} as never);
  const list = jest.spyOn(svc, 'list').mockResolvedValue({ stats: {}, items: listed, can: { reassign } } as never);
  return { svc, db, list };
}

const ACTOR = { userId: 'u-mgr', role: 'manager', employeeId: 'e-mgr' } as never;

describe('GET /agency-onboarding/pipeline', () => {
  const today = bangkokToday();
  const recent = new Date(Date.now() - 5 * 86400000);
  const old = new Date(Date.now() - 200 * 86400000);

  const agencies = [
    { id: 'N1', code: 'AG-N1', name: 'Fresh Homes', province: 'Bangkok', createdAt: recent, approvalStatus: 'pending_approval', status: 'active', assignments: [seller('e-co', 'Co Seller', 'co'), seller('e-ann', 'Ann')] },
    { id: 'N2', code: 'AG-N2', name: 'Started Realty', province: null, createdAt: recent, approvalStatus: 'active', status: 'active', assignments: [] },
    { id: 'OLD', code: 'AG-OLD', name: 'Old Agency', province: null, createdAt: old, approvalStatus: 'active', status: 'active', assignments: [] },
  ];
  const phases = [{ agencyId: 'N2' }, { agencyId: 'OLD' }];
  const listed = [
    { agencyId: 'N2', agencyName: 'Started Realty', status: 'in_progress', phase: 3, addedAt: recent },
    { agencyId: 'OLD', agencyName: 'Old Agency', status: 'in_progress', phase: 6, addedAt: old },
  ];

  it('opens two months back by default, and builds the onboardings from the Onboarding list', async () => {
    const { svc, list } = service(agencies, phases, listed);
    const r = await svc.pipeline(ACTOR, {});
    expect(r.since).toBe(windowStart(today));
    expect(r.today).toBe(today);
    expect(list).toHaveBeenCalledWith(ACTOR, { q: undefined, sellerId: undefined }, undefined);
    const where = (key: string) => r.columns.find((c) => c.key === key)!.cards.map((c) => c.agencyId);
    expect(where('phase_3')).toEqual(['N2']);
    expect(where('phase_6')).toEqual(['OLD']);
    expect(r.total).toBe(3);
  });

  it('a new agency with no onboarding is in Not started, with its main seller (not its co-seller)', async () => {
    const r = await service(agencies, phases, listed).svc.pipeline(ACTOR, {});
    const first = r.columns[0];
    expect(first.key).toBe(NOT_STARTED);
    expect(first.cards).toHaveLength(1);
    expect(first.cards[0]).toMatchObject({
      kind: 'not_started', agencyId: 'N1', agencyCode: 'AG-N1', province: 'Bangkok',
      approvalStatus: 'pending_approval', employeeId: 'e-ann', employeeName: 'Ann',
    });
  });

  it('an agency added before the window is not read for Not started', async () => {
    const { svc, db } = service(agencies, [], []);
    const r = await svc.pipeline(ACTOR, {});
    expect(r.columns[0].cards.map((c) => c.agencyId).sort()).toEqual(['N1', 'N2']);
    // only the window's agencies are asked about, never the whole onboarding table
    expect(db.agencyOnboardingPhase.findMany.mock.calls[0][0].where.agencyId.in.sort()).toEqual(['N1', 'N2']);
  });

  it('honours a date picked by hand, and ignores one that is not a day', async () => {
    const picked = await service(agencies, phases, listed).svc.pipeline(ACTOR, { since: '2020-01-01' });
    expect(picked.since).toBe('2020-01-01');
    expect(picked.columns[0].cards.map((c) => c.agencyId)).toEqual(['N1']);
    // the wider window reached back to the old agency: it was read, and it has an onboarding
    expect(picked.columns.find((c) => c.key === 'phase_6')!.cards.map((c) => c.agencyId)).toEqual(['OLD']);
    const bad = await service(agencies, phases, listed).svc.pipeline(ACTOR, { since: '2026-13-01' });
    expect(bad.since).toBe(windowStart(today));
  });

  it('the search and the seller go to the Onboarding list and narrow Not started the same way', async () => {
    const { svc, list } = service(agencies, phases, []);
    const r = await svc.pipeline(ACTOR, { q: ' fresh ', sellerId: 'e-ann' });
    expect(list).toHaveBeenCalledWith(ACTOR, { q: 'fresh', sellerId: 'e-ann' }, undefined);
    expect(r.columns[0].cards.map((c) => c.agencyId)).toEqual(['N1']);
    const other = await service(agencies, phases, []).svc.pipeline(ACTOR, { sellerId: 'e-bob' });
    expect(other.columns[0].cards).toHaveLength(0);
  });

  it('reads the caller\'s own agencies only: their sight goes into the query', async () => {
    const { svc, db } = service(agencies, phases, []);
    (svc as any).sightSvc = { sightFor: jest.fn(async () => ({ all: false, employeeIds: ['e-ann'], userIds: [], teamIds: [], dealLeadIds: [], dealAgencyIds: [] })) };
    const viewer = { id: 'u-ann', role: 'sales' } as never;
    await svc.pipeline(ACTOR, {}, viewer);
    expect(db.agency.findMany.mock.calls[0][0].where.AND).toEqual([
      { OR: [{ assignments: { some: { isActive: true, employeeId: { in: ['e-ann'] } } } }] },
    ]);
  });

  it(`stops at ${NOT_STARTED_CAP} new agencies and says so`, async () => {
    const many = Array.from({ length: NOT_STARTED_CAP + 3 }, (_, i) => ({
      id: `M${i}`, code: `M${i}`, name: `Many ${i}`, province: null, createdAt: new Date(recent.getTime() - i * 1000),
      approvalStatus: 'active', status: 'active', assignments: [],
    }));
    const r = await service(many, [], []).svc.pipeline(ACTOR, {});
    expect(r.truncated).toBe(true);
    expect(r.columns[0].count).toBe(NOT_STARTED_CAP);
    expect((await service(agencies, [], []).svc.pipeline(ACTOR, {})).truncated).toBe(false);
  });

  it('may start an onboarding exactly when the Onboarding page lets them', async () => {
    expect((await service(agencies, phases, [], true).svc.pipeline(ACTOR, {})).can.start).toBe(true);
    expect((await service(agencies, phases, [], false).svc.pipeline(ACTOR, {})).can.start).toBe(false);
  });
});

describe('the route and the rows behind it', () => {
  it('is declared before `:agencyId`, which would take "pipeline" for an agency id', () => {
    const names = Object.getOwnPropertyNames(AgencyOnboardingController.prototype);
    expect(names.indexOf('pipeline')).toBeGreaterThan(-1);
    expect(names.indexOf('pipeline')).toBeLessThan(names.indexOf('detail'));
    expect(Reflect.getMetadata('path', AgencyOnboardingController.prototype.pipeline)).toBe('pipeline');
  });

  it('the onboarding list rows say when their agency was added and where it is', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../src/agency-onboarding/agency-onboarding.service.ts'), 'utf8');
    expect(src).toMatch(/const SUMMARY_AGENCY = \{[\s\S]*?createdAt: true,[\s\S]*?\} as const;/);
    expect(src).toContain('addedAt: agency.createdAt ?? null,');
    expect(src).toContain('province: agency.province ?? null,');
  });
});
