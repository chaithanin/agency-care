import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { AgencyService } from '../../src/agency/agency.service';
import { AgencyLocationService } from '../../src/agency-location/agency-location.service';
import { AgencyOnboardingService } from '../../src/agency-onboarding/agency-onboarding.service';
import { AgencyPromotionService } from '../../src/agency-promotion/agency-promotion.service';
import { AcquisitionService, acquisitionSightWhere } from '../../src/acquisition/acquisition.service';
import { AgencyScoresController } from '../../src/agency-scores/agency-scores.controller';
import { ROLES_KEY } from '../../src/auth/guards';
import { NOT_YOUR_AGENCY } from '../../src/common/customer-sight';

/**
 * The agency modules under the owner's rule of 2026-12-10: "every seller can only see this customer
 * and agency list, only if we add him to deals he can see and join activities".
 *
 * A manager sees every agency. Anybody else sees an agency assigned to them, the agency of a deal they
 * are on, and - only for the leader set on a team - that team's. The closer ROLE no longer opens every
 * agency (it did in `assertAgencyAccess`) nor the whole team (it did in `viewerScope`).
 *
 * The services run for real against a small in-memory database that APPLIES each query's `where`, so
 * what is asserted is what the code's own filters let through.
 */

type Row = Record<string, any>;
const OPS = ['in', 'notIn', 'not', 'equals', 'contains', 'mode', 'hasSome'];

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (cond === undefined) return true;
    if (k === 'AND') return (Array.isArray(cond) ? cond : [cond]).every((w: Row) => matches(row, w));
    if (k === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    if (k === 'NOT') return !(Array.isArray(cond) ? cond : [cond]).some((w: Row) => matches(row, w));
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (typeof cond === 'object' && !(cond instanceof Date)) {
      if ('some' in cond) return ((v ?? []) as Row[]).some((x) => matches(x, cond.some));
      if (Object.keys(cond).some((op) => !OPS.includes(op))) return matches(v ?? {}, cond);
      const ci = cond.mode === 'insensitive';
      const norm = (x: unknown) => (ci ? String(x ?? '').toLowerCase() : String(x ?? ''));
      if ('in' in cond && !(cond.in as unknown[]).includes(v)) return false;
      if ('notIn' in cond && (cond.notIn as unknown[]).includes(v)) return false;
      if ('not' in cond && v === cond.not) return false;
      if ('equals' in cond && norm(v) !== norm(cond.equals)) return false;
      if ('contains' in cond && !norm(v).includes(norm(cond.contains))) return false;
      if ('hasSome' in cond && !((v ?? []) as unknown[]).some((x) => (cond.hasSome as unknown[]).includes(x))) return false;
      return true;
    }
    return v === cond;
  });
}

function fakeDb(tables: Record<string, Row[]>) {
  const project = (r: Row, select?: Row) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k]])) : r);
  const model = (name: string) => {
    const rows = () => tables[name] ?? [];
    return {
      findMany: jest.fn(async (q: Row = {}) => {
        const out = rows().filter((r) => matches(r, q.where));
        return (typeof q.take === 'number' ? out.slice(0, q.take) : out).map((r) => project(r, q.select));
      }),
      findFirst: jest.fn(async (q: Row = {}) => {
        const r = rows().find((x) => matches(x, q.where));
        return r ? project(r, q.select) : null;
      }),
      findUnique: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      count: jest.fn(async (q: Row = {}) => rows().filter((r) => matches(r, q.where)).length),
      update: jest.fn(async () => ({})),
    };
  };
  const cache = new Map<string, ReturnType<typeof model>>();
  return new Proxy({} as Row, {
    get: (_t, name: string) => {
      if (name === '$queryRawUnsafe') return async () => [];
      if (name === 'then') return undefined;
      if (!cache.has(name)) cache.set(name, model(name));
      return cache.get(name);
    },
  }) as any;
}

// ── the world ───────────────────────────────────────────────────────────────
// Ann sells (team t1). Bob is a CLOSER on t1 but leads no team. Lea leads t2, where Kim sells.
const ANN = { id: 'u-ann', role: 'sales', activeRole: 'sales', employeeId: 'e-ann', name: 'Ann' } as any;
const BOB = { id: 'u-bob', role: 'closer', activeRole: 'closer', employeeId: 'e-bob', name: 'Bob' } as any;
const LEA = { id: 'u-lea', role: 'sales', activeRole: 'sales', employeeId: 'e-lea', name: 'Lea' } as any;
const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager', name: 'Max' } as any;

const assign = (employeeId: string, name: string) => ({ isActive: true, employeeId, employee: { id: employeeId, name } });
const agency = (id: string, name: string, extra: Row = {}) => ({
  id, code: `AG-${id}`, name, customerAlias: null, phone: `08123450${id.slice(1)}`, email: `${id}@x.th`, status: 'active',
  assignments: [], visitPlans: [], isFocus: false, gradeRelationship: null, latitude: 13, longitude: 100,
  ...extra,
});

function world(extra: Record<string, Row[]> = {}) {
  return fakeDb({
    employee: [
      { id: 'e-ann', userId: 'u-ann', teamId: 't1', position: 'sales', isActive: true },
      { id: 'e-bob', userId: 'u-bob', teamId: 't1', position: 'closer', isActive: true },
      { id: 'e-lea', userId: 'u-lea', teamId: 't2', position: 'sales', isActive: true },
      { id: 'e-kim', userId: 'u-kim', teamId: 't2', position: 'sales', isActive: true },
    ],
    team: [{ id: 't2', leaderId: 'e-lea', isActive: true }, { id: 't1', leaderId: null, isActive: true }],
    agency: [
      agency('A1', 'Agency Ann', { assignments: [assign('e-ann', 'Ann')], isFocus: true }),
      agency('A2', 'Agency Bob', { assignments: [assign('e-bob', 'Bob')], isFocus: true }),
      agency('A3', 'Agency Kim', { assignments: [assign('e-kim', 'Kim')] }),
      agency('A4', 'Agency Deal', {}),
      agency('A5', 'Agency Nobody', {}),
    ],
    // Ann is the sale on a deal of A4, which nobody has been assigned
    booking: [{ id: 'b1', saleId: 'u-ann', closerId: null, createdById: 'u-mgr', leadId: 'L1', agencyId: 'A4', deletedAt: null }],
    visitPlan: [],
    ...extra,
  });
}

const agencies = (db: any) => new AgencyService(db, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);

describe('GET /agencies/:id and every :id route - one question, the shared sight', () => {
  it('a seller opens her own agency and the agency of her deal', async () => {
    const svc = agencies(world());
    await expect(svc.assertCanOpen('A1', ANN)).resolves.toBeUndefined();
    await expect(svc.assertCanOpen('A4', ANN)).resolves.toBeUndefined();
  });

  // The deal opens the agency, as it opens the customer; changing it takes being its seller (or team leader).
  it('the agency of her deal is opened, not edited', async () => {
    const svc = agencies(world()) as unknown as { assertCanEditAgency(id: string, u: unknown): Promise<void> };
    await expect(svc.assertCanEditAgency('A1', ANN)).resolves.toBeUndefined();
    await expect(svc.assertCanEditAgency('A4', ANN)).rejects.toThrow(/not yours/);
  });

  it('a seller is refused a teammate\'s agency, with the shared sentence', async () => {
    const svc = agencies(world());
    await expect(svc.assertCanOpen('A2', ANN)).rejects.toThrow(ForbiddenException);
    await expect(svc.assertCanOpen('A2', ANN)).rejects.toThrow(NOT_YOUR_AGENCY);
  });

  it('the closer ROLE no longer opens every agency - a closer who leads no team sees their own', async () => {
    const svc = agencies(world());
    await expect(svc.assertCanOpen('A2', BOB)).resolves.toBeUndefined();
    await expect(svc.assertCanOpen('A1', BOB)).rejects.toThrow(NOT_YOUR_AGENCY);
    await expect(svc.assertCanOpen('A5', BOB)).rejects.toThrow(NOT_YOUR_AGENCY);
  });

  it('the leader set on a team sees the team\'s agencies, and no other team\'s', async () => {
    const svc = agencies(world());
    await expect(svc.assertCanOpen('A3', LEA)).resolves.toBeUndefined();
    await expect(svc.assertCanOpen('A1', LEA)).rejects.toThrow(NOT_YOUR_AGENCY);
  });

  it('a manager opens every agency, without reading anybody\'s employee record', async () => {
    const db = world();
    await expect(agencies(db).assertCanOpen('A5', MGR)).resolves.toBeUndefined();
    expect(db.employee.findUnique).not.toHaveBeenCalled();
  });

  it('the profile itself is refused the same way', async () => {
    await expect(agencies(world()).get('A3', ANN)).rejects.toThrow(NOT_YOUR_AGENCY);
  });
});

describe('the agency lists are the sight', () => {
  it('picker: a seller gets her own and her deal\'s agency', async () => {
    const r = await agencies(world()).picker(ANN);
    expect(r.items.map((a: Row) => a.id).sort()).toEqual(['A1', 'A4']);
    expect(r.total).toBe(2);
  });

  it('picker: a search cannot widen it', async () => {
    const r = await agencies(world()).picker(ANN, 'Agency');
    expect(r.items.map((a: Row) => a.id).sort()).toEqual(['A1', 'A4']);
  });

  it('picker: a manager gets every agency', async () => {
    expect((await agencies(world()).picker(MGR)).total).toBe(5);
  });

  it('focus list: only the focus agencies in sight', async () => {
    const rows = await agencies(world()).focusList(ANN);
    expect(rows.map((a: Row) => a.id)).toEqual(['A1']);
    expect((await agencies(world()).focusList(MGR)).map((a: Row) => a.id).sort()).toEqual(['A1', 'A2']);
  });
});

describe('GET /agencies/options - your agencies in full, anybody else\'s by name only', () => {
  it('a blank query lists only your own', async () => {
    const rows = await agencies(world()).options(ANN);
    expect(rows.map((a) => a.id).sort()).toEqual(['A1', 'A4']);
    expect(rows.every((a) => a.inSight)).toBe(true);
  });

  it('a search also finds other agencies - id and name, no code, no holder', async () => {
    const rows = await agencies(world()).options(ANN, 'Agency');
    const other = rows.find((a) => a.id === 'A2')!;
    expect(other).toEqual({ id: 'A2', code: null, name: 'Agency Bob', alias: null, ownerId: null, ownerName: null, inSight: false });
    const own = rows.find((a) => a.id === 'A1')!;
    expect(own).toMatchObject({ code: 'AG-A1', ownerName: 'Ann', inSight: true });
  });

  it('another agency is never found by its phone number', async () => {
    expect(await agencies(world()).options(ANN, '081234502')).toEqual([]);
    // ... while your own is
    expect((await agencies(world()).options(ANN, '081234501')).map((a) => a.id)).toEqual(['A1']);
  });

  it('a manager gets every match in full', async () => {
    const rows = await agencies(world()).options(MGR, 'Agency');
    expect(rows).toHaveLength(5);
    expect(rows.every((a) => a.inSight && a.code)).toBe(true);
  });
});

describe('GET /agencies/check-duplicate - a duplicate is reported, its details only if it is yours', () => {
  it('a closer is told another seller\'s agency exists, by name only', async () => {
    const r: any = await agencies(world()).checkDuplicate('Agency Ann', undefined, undefined, undefined, undefined, BOB);
    expect(r.duplicates).toEqual([{ id: 'A1', name: 'Agency Ann', code: null, inSight: false }]);
  });

  it('their own agency comes back in full', async () => {
    const r: any = await agencies(world()).checkDuplicate('Agency Bob', '081234502', undefined, undefined, undefined, BOB);
    expect(r.duplicates[0]).toMatchObject({ id: 'A2', code: 'AG-A2', phone: '081234502', inSight: true });
    expect(r.phoneDuplicates[0]).toMatchObject({ id: 'A2', phone: '081234502', inSight: true });
  });
});

describe('agency locations', () => {
  const svc = (db: any) => new AgencyLocationService(db, {} as never, {} as never, {} as never);

  it('the list is the caller\'s own agencies\' pins', async () => {
    const r = await svc(world({ user: [] })).list({}, ANN);
    expect(r.items.map((a: Row) => a.id).sort()).toEqual(['A1', 'A4']);
    expect(r.total).toBe(2);
  });

  it('the history of another agency\'s pin is refused', async () => {
    await expect(svc(world({ agencyLocationHistory: [] })).history('A2', ANN)).rejects.toThrow(NOT_YOUR_AGENCY);
  });
});

describe('agency onboarding - your agencies\' onboardings and the ones you run', () => {
  const svc = (db: any) => new AgencyOnboardingService(db, {} as never);
  const phases = [
    { id: 'p2', agencyId: 'A2', employeeId: 'e-ann', participants: [] }, // Ann runs Bob's agency's onboarding
    { id: 'p3', agencyId: 'A3', employeeId: 'e-kim', participants: [] },
  ];

  it('opens an agency in sight, and an onboarding they run even when the agency is not theirs', async () => {
    const s = svc(world({ agencyOnboardingPhase: phases }));
    await expect(s.assertSees(ANN, 'A1')).resolves.toBeUndefined();
    await expect(s.assertSees(ANN, 'A2')).resolves.toBeUndefined();
  });

  it('refuses anybody else\'s', async () => {
    await expect(svc(world({ agencyOnboardingPhase: phases })).assertSees(ANN, 'A3')).rejects.toThrow(NOT_YOUR_AGENCY);
  });

  it('startable lists only agencies in sight', async () => {
    const rows = await svc(world({ agencyOnboardingPhase: phases })).startable(undefined, ANN);
    expect(rows.map((a: Row) => a.id).sort()).toEqual(['A1', 'A4']);
  });
});

describe('agency promotions', () => {
  const promo = { id: 'p1', agencyId: 'A2', createdById: 'u-bob', status: 'draft', startDate: new Date(), endDate: new Date(), offers: [], projects: [], auditLogs: [], agency: {} };
  const svc = () => new AgencyPromotionService(world({ agencyPromotion: [promo] }));

  it('one promotion: its agency\'s seller and its creator may open it, nobody else', async () => {
    await expect(svc().findOne('p1', BOB)).resolves.toMatchObject({ id: 'p1' });
    await expect(svc().findOne('p1', MGR)).resolves.toMatchObject({ id: 'p1' });
    await expect(svc().findOne('p1', ANN)).rejects.toThrow(NOT_YOUR_AGENCY);
  });

  it('the agency picker on the form is the caller\'s own agencies', async () => {
    const rows = await svc().agencies(undefined, ANN);
    expect(rows.map((a: Row) => a.id).sort()).toEqual(['A1', 'A4']);
  });
});

describe('acquisition leads - managers all, others theirs', () => {
  it('the rule: recorded by them or assigned to them; a manager has no limit', () => {
    expect(acquisitionSightWhere({ all: true })).toBeNull();
    expect(acquisitionSightWhere({ all: false, employeeIds: ['e-ann'], userIds: ['u-ann'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] }))
      .toEqual({ OR: [{ recordedById: { in: ['u-ann'] } }, { assignedToId: { in: ['e-ann'] } }] });
  });

  it('a lead is opened by whoever it is assigned to, and refused to anybody else', async () => {
    const db = world({
      agencyLead: [
        { id: 'L-ann', assignedToId: 'e-ann', recordedById: 'u-mgr' },
        { id: 'L-bob', assignedToId: 'e-bob', recordedById: 'u-bob' },
      ],
    });
    const svc = new AcquisitionService(db);
    await expect(svc.open('L-ann', ANN)).resolves.toMatchObject({ id: 'L-ann' });
    await expect(svc.open('L-bob', ANN)).rejects.toThrow(ForbiddenException);
    await expect(svc.open('L-bob', MGR)).resolves.toMatchObject({ id: 'L-bob' });
  });
});

describe('agency scores - management only, and every read is still the sight', () => {
  const roles = (m: keyof AgencyScoresController) => Reflect.getMetadata(ROLES_KEY, AgencyScoresController.prototype[m]);

  it.each(['create', 'bulkCalculate', 'update', 'remove'] as const)('%s needs a manager', (m) => {
    expect(roles(m)).toEqual(['manager', 'super_admin', 'admin']);
  });

  // Changed 2026-12-11: the reads were open to everybody and narrowed by the sight; the owner then made
  // the Scores page management's ("its confidential"), so the whole controller carries the gate. The
  // old /report and /leaderboard went with the old page; /overview and /records replace them.
  it('the reads are management only too: the gate is on the whole controller', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AgencyScoresController)).toEqual(['manager', 'super_admin', 'admin']);
    for (const m of ['findAll', 'overview', 'records'] as const) expect(roles(m)).toBeUndefined();
  });

  const ctl = (db: any, scores: any = {}) => new AgencyScoresController(db, scores);

  it('the saved scores are narrowed by the sight', async () => {
    const db = world({
      agencyScore: [
        { id: 's1', agencyId: 'A1', agency: { id: 'A1', assignments: [assign('e-ann', 'Ann')] } },
        { id: 's2', agencyId: 'A2', agency: { id: 'A2', assignments: [assign('e-bob', 'Bob')] } },
      ],
    });
    expect((await ctl(db).findAll(ANN)).map((r: Row) => r.id)).toEqual(['s1']);
    expect((await ctl(db).findAll(MGR)).map((r: Row) => r.id)).toEqual(['s1', 's2']);
  });

  it('the records behind a number are refused for an agency outside the sight', async () => {
    const records = jest.fn(async () => ({ rows: [] }));
    const db = world();
    await expect(ctl(db, { records }).records(ANN, 'A2', 'visits')).rejects.toThrow(NOT_YOUR_AGENCY);
    await expect(ctl(db, { records }).records(ANN, 'A1', 'visits')).resolves.toEqual({ rows: [] });
    await expect(ctl(db, { records }).records(MGR, 'A2', 'visits')).resolves.toEqual({ rows: [] });
    expect(records).toHaveBeenCalledTimes(2);
  });

  it('the overview lists only the agencies in the sight', async () => {
    const overview = jest.fn(async () => ({}));
    const db = world();
    await ctl(db, { overview }).overview(ANN);
    await ctl(db, { overview }).overview(MGR, undefined, undefined, '2026');
    const calls = overview.mock.calls as unknown as [unknown, Date, Row | null][];
    expect(calls[0][0]).toBeNull();
    expect(calls[0][2]).toEqual({ OR: [{ assignments: { some: { isActive: true, employeeId: { in: ['e-ann'] } } } }, { id: { in: ['A4'] } }] });
    expect(calls[1][0]).toMatchObject({ kind: 'years', label: '2026' });
    expect(calls[1][2]).toBeNull();
  });
});
