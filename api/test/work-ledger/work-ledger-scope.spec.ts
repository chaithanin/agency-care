import 'reflect-metadata';
import { WorkLedgerService } from '../../src/work-ledger/work-ledger.service';
import { BLANK, type WorkItem } from '../../src/work-ledger/work-ledger.rules';

/**
 * Who may see whose work: everyone's for a manager, the team's for its closer, their own for a
 * salesperson. The names of customers and the money are on these rows, so the scope comes from the
 * person asking and never from the filter the page sends.
 */

const item = (id: string, people: string[], over: Partial<WorkItem> = {}): WorkItem =>
  ({ ...BLANK, id, recordId: id, source: 'plan', kinds: ['visit_agency'], date: '2026-12-03', people, agencyId: 'a1', written: `topic${id}`, ...over });
const person = (id: string, teamId: string) => ({ id, name: id.toUpperCase(), code: null, position: 'sales', isActive: true, userId: `u-${id}`, teamId, photoUrl: null, team: { name: teamId }, user: null });

const ITEMS = [item('1', ['anna']), item('2', ['ben']), item('3', ['cara']), item('4', ['anna', 'cara']), item('5', [], { kinds: ['sold'], sellerText: 'WALK IN' })];

function setup(level: 'company' | 'team' | 'self') {
  const visibility = { levelFor: async () => level, teamEmployeeIds: async () => ['anna', 'ben'], employeeIdFor: async () => 'anna' };
  const prisma = { agency: { findMany: jest.fn(async () => [{ id: 'a1', code: 'A1', name: 'Siam Homes', status: 'active', assignments: [] }]) } };
  const svc = new WorkLedgerService(prisma as never, {} as never, visibility as never);
  jest.spyOn(svc, 'load').mockResolvedValue({
    from: '2026-12-01', to: '2026-12-08', today: '2026-12-08', items: ITEMS, people: [person('anna', 't1'), person('ben', 't1'), person('cara', 't2')],
    personOfUser: new Map(), rooms: { booking: {}, mangoOn: true, mangoSyncedAt: null }, status: { incomplete: false, missing: [] },
  } as never);
  return { svc, prisma };
}
const me = { id: 'me' } as never;
const ids = (r: { rows: { id: string }[] }) => r.rows.map((x) => x.id).sort();

describe('who sees whose work', () => {
  it('a manager: everyone, and the work that names nobody', async () => {
    const { svc } = setup('company');
    expect(ids(await svc.items(me, {}))).toEqual(['1', '2', '3', '4', '5']);
    const r = await svc.sellers(me, {});
    expect(r.sellers.map((s) => [s.name, s.counts.visit_agency])).toEqual([['ANNA', 2], ['BEN', 1], ['CARA', 2]]);
    expect(r).toMatchObject({ sees: 'company', totals: { counts: { visit_agency: 4, sold: 1 } }, rest: { counts: { sold: 1 }, names: ['WALK IN'] } });
  });

  it('a closer: the team, with a visit made together with somebody of another team', async () => {
    const { svc } = setup('team');
    expect(ids(await svc.items(me, {}))).toEqual(['1', '2', '4']);
    expect((await svc.sellers(me, {})).sellers.map((s) => s.name)).toEqual(['ANNA', 'BEN']);
    await expect(svc.items(me, { employeeId: 'cara' })).rejects.toThrow(/your own team/);
  });

  it('a salesperson: their own', async () => {
    const { svc } = setup('self');
    expect(ids(await svc.items(me, {}))).toEqual(['1', '4']);
    await expect(svc.sellers(me, { employeeId: 'ben' })).rejects.toThrow(/your own team/);
  });
});

describe('the list behind a number', () => {
  it('is the items the number counted', async () => {
    const { svc } = setup('company');
    const anna = (await svc.sellers(me, {})).sellers[0];
    expect((await svc.items(me, { employeeId: anna.employeeId, kind: 'visit_agency' })).total).toBe(anna.counts.visit_agency);
    expect(ids(await svc.items(me, { employeeId: 'none' }))).toEqual(['5']);
    expect(ids(await svc.items(me, { teamId: 't2' }))).toEqual(['3', '4']);
  });

  it('searches the agency, the seller and what the seller wrote', async () => {
    const { svc } = setup('company');
    expect(ids(await svc.items(me, { search: 'siam ben' }))).toEqual(['2']);
    expect(ids(await svc.items(me, { search: 'topic3' }))).toEqual(['3']);
    expect(await svc.items(me, { search: 'nothing like it' })).toMatchObject({ total: 0, all: 5 });
  });

  it('NEGATIVE - a kind that is not one is refused, never answered with everything', async () => {
    await expect(setup('company').svc.items(me, { kind: 'visits' })).rejects.toThrow(/not a kind/);
  });
});

describe('the dates', () => {
  const { svc } = setup('company');
  it('from alone runs to today, and a range that runs backwards is refused', () => {
    expect(svc.rangeOf({ from: '2026-01-01' }).to).toBe(svc.rangeOf({}).today);
    expect(() => svc.rangeOf({ from: '2026-12-02', to: '2026-12-01' })).toThrow(/after the last day/);
    expect(() => svc.rangeOf({ from: '2026-02-30', to: '2026-03-01' })).toThrow(/real days/);
  });
});
