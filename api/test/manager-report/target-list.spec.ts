import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ManagerReportService } from '../../src/manager-report/manager-report.service';
import {
  PERIOD_RE, TargetListChange, onTargetList, targetListChange, targetListDecisions,
} from '../../src/manager-report/target-list.rules';
import { RoomSalesService } from '../../src/work-ledger/room-sales.service';
import { WorkLedgerService } from '../../src/work-ledger/work-ledger.service';
import { buildCandidateIndex, resolveSeller } from '../../src/deals/seller-link.rules';

/**
 * Manager Report > Targets > "Set targets" (2026-12-10, screenshot 73): "add or remove sellers. A
 * removed seller is hidden from the target report." The list is changes "from this month on", never
 * an edit, so a month's list is the month before with its changes applied, and the targets saved in
 * kpi_targets are never touched.
 */

const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const SCHEMA = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');

type Row = Record<string, any>;
const at = (iso: string) => new Date(iso);
const change = (employeeId: string, fromPeriod: string, onList: boolean, createdAt = '2026-12-01T03:00:00Z'): TargetListChange =>
  ({ employeeId, fromPeriod, onList, createdAt: at(createdAt) });

describe('the rule: which change decides a month', () => {
  it('nobody changed: nothing is decided, and the sellers by position are the list', () => {
    expect(targetListDecisions([], '2026-12').size).toBe(0);
    expect(onTargetList('sales', undefined)).toBe(true);
    expect(onTargetList('closer', undefined)).toBe(true);
    expect(onTargetList('online_sale', undefined)).toBe(true);
    expect(onTargetList('manager', undefined)).toBe(false);
    expect(onTargetList(null, undefined)).toBe(false);
  });

  it('a seller taken off in December is off in December and after, and still on in November', () => {
    const changes = [change('anna', '2026-12', false)];
    expect(onTargetList('sales', targetListDecisions(changes, '2026-11').get('anna'))).toBe(true);
    expect(onTargetList('sales', targetListDecisions(changes, '2026-12').get('anna'))).toBe(false);
    expect(onTargetList('sales', targetListDecisions(changes, '2027-03').get('anna'))).toBe(false);
  });

  it('put back in February: off in December and January, on from February', () => {
    const changes = [change('anna', '2026-12', false), change('anna', '2027-02', true, '2026-12-05T03:00:00Z')];
    expect(targetListDecisions(changes, '2027-01').get('anna')).toBe(false);
    expect(targetListDecisions(changes, '2027-02').get('anna')).toBe(true);
  });

  it('the latest MONTH decides, not the latest click: a later fix to an earlier month does not undo a later month', () => {
    const changes = [change('anna', '2027-01', false, '2026-12-01T03:00:00Z'), change('anna', '2026-12', true, '2026-12-09T03:00:00Z')];
    expect(targetListDecisions(changes, '2026-12').get('anna')).toBe(true);
    expect(targetListDecisions(changes, '2027-01').get('anna')).toBe(false);
  });

  it('two changes in one month: the newer wins, whatever order they are read in', () => {
    const off = change('anna', '2026-12', false, '2026-12-01T03:00:00Z');
    const on = change('anna', '2026-12', true, '2026-12-02T03:00:00Z');
    expect(targetListDecisions([off, on], '2026-12').get('anna')).toBe(true);
    expect(targetListDecisions([on, off], '2026-12').get('anna')).toBe(true);
  });

  it('a manager put on the list is on it; a decision beats the position both ways', () => {
    expect(onTargetList('manager', true)).toBe(true);
    expect(onTargetList('sales', false)).toBe(false);
  });

  it('asking for what already is writes nothing (NEGATIVE)', () => {
    expect(targetListChange('sales', undefined, true)).toBeNull();
    expect(targetListChange('manager', undefined, false)).toBeNull();
    expect(targetListChange('sales', false, false)).toBeNull();
    expect(targetListChange('sales', undefined, false)).toEqual({ onList: false });
    expect(targetListChange('manager', undefined, true)).toEqual({ onList: true });
  });

  it('a month is yyyy-mm', () => {
    expect(PERIOD_RE.test('2026-12')).toBe(true);
    expect(PERIOD_RE.test('2026-13')).toBe(false);
    expect(PERIOD_RE.test('2026-1')).toBe(false);
  });
});

const person = (id: string, name: string, position: string, over: Row = {}) => ({
  id, name, code: null, position, userId: `u-${id}`, teamId: null, photoUrl: null, team: null, user: null, ...over,
});
const ANNA = person('anna', 'Anna', 'sales');
const BEN = person('ben', 'Ben', 'sales');
const MAY = person('may', 'May', 'manager');

describe('the Targets dialog: who is on the list, and who can be added', () => {
  const make = (changes: TargetListChange[]) => {
    const staffQueries: Row[] = [];
    const prisma = {
      targetListEntry: { findMany: jest.fn(async ({ where }: Row) => changes.filter((c) => c.fromPeriod <= where.fromPeriod.lte)) },
      employee: {
        findMany: jest.fn(async ({ where }: Row) => {
          staffQueries.push(where);
          // the list's read: the sellers by position, and anybody put on it by id
          if (where.OR) {
            const ids: string[] = where.OR.find((o: Row) => o.id)?.id.in ?? [];
            return [ANNA, BEN, MAY].filter((e) => e.position !== 'manager' || ids.includes(e.id));
          }
          return [ANNA, BEN, MAY];
        }),
      },
      kpiTarget: { findMany: jest.fn(async () => [{ employeeId: 'ben', salesTarget: null, visitTarget: 30, callTarget: null, updatedAt: at('2026-12-01T00:00:00Z') }]) },
      team: { findMany: async () => [] },
      teamTarget: { findMany: async () => [] },
    };
    return { svc: new ManagerReportService(prisma as never, {} as never, {} as never, {} as never), prisma, staffQueries };
  };

  it('with no change, the list is the sellers; a manager can be added', async () => {
    const { svc } = make([]);
    const out = await svc.targets('2026-12');
    expect(out.sellers.map((s) => s.name)).toEqual(['Anna', 'Ben']);
    expect(out.others).toEqual([expect.objectContaining({ employeeId: 'may', name: 'May', takenOff: false })]);
    expect(out.teams[0]).toMatchObject({ teamKey: 'all', sellers: 2 });
  });

  it('Ben taken off and May put on: May is on it marked Added, Ben can be added back and says he was taken off', async () => {
    const { svc } = make([change('ben', '2026-12', false), change('may', '2026-12', true)]);
    const out = await svc.targets('2026-12');
    expect(out.sellers.map((s) => [s.name, s.added])).toEqual([['Anna', false], ['May', true]]);
    expect(out.others).toEqual([expect.objectContaining({ employeeId: 'ben', takenOff: true })]);
    expect(out.teams[0]).toMatchObject({ sellers: 2 });
  });

  it('only the active staff with a login are read, for the list and to add', async () => {
    const { svc, staffQueries } = make([]);
    await svc.targets('2026-12');
    for (const w of staffQueries) expect(w).toMatchObject({ isActive: true, userId: { not: null } });
  });
});

describe('putting somebody on the list, or taking them off', () => {
  const make = (changes: TargetListChange[] = [], found: Row | null = ANNA) => {
    const create = jest.fn(async ({ data }: Row) => ({ id: 'c1', ...data }));
    const log = jest.fn(async () => undefined);
    const prisma = {
      targetListEntry: { findMany: async () => changes, create },
      employee: { findFirst: jest.fn(async () => found) },
    };
    return { create, log, prisma, svc: new ManagerReportService(prisma as never, {} as never, {} as never, {} as never, { log } as never) };
  };
  const boss = { id: 'u-boss' } as never;

  it('taking a seller off writes ONE row, from the month asked, and the History says who and from when', async () => {
    const { svc, create, log } = make();
    await expect(svc.setTargetList(boss, 'anna', '2026-12', { onList: false })).resolves.toEqual({ employeeId: 'anna', period: '2026-12', onList: false, changed: true });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toEqual({ data: { employeeId: 'anna', fromPeriod: '2026-12', onList: false, changedById: 'u-boss' } });
    expect(log).toHaveBeenCalledWith('u-boss', 'update', 'target_list', 'anna', expect.objectContaining({ name: 'Anna', period: '2026-12', onList: false, note: 'taken off the target list from 2026-12' }));
  });

  it('pressing Remove on somebody already off writes nothing (NEGATIVE)', async () => {
    const { svc, create, log } = make([change('anna', '2026-11', false)]);
    await expect(svc.setTargetList(boss, 'anna', '2026-12', { onList: false })).resolves.toMatchObject({ changed: false });
    expect(create).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('putting a manager on is a row too; the person is looked up as active staff with a login', async () => {
    const { svc, create, prisma } = make([], MAY);
    await svc.setTargetList(boss, 'may', '2026-12', { onList: true });
    expect(create.mock.calls[0][0].data).toMatchObject({ employeeId: 'may', onList: true });
    expect(prisma.employee.findFirst.mock.calls[0][0].where).toEqual({ id: 'may', isActive: true, userId: { not: null } });
  });

  it('NEGATIVE - nobody, a wrong month or an unclear request is refused, and nothing is written', async () => {
    const nobody = make([], null);
    await expect(nobody.svc.setTargetList(boss, 'ghost', '2026-12', { onList: true })).rejects.toThrow(/not active staff with a login/);
    const { svc, create } = make();
    await expect(svc.setTargetList(boss, 'anna', '2026-13', { onList: true })).rejects.toThrow(/yyyy-mm/);
    await expect(svc.setTargetList(boss, 'anna', '2026-12', { onList: 'yes' })).rejects.toThrow(/onList/);
    await expect(svc.setTargetList(boss, 'anna', '2026-12', {})).rejects.toThrow(/onList/);
    expect(create).not.toHaveBeenCalled();
    expect(nobody.create).not.toHaveBeenCalled();
  });

  it('never touches a target: the service writes target_list_entries only', () => {
    const body = API('manager-report', 'manager-report.service.ts');
    const fn = body.slice(body.indexOf('async setTargetList('));
    expect(fn).toContain('this.prisma.targetListEntry.create(');
    expect(fn.slice(0, fn.indexOf('\n  }\n'))).not.toMatch(/kpiTarget|teamTarget|\.delete|\.update/);
  });
});

/** A removed seller is hidden from the target report AND its totals; the month before is unchanged. */
describe('the report, with a seller taken off', () => {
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
  // The reader is a manager ({ role: 'manager' }): since the owner's 2026-12-10 rule anybody else reads
  // only their own report or their team's (manager-report.service.ts `reachFor`).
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
      { employeeId: 'anna', visitTarget: 20, callTarget: null, salesTarget: null },
      { employeeId: 'ben', visitTarget: 30, callTarget: null, salesTarget: null },
    ],
    'targetListEntry.findMany': ({ where }: Row) => [change('ben', '2026-12', false)].filter((c) => c.fromPeriod <= where.fromPeriod.lte),
  };

  it('December: Ben is not a row, and his target is not in the whole team\'s sum', async () => {
    delete process.env.MANGO_USER; delete process.env.MANGO_PASS;
    const report = await build(answers).report({ id: 'boss', role: 'manager' } as never, { from: '2026-12-01', to: '2026-12-08' });
    expect(report.sellers.map((s) => s.name)).toEqual(['Anna']);
    expect(report.targets.visits).toMatchObject({ target: 20, targetFrom: 'sellers' });
    expect(report.targets.sellersWithTargets).toBe(1);
    expect(report.incomplete).toBe(false);
  });

  it('November is as it was: both sellers, both targets', async () => {
    delete process.env.MANGO_USER; delete process.env.MANGO_PASS;
    const report = await build(answers).report({ id: 'boss', role: 'manager' } as never, { from: '2026-11-01', to: '2026-11-30' });
    expect(report.sellers.map((s) => s.name)).toEqual(['Anna', 'Ben']);
    expect(report.targets.visits).toMatchObject({ target: 50 });
  });

  it('his own report still opens, by his id', async () => {
    delete process.env.MANGO_USER; delete process.env.MANGO_PASS;
    const report = await build({ ...answers, 'employee.findFirst': BEN }).report({ id: 'boss', role: 'manager' } as never, { from: '2026-12-01', to: '2026-12-08', employeeId: 'ben' });
    expect(report.person).toMatchObject({ employeeId: 'ben', name: 'Ben' });
  });

  it('the list unreadable: the report goes on with the sellers by position and says it is incomplete', async () => {
    delete process.env.MANGO_USER; delete process.env.MANGO_PASS;
    const report = await build({ ...answers, 'targetListEntry.findMany': () => { throw new Error('relation "target_list_entries" does not exist'); } })
      .report({ id: 'boss', role: 'manager' } as never, { from: '2026-12-01', to: '2026-12-08' });
    expect(report.sellers.map((s) => s.name)).toEqual(['Anna', 'Ben']);
    expect(report.incomplete).toBe(true);
    expect(report.missing).toContain('the target list');
  });
});

describe('stored, routed and shown', () => {
  it('a table of its own, created at start-up, and the model in the schema', () => {
    const prisma = API('prisma', 'prisma.service.ts');
    expect(prisma).toContain('CREATE TABLE IF NOT EXISTS "target_list_entries"');
    expect(prisma).toContain("this.logger.log('Target list tables ready')");
    expect(prisma).toContain('await this.ensureTargetList();');
    expect(SCHEMA).toMatch(/model TargetListEntry \{[\s\S]*?@@map\("target_list_entries"\)/);
  });

  it('the route sits in the Manager Report controller, behind its class guards', () => {
    const ctrl = API('manager-report', 'manager-report.controller.ts');
    expect(ctrl).toContain("@Post('target-list/:employeeId')");
    expect(ctrl).toMatch(/@Roles\('admin', 'super_admin', 'manager', 'closer'\)\s*\nexport class/);
  });

  it('the dialog adds and removes through that route, and waits while typed numbers are unsaved', () => {
    const dlg = WEB('components', 'SellerTargetsDialog.tsx');
    expect(dlg).toContain('/manager-report/target-list/${p.employeeId}');
    expect(dlg).toContain('if (changed.length) return;');
    expect(dlg).toContain('label="Add to the target list"');
    expect(dlg).toContain('Take ${s.name} off the target list');
  });
});
