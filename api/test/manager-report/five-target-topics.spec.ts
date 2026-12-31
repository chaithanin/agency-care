import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ManagerReportService } from '../../src/manager-report/manager-report.service';
import { KpiService } from '../../src/kpi/kpi.service';
import {
  TARGET_KEYS, TARGET_TOPICS, TOPIC_FIELDS, cleanTarget, topicFigures,
} from '../../src/manager-report/manager-report.rules';
import {
  TARGET_TOPICS_MIGRATION_STATEMENTS, applyTargetTopicsMigrations,
} from '../../src/manager-report/target-topics.migrations';
import { RoomSalesService } from '../../src/work-ledger/room-sales.service';
import { WorkLedgerService } from '../../src/work-ledger/work-ledger.service';
import { buildCandidateIndex, resolveSeller } from '../../src/deals/seller-link.rules';

/**
 * The five target topics (owner, 2026-12-27): "Please fix target topics and update across program -
 * Agency visits office - Agency visit us - Bring customer - Sale - Call. Add option to remove sellers from
 * target dashboard now we dont have option to remove sellers from dashboard report please fix it".
 *
 * The owner's answers: add the four columns ("agency visits us" and "bring customer", for a seller and for
 * a team); bring customer = the customers an agency brought, as the sellers' Have customer column counts;
 * Remove both in the report's sellers' table and beside the name in Set targets, by the target-list rule.
 */

const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const SCHEMA = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
type Row = Record<string, any>;

describe('the five topics, in the owner\'s order and words', () => {
  it('agency visits office, agency visits us, bring customer, sale, call - each against its own ledger kind', () => {
    expect(TARGET_TOPICS.map((t) => [t.label, t.field, t.kind])).toEqual([
      ['Agency visits office', 'visitTarget', 'visit_agency'],
      ['Agency visits us', 'visitedUsTarget', 'agency_visits_us'],
      ['Bring customer', 'customerTarget', 'have_customer'],
      ['Sale', 'salesTarget', 'sold'],
      ['Call', 'callTarget', 'call_agency'],
    ]);
    expect([...TOPIC_FIELDS]).toEqual(TARGET_TOPICS.map((t) => t.field));
  });

  it('the screens use the same five, in the same order, with the same keys and kinds', () => {
    const web = WEB('components', 'manager', 'SellerTargets.tsx');
    const list = web.slice(web.indexOf('export const TARGETS = ['), web.indexOf('] as const;', web.indexOf('export const TARGETS = [')));
    const rows = [...list.matchAll(/\{ key: '(\w+)', field: '(\w+)', label: '([^']+)', kind: '(\w+)'/g)].map((m) => [m[1], m[2], m[3], m[4]]);
    expect(rows).toEqual(TARGET_TOPICS.map((t) => [t.key, t.field, t.label, t.kind]));
  });

  it('bring customer is the Have customer kind: the same number as the sellers\' column of that name', () => {
    const web = WEB('components', 'manager', 'SellerTargets.tsx');
    expect(web).toContain("{ kind: 'have_customer', label: 'Have customer' }");
    expect(TARGET_TOPICS.find((t) => t.key === 'customers')?.kind).toBe('have_customer');
    expect(TARGET_TOPICS.find((t) => t.key === 'visitedUs')?.kind).toBe('agency_visits_us');
  });
});

describe('a month\'s five figures', () => {
  const counts = { visit_agency: 6, agency_visits_us: 2, have_customer: 3, sold: 1, call_agency: 9 };

  it('each topic counts its own kind against its own target; the sale is the value sold, with its units', () => {
    const t: Row = { visitTarget: 6, visitedUsTarget: 4, customerTarget: null, salesTarget: 1_000_000, callTarget: 10 };
    const f = topicFigures(counts, 1_500_000, '2026-12-31', (field) => ({ target: t[field] }));
    expect(f.visits).toMatchObject({ actual: 6, target: 6, pace: 'met' });
    expect(f.visitedUs).toMatchObject({ actual: 2, target: 4, pct: 50 });
    expect(f.customers).toMatchObject({ actual: 3, target: null, pace: 'no_target' });
    expect(f.sales).toMatchObject({ actual: 1_500_000, target: 1_000_000, pace: 'met', units: 1 });
    expect(f.calls).toMatchObject({ actual: 9, target: 10, pct: 90 });
    // a seller's figure does not say whose target it is; a team's does
    expect(f.visits).not.toHaveProperty('targetFrom');
    expect(topicFigures(counts, 0, '2026-12-31', () => ({ target: 5, from: 'team' })).customers).toMatchObject({ target: 5, targetFrom: 'team' });
  });

  it('NEGATIVE - a kind with no work counts 0, not NaN', () => {
    const f = topicFigures({}, 0, '2026-12-15', () => ({ target: 3 }));
    expect(f.visitedUs).toMatchObject({ actual: 0, target: 3 });
    expect(f.customers.actual).toBe(0);
    expect(f.sales.units).toBe(0);
  });
});

describe('a target typed for the new topics', () => {
  it('is saved by the KPI route and Set targets, as a whole number; empty clears it; nonsense is ignored', () => {
    expect(TARGET_KEYS).toEqual(expect.arrayContaining(['visitedUsTarget', 'customerTarget']));
    expect(cleanTarget('visitedUsTarget', '4.4')).toBe(4);
    expect(cleanTarget('customerTarget', '')).toBeNull();
    expect(cleanTarget('customerTarget', -2)).toBeUndefined();
    expect(cleanTarget('customerTarget', undefined)).toBeUndefined();
  });

  it('a seller\'s: POST /kpi/target saves them beside the others, and a field left out keeps its value', async () => {
    const upsert = jest.fn(async (q: Row) => q);
    const prisma = {
      employee: { findUnique: async () => ({ id: 'anna' }) },
      monthlyPlan: { findUnique: async () => null },
      kpiTarget: { upsert },
    };
    const kpi = new KpiService(prisma as never, {} as never);
    await kpi.setTarget('anna', '2026-12', { visitedUsTarget: '8', customerTarget: 3, salesTarget: undefined });
    expect(upsert.mock.calls[0][0].update).toEqual({ visitedUsTarget: 8, customerTarget: 3 });
  });

  it('a team\'s: POST /manager-report/team-targets saves them, and a field left out keeps its value', async () => {
    const upsert = jest.fn(async (q: Row) => q);
    const prisma = { teamTarget: { upsert }, team: { findUnique: async () => null } };
    const svc = new ManagerReportService(prisma as never, {} as never, {} as never, {} as never);
    await svc.setTeamTarget({ id: 'boss' } as never, 'all', '2026-12', { visitedUsTarget: '40', customerTarget: '' });
    expect(upsert.mock.calls[0][0].update).toEqual({ visitedUsTarget: 40, customerTarget: null, updatedById: 'boss' });
    expect(upsert.mock.calls[0][0].update).not.toHaveProperty('visitTarget');
  });
});

describe('stored: four nullable columns, added at start-up (the owner approved exactly these)', () => {
  it('the statements add the two columns to the sellers\' and the teams\' targets, and nothing else', () => {
    expect([...TARGET_TOPICS_MIGRATION_STATEMENTS]).toEqual([
      'ALTER TABLE "kpi_targets" ADD COLUMN IF NOT EXISTS "visited_us_target" INTEGER',
      'ALTER TABLE "kpi_targets" ADD COLUMN IF NOT EXISTS "customer_target" INTEGER',
      'ALTER TABLE "team_targets" ADD COLUMN IF NOT EXISTS "visited_us_target" INTEGER',
      'ALTER TABLE "team_targets" ADD COLUMN IF NOT EXISTS "customer_target" INTEGER',
    ]);
    // NEGATIVE - additive only: no row changed, nothing dropped, no default written into old rows
    for (const s of TARGET_TOPICS_MIGRATION_STATEMENTS) expect(s).not.toMatch(/\b(DROP|UPDATE|DELETE|DEFAULT|NOT NULL|TYPE)\b/i);
  });

  it('runs each statement once, in order', async () => {
    const run: string[] = [];
    await applyTargetTopicsMigrations({ $executeRawUnsafe: async (sql: string) => { run.push(sql); return 0; } });
    expect(run).toEqual([...TARGET_TOPICS_MIGRATION_STATEMENTS]);
  });

  it('is called at start-up after team_targets is made, and a failure is logged, not thrown', () => {
    const p = API('prisma', 'prisma.service.ts');
    expect(p).toContain("import { applyTargetTopicsMigrations } from '../manager-report/target-topics.migrations';");
    const call = p.indexOf('await applyTargetTopicsMigrations(this)');
    expect(call).toBeGreaterThan(p.indexOf('CREATE TABLE IF NOT EXISTS "team_targets"'));
    expect(p.slice(call, p.indexOf('\n', call))).toContain(".catch((e) => this.logger.error(`Target topic columns: ${(e as Error).message}`))");
  });

  it('the schema reads them on both models', () => {
    const model = (name: string) => SCHEMA.slice(SCHEMA.indexOf(`model ${name} {`), SCHEMA.indexOf('\n}', SCHEMA.indexOf(`model ${name} {`)));
    for (const m of ['KpiTarget', 'TeamTarget']) {
      expect(model(m)).toMatch(/visitedUsTarget\s+Int\?\s+@map\("visited_us_target"\)/);
      expect(model(m)).toMatch(/customerTarget\s+Int\?\s+@map\("customer_target"\)/);
    }
  });
});

const person = (id: string, name: string) => ({ id, name, code: null, position: 'sales', userId: `u-${id}`, teamId: null, photoUrl: null, team: null, user: null });
const ANNA = person('anna', 'Anna');
const BEN = person('ben', 'Ben');
/** A letter ticked on the Agency Matrix: the ledger counts it as its kind (work-ledger.rules.ts markKinds). */
const mark = (id: string, employeeId: string, activityType: string, date: string) =>
  ({ id, agencyId: 'ag1', employeeId, date: new Date(`${date}T00:00:00Z`), activityType, status: 'done', note: null, reason: null, purpose: null, customerName: null });

describe('the report: the five targets, for each seller and for the team', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });
  const db = (answers: Record<string, unknown>) => new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, op: string) => async (args?: Row) => {
        const a = answers[`${model}.${op}`];
        if (typeof a === 'function') return a(args);
        return a ?? (op === 'findFirst' || op === 'findUnique' ? null : op === 'count' ? 0 : []);
      },
    }),
  });
  const build = (answers: Record<string, unknown>) => {
    const index = buildCandidateIndex([]);
    const links = { resolver: async () => ({ index, links: new Map() }), resolve: (n: string, r: { index: typeof index }) => resolveSeller(n, r.index) };
    const booking = {
      rooms: async () => ({ connected: false, error: null, readAt: null, rows: [] }),
      moves: async () => ({ connected: false, error: null, readAt: null, rows: [] }),
    };
    const prisma = db(answers) as never;
    const rooms = new RoomSalesService(prisma, links as never, booking as never, { matchAgencies: async () => new Map() } as never);
    const ledger = new WorkLedgerService(prisma, rooms, {} as never);
    return new ManagerReportService(prisma, { daily: async () => null } as never, { team: async () => [] } as never, ledger);
  };
  const answers = {
    'employee.findMany': [ANNA, BEN],
    'kpiTarget.findMany': [
      { employeeId: 'anna', visitTarget: null, callTarget: null, salesTarget: null, visitedUsTarget: 2, customerTarget: 3 },
      { employeeId: 'ben', visitTarget: null, callTarget: null, salesTarget: null, visitedUsTarget: null, customerTarget: 1 },
    ],
    'agencyActivityMark.findMany': [
      mark('m1', 'anna', 'visit_us', '2026-12-02'),
      mark('m2', 'anna', 'visit_us', '2026-12-04'),
      mark('m3', 'anna', 'bring_customer', '2026-12-05'),
      mark('m4', 'ben', 'bring_customer', '2026-12-06'),
      mark('m5', 'ben', 'visit', '2026-12-06'),
    ],
  };
  const boss = { id: 'boss', role: 'manager' } as never;

  it('each seller: agency visits us and bring customer, made against their own targets', async () => {
    delete process.env.MANGO_USER; delete process.env.MANGO_PASS;
    const report = await build(answers).report(boss, { from: '2026-12-01', to: '2026-12-08' });
    const anna = report.sellers.find((s) => s.employeeId === 'anna')!;
    const ben = report.sellers.find((s) => s.employeeId === 'ben')!;
    expect(anna.month.visitedUs).toMatchObject({ actual: 2, target: 2, pace: 'met' });
    expect(anna.month.customers).toMatchObject({ actual: 1, target: 3 });
    expect(ben.month.customers).toMatchObject({ actual: 1, target: 1, pace: 'met' });
    expect(ben.month.visitedUs).toMatchObject({ actual: 0, target: null, pace: 'no_target' });
    // the same numbers as the sellers' columns of the same name
    expect(anna.work.agency_visits_us).toBe(2);
    expect(anna.work.have_customer).toBe(1);
    // the three topics there were are as they were
    expect(ben.month.visits).toMatchObject({ actual: 1, target: null });
    expect(Object.keys(anna.month)).toEqual(['visits', 'visitedUs', 'customers', 'sales', 'calls']);
  });

  it('the whole team: the sum of the sellers\' targets, or the team\'s own when one is set', async () => {
    delete process.env.MANGO_USER; delete process.env.MANGO_PASS;
    const summed = await build(answers).report(boss, { from: '2026-12-01', to: '2026-12-08' });
    expect(summed.targets.visitedUs).toMatchObject({ actual: 2, target: 2, targetFrom: 'sellers' });
    expect(summed.targets.customers).toMatchObject({ actual: 2, target: 4, targetFrom: 'sellers' });
    expect(summed.targets.sellersWithTargets).toBe(2);
    const own = await build({ ...answers, 'teamTarget.findMany': [{ teamKey: 'all', period: '2026-12', salesTarget: null, visitTarget: null, callTarget: null, visitedUsTarget: 10, customerTarget: null }] })
      .report(boss, { from: '2026-12-01', to: '2026-12-08' });
    expect(own.targets.visitedUs).toMatchObject({ target: 10, targetFrom: 'team' });
    expect(own.targets.customers).toMatchObject({ target: 4, targetFrom: 'sellers' });
  });

  it('NEGATIVE - a seller whose only target is a new topic still counts as having targets; nobody with none does', async () => {
    delete process.env.MANGO_USER; delete process.env.MANGO_PASS;
    const report = await build({ ...answers, 'kpiTarget.findMany': [{ employeeId: 'ben', visitTarget: null, callTarget: null, salesTarget: null, visitedUsTarget: null, customerTarget: 1 }] })
      .report(boss, { from: '2026-12-01', to: '2026-12-08' });
    expect(report.targets.sellersWithTargets).toBe(1);
  });

  it('the report reads the two new targets for the sellers and the team', () => {
    const svc = API('manager-report', 'manager-report.service.ts');
    expect(svc).toContain('select: { employeeId: true, salesTarget: true, visitTarget: true, callTarget: true, visitedUsTarget: true, customerTarget: true } })');
    expect(svc).toContain('this.prisma.teamTarget.findMany({ where: { period } })');
  });
});

describe('Set targets and the history: the five topics', () => {
  it('the dialog\'s answer gives each team and seller all five, null where none is set', async () => {
    const prisma = {
      targetListEntry: { findMany: async () => [] },
      employee: { findMany: async ({ where }: Row) => (where.OR ? [ANNA] : [ANNA]) },
      kpiTarget: { findMany: async () => [{ employeeId: 'anna', salesTarget: null, visitTarget: 6, callTarget: null, visitedUsTarget: 2, customerTarget: null, updatedAt: new Date('2026-12-01T00:00:00Z') }] },
      team: { findMany: async () => [] },
      teamTarget: { findMany: async () => [{ teamKey: 'all', period: '2026-12', salesTarget: null, visitTarget: null, callTarget: null, visitedUsTarget: null, customerTarget: 12 }] },
    };
    const out = await new ManagerReportService(prisma as never, {} as never, {} as never, {} as never).targets('2026-12');
    expect(out.sellers[0]).toMatchObject({ visitTarget: 6, visitedUsTarget: 2, customerTarget: null, salesTarget: null, callTarget: null });
    expect(out.teams[0]).toMatchObject({ teamKey: 'all', customerTarget: 12, visitedUsTarget: null });
  });

  it('the history counts the new topics month by month, with a record for each of the five', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-15T05:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask', 'clearTimeout', 'clearInterval', 'clearImmediate'] });
    try {
      const item = (date: string, kinds: string[]) => ({ id: `x:${date}:${kinds[0]}`, source: 'plan', kinds, date, time: null, people: ['anna'], sellerText: null, agencyId: 'ag1', agencyText: null, customer: null, leadId: null, project: null, room: null, size: null, value: null, written: null, reportState: null, recordId: 'r' });
      const prisma = {
        employee: { findFirst: async () => ({ ...ANNA, team: { name: 'Team A' } }) },
        kpiTarget: { findMany: async () => [{ period: '2026-11', visitTarget: null, callTarget: null, salesTarget: null, visitedUsTarget: 2, customerTarget: 2 }] },
        targetListEntry: { findMany: async () => [] },
      };
      const items = [item('2026-11-03', ['agency_visits_us']), item('2026-11-10', ['agency_visits_us']), item('2026-11-12', ['have_customer']), item('2026-12-02', ['have_customer'])];
      const ledger = { load: async () => ({ items, status: { incomplete: false, missing: [] } }) };
      const h = await new ManagerReportService(prisma as never, {} as never, {} as never, ledger as never).targetHistory({ id: 'boss', role: 'manager' } as never, { employeeId: 'anna' });
      const nov = h.months.find((m) => m.period === '2026-11')!;
      expect(nov.visitedUs).toMatchObject({ actual: 2, target: 2, pace: 'met' });
      expect(nov.customers).toMatchObject({ actual: 1, target: 2, pct: 50 });
      expect(Object.keys(h.record)).toEqual(['visits', 'visitedUs', 'customers', 'sales', 'calls']);
      expect(h.record.visitedUs).toEqual({ months: 1, met: 1, average: 100 });
      expect(h.record.customers).toEqual({ months: 1, met: 0, average: 50 });
    } finally { jest.useRealTimers(); }
  });

  it('the counting note says what each of the five counts', () => {
    const svc = API('manager-report', 'manager-report.service.ts');
    const note = svc.slice(svc.indexOf('  targets: "What each target means:'), svc.indexOf('\n', svc.indexOf('  targets: "What each target means:')));
    for (const w of ['agency visits office =', 'agency visits us =', 'bring customer =', 'sales =', 'calls =']) expect(note).toContain(w);
  });
});

describe('the screens', () => {
  const dialog = WEB('components', 'SellerTargetsDialog.tsx');
  const table = WEB('components', 'manager', 'SellerTargets.tsx');
  const page = WEB('pages', 'ManagerReportPage.tsx');
  const kpi = WEB('pages', 'KpiPage.tsx');

  it('Set targets has a box for each of the five, from the report\'s own list', () => {
    expect(dialog).toContain("import { TARGETS } from './manager/SellerTargets';");
    expect(dialog).toContain('key: x.field, label: x.money ? `${x.label} (฿)` : x.label, hint: x.means');
    expect(dialog).toContain('setForm(Object.fromEntries(all.map((s) => [s.id, boxesOf(s)])));');
    // NEGATIVE - the three fields are not listed by hand any more
    expect(dialog).not.toMatch(/\{ salesTarget: '', visitTarget: '', callTarget: '' \}/);
  });

  it('in Set targets, Remove (and History) sit beside the seller\'s name, not in a last column off screen on a phone', () => {
    expect(dialog).not.toContain('<TableCell align="right">Remove</TableCell>');
    expect(dialog).not.toContain('<TableCell align="right">History</TableCell>');
    const cell = dialog.slice(dialog.indexOf('<PersonChip name={s.name} photoUrl={s.seller!.photoUrl}'));
    const remove = cell.indexOf('aria-label={`Take ${s.name} off the target list`}');
    const boxes = cell.indexOf("{FIELDS.map((f) => <TableCell key={f.key} align=\"right\">{box(s, f, 'No target')}</TableCell>)}");
    expect(remove).toBeGreaterThan(0);
    expect(remove).toBeLessThan(boxes);
    expect(dialog).toContain('cols={2 + FIELDS.length}');
  });

  it('the report\'s sellers\' table has Remove from targets on each seller, for those who may set targets', () => {
    expect(table).toContain('onRemove?: (s: SellerRow) => void;');
    expect(table).toContain('aria-label={`Take ${s.name} off the target list`}');
    expect(table).toContain("{removing === s.employeeId ? 'Removing…' : 'Remove from targets'}");
    expect(page).toContain('onRemove={canSetTargets ? (s) => void removeFromTargets(s, data.targets.period) : undefined} removing={removing} />');
  });

  it('it asks first, then takes them off from that month on by the target-list route, and reads the report again', () => {
    const fn = page.slice(page.indexOf('const removeFromTargets = async'), page.indexOf('\n  };\n', page.indexOf('const removeFromTargets = async')));
    expect(fn).toContain('await confirmAction({');
    expect(fn).toContain('if (!ok) return;');
    expect(fn).toContain("await api.post(`/manager-report/target-list/${s.employeeId}`, { onList: false }, { params: { period } });");
    expect(fn).toContain('setReload((n) => n + 1);');
    expect(fn.indexOf('confirmAction')).toBeLessThan(fn.indexOf('api.post'));
    // NEGATIVE - nothing is deleted: the same "from this month on" change as Set targets
    expect(fn).not.toMatch(/api\.delete|kpi\/target/);
  });

  it('the target section and the sellers\' table show the five, and their grid fits five boxes', () => {
    expect(table).toContain('type TopicFigs<F extends TargetFig> = { visits: F; visitedUs: F; customers: F; sales: F & { units: number }; calls: F };');
    expect(table).toContain('`180px repeat(${TARGETS.length}, minmax(0, 1fr))`');
  });

  it('the KPI page sets the topics it had no box for, and leaves an empty one alone when setting several at once', () => {
    expect(kpi).toContain("const TOPIC_KEYS = ['visitedUsTarget', 'customerTarget', 'callTarget'] as const;");
    expect(kpi).toContain("if (t === '') { if (!many && had[k] !== null) extra[k] = null; continue; }");
    expect(kpi).toContain("{ employeeIds: ids, ...f, ...extra }");
    expect(kpi).toContain('{ ...f, ...extra }, { params: { period } }');
  });
});
