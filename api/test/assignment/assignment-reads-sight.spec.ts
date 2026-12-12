import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { table, type Row } from '../management/where';
import { ROLES_KEY } from '../../src/auth/guards';
import { AssignmentService } from '../../src/assignment/assignment.service';
import { AssignmentController } from '../../src/assignment/assignment.controller';
import { AutoAssignService } from '../../src/autoassign/autoassign.service';
import { AutoAssignController } from '../../src/autoassign/autoassign.controller';
import { NOT_YOUR_SELLER, sellerInSight } from '../../src/assignment/assignment.rules';
import { NOT_YOUR_AGENCY } from '../../src/common/customer-sight';
import { sightService } from '../../src/common/sight-ids';

/**
 * The assignment READS, on the owner's rule of 2026-12-10 ("the closer role alone no longer means
 * company-wide"). Before this, the closer role read from these routes every agency in the company
 * (Quick Auto-Assign's proposal and history), any seller's agencies (`/assignments/employee/:id`)
 * and any agency's assignment history. For anyone who is not a manager they now show:
 *
 *   /auto-assign/propose, /history     the agencies they may assign (#566): theirs to change, or
 *                                      with no seller yet - and never themselves as the seller
 *   /assignments/employee/:id          themselves, or someone on the team they lead (Team.leaderId)
 *   /assignments/history/:agencyId     an agency they may open - the agency page's own rule
 *   /assignments/capacity              unchanged: per-seller numbers, no agency
 *
 * One small company, read through the REAL sight filters (test/management/where.ts):
 *
 *   Lee    closer role, leader of T1 (Team.leaderId)   Tom    closer role, in T1, not its leader
 *   Sam    a plain seller                              Cleo   closer role, filed under T2, on a deal at A-deal
 *   Olive  Online Sale by position                     Xavier sales role, leader of T2
 *   Boss   manager
 */

const BOSS = { id: 'u-boss', role: 'manager', activeRole: 'manager', name: 'Boss' } as any;
const LEE = { id: 'u-lee', role: 'closer', activeRole: 'closer', employeeId: 'e-lee', name: 'Lee' } as any;
const TOM = { id: 'u-tom', role: 'closer', activeRole: 'closer', employeeId: 'e-tom', name: 'Tom' } as any;
const SAM = { id: 'u-sam', role: 'sales', activeRole: 'sales', employeeId: 'e-sam', name: 'Sam' } as any;
const CLEO = { id: 'u-cleo', role: 'closer', activeRole: 'closer', employeeId: 'e-cleo', name: 'Cleo' } as any;
const OLIVE = { id: 'u-olive', role: 'sales', activeRole: 'sales', name: 'Olive' } as any; // found by Employee.userId
const XAV = { id: 'u-xav', role: 'sales', activeRole: 'sales', employeeId: 'e-xav', name: 'Xavier' } as any;
const PEOPLE = { BOSS, LEE, TOM, SAM, CLEO, OLIVE, XAV };

const emp = (id: string, name: string, teamId: string | null, position = 'sales') =>
  ({ id, userId: `u-${id.slice(2)}`, name, code: id, zone: null, teamId, position, isActive: true, capacity: 30, inTraining: false });

function world() {
  const agencyAssignment: Row[] = [];
  const agency = ['A-lee', 'A-tom', 'A-sam', 'A-cleo', 'A-olive', 'A-xav', 'A-deal', 'A-old', 'A-new', 'A-closed']
    .map((id) => ({ id, code: id, name: id, zone: null, province: null, status: id === 'A-closed' ? 'inactive' : 'active', assignments: [] as Row[] }));
  const give = (agencyId: string, employeeId: string, isActive = true) => {
    const a = agency.find((x) => x.id === agencyId)!;
    const row = { id: `${agencyId}:${employeeId}`, agencyId, employeeId, isActive, assignedAt: new Date('2026-12-01'), agency: a };
    agencyAssignment.push(row);
    a.assignments.push(row);
  };
  give('A-lee', 'e-lee'); give('A-tom', 'e-tom'); give('A-sam', 'e-sam'); give('A-cleo', 'e-cleo');
  give('A-olive', 'e-olive'); give('A-xav', 'e-xav'); give('A-deal', 'e-xav');
  give('A-old', 'e-sam', false); // its only seller was taken off
  give('A-closed', 'e-xav');
  const rows: Record<string, Row[]> = {
    employee: [
      emp('e-lee', 'Lee', 'T1', 'closer'), emp('e-tom', 'Tom', 'T1', 'closer'), emp('e-sam', 'Sam', null),
      emp('e-cleo', 'Cleo', 'T2', 'closer'), emp('e-olive', 'Olive', null, 'online_sale'), emp('e-xav', 'Xavier', 'T2'),
    ],
    team: [{ id: 'T1', leaderId: 'e-lee', isActive: true }, { id: 'T2', leaderId: 'e-xav', isActive: true }],
    agency,
    agencyAssignment,
    booking: [{ id: 'B-1', saleId: 'u-xav', closerId: 'u-cleo', createdById: 'u-xav', agencyId: 'A-deal', leadId: null, deletedAt: null }],
    auditLog: [],
  };
  const db: Record<string, any> = {};
  for (const [name, list] of Object.entries(rows)) {
    const t = table(list);
    db[name] = { ...t, findUnique: t.findFirst };
  }
  // what `apply` writes, so a proposal can be applied
  db.agencyAssignment.updateMany = jest.fn(async () => ({ count: 0 }));
  db.agencyAssignment.createMany = jest.fn(async () => ({ count: 0 }));
  db.agencyAssignment.groupBy = jest.fn(async () => {
    const n = new Map<string, number>();
    for (const a of agencyAssignment.filter((x) => x.isActive)) n.set(a.employeeId, (n.get(a.employeeId) ?? 0) + 1);
    return [...n].map(([employeeId, all]) => ({ employeeId, _count: { _all: all } }));
  });
  return db as any;
}

function build() {
  const db = world();
  const service = new AssignmentService(db, { onSellerAssigned: jest.fn(), onSellersAssigned: jest.fn() } as any, { log: jest.fn() } as any);
  const auto = new AutoAssignService(db);
  return { db, assignments: new AssignmentController(service), autoAssign: new AutoAssignController(auto) };
}

const ALL_ACTIVE = ['A-cleo', 'A-deal', 'A-lee', 'A-new', 'A-old', 'A-olive', 'A-sam', 'A-tom', 'A-xav'];

async function proposalFor(user: any) {
  const r = await build().autoAssign.propose(user);
  return {
    agencies: r.proposal.map((p: Row) => p.agencyId).sort(),
    sellers: r.summary.map((s: Row) => s.employeeId).sort(),
  };
}

// ── Quick Auto-Assign: propose ────────────────────────────────────────────────

describe('GET /auto-assign/propose', () => {
  it('a manager still distributes every active agency among every field seller', async () => {
    expect(await proposalFor(BOSS)).toEqual({ agencies: ALL_ACTIVE, sellers: ['e-cleo', 'e-lee', 'e-sam', 'e-tom', 'e-xav'] });
  });

  it("a team leader: their own and their team's agencies, and those with no seller - never themselves", async () => {
    expect(await proposalFor(LEE)).toEqual({ agencies: ['A-lee', 'A-new', 'A-old', 'A-tom'], sellers: ['e-cleo', 'e-sam', 'e-tom', 'e-xav'] });
  });

  it("a teammate: their own, not the leader's", async () => {
    expect((await proposalFor(TOM)).agencies).toEqual(['A-new', 'A-old', 'A-tom']);
    expect((await proposalFor(TOM)).sellers).not.toContain('e-tom');
  });

  it('the closer role: being on a deal at an agency does not put it in the proposal', async () => {
    expect((await proposalFor(CLEO)).agencies).toEqual(['A-cleo', 'A-new', 'A-old']);
  });

  it('a seller and Online Sale: their own and the unassigned', async () => {
    expect((await proposalFor(SAM)).agencies).toEqual(['A-new', 'A-old', 'A-sam']);
    expect((await proposalFor(OLIVE)).agencies).toEqual(['A-new', 'A-old', 'A-olive']);
  });

  it('a non-manager is offered only what Apply lets through', async () => {
    for (const user of [LEE, TOM, CLEO]) {
      const t = build();
      const { proposal } = await t.autoAssign.propose(user);
      const assignments = proposal.map((p: Row) => ({ agencyId: p.agencyId, employeeId: p.employeeId }));
      await expect(t.autoAssign.apply(user, { assignments })).resolves.toEqual({ applied: assignments.filter((a: Row) => a.employeeId).length });
    }
  });
});

// ── Quick Auto-Assign: history ────────────────────────────────────────────────

describe('GET /auto-assign/history', () => {
  const seen = async (user: any) =>
    ((await build().autoAssign.history(user)).assignments as Row[]).map((a) => a.agencyId).sort();

  it('a manager still sees every current assignment', async () => {
    expect(await seen(BOSS)).toEqual(['A-cleo', 'A-closed', 'A-deal', 'A-lee', 'A-olive', 'A-sam', 'A-tom', 'A-xav']);
  });

  it("everybody else sees their own agencies, and a leader their team's", async () => {
    expect(await seen(LEE)).toEqual(['A-lee', 'A-tom']);
    expect(await seen(TOM)).toEqual(['A-tom']);
    expect(await seen(CLEO)).toEqual(['A-cleo']); // not A-deal: on its deal, not its seller
    expect(await seen(SAM)).toEqual(['A-sam']);
    expect(await seen(OLIVE)).toEqual(['A-olive']);
    expect(await seen(XAV)).toEqual(['A-cleo', 'A-closed', 'A-deal', 'A-xav']); // leader of T2, Cleo's team
  });
});

// ── /assignments/employee/:id ─────────────────────────────────────────────────

describe('GET /assignments/employee/:id', () => {
  const read = async (user: any, employeeId: string) => {
    try {
      return ((await build().assignments.byEmployee(user, employeeId)) as Row[]).map((a) => a.agencyId).sort();
    } catch (e) {
      return e instanceof ForbiddenException ? `403 ${e.message}` : String(e);
    }
  };
  const refused = `403 ${NOT_YOUR_SELLER}`;

  it("themselves, or someone on the team they lead; anybody else's is refused", async () => {
    expect(await read(LEE, 'e-lee')).toEqual(['A-lee']);
    expect(await read(LEE, 'e-tom')).toEqual(['A-tom']);
    expect(await read(LEE, 'e-sam')).toBe(refused);
    expect(await read(TOM, 'e-tom')).toEqual(['A-tom']);
    expect(await read(TOM, 'e-lee')).toBe(refused); // a teammate does not see the leader's
    expect(await read(CLEO, 'e-cleo')).toEqual(['A-cleo']);
    expect(await read(CLEO, 'e-xav')).toBe(refused); // filed under T2, but does not lead it
    expect(await read(XAV, 'e-cleo')).toEqual(['A-cleo']); // T2's leader
    expect(await read(SAM, 'e-tom')).toBe(refused);
    expect(await read(OLIVE, 'e-olive')).toEqual(['A-olive']);
    expect(await read(OLIVE, 'e-sam')).toBe(refused);
  });

  it('a manager still reads anybody', async () => {
    expect(await read(BOSS, 'e-xav')).toEqual(['A-closed', 'A-deal', 'A-xav']);
  });

  it('the rule is the shared sight, not a role list', () => {
    expect(sellerInSight({ all: true }, 'anyone')).toBe(true);
    const s = { all: false as const, employeeIds: ['e-lee', 'e-tom'], userIds: [], teamIds: ['T1'], dealLeadIds: [], dealAgencyIds: [] };
    expect(sellerInSight(s, 'e-tom')).toBe(true);
    expect(sellerInSight(s, 'e-sam')).toBe(false);
  });
});

// ── /assignments/history/:agencyId ────────────────────────────────────────────

describe('GET /assignments/history/:agencyId', () => {
  const open = async (user: any, agencyId: string) => {
    try {
      await build().assignments.history(user, agencyId);
      return 'ok';
    } catch (e) {
      return e instanceof ForbiddenException ? `403 ${e.message}` : String(e);
    }
  };

  it('answers exactly where the agency page opens (sight with deals), for every person and agency', async () => {
    for (const [who, user] of Object.entries(PEOPLE)) {
      for (const agencyId of [...ALL_ACTIVE, 'A-closed']) {
        const page = await sightService(world()).canSeeAgency(user, agencyId); // AgencyService.assertAgencyAccess
        expect([who, agencyId, await open(user, agencyId)]).toEqual([who, agencyId, page ? 'ok' : `403 ${NOT_YOUR_AGENCY}`]);
      }
    }
  });

  it('so a deal opens it, a team opens it for its leader only, and nobody else', async () => {
    expect(await open(CLEO, 'A-deal')).toBe('ok');
    expect(await open(CLEO, 'A-xav')).toBe(`403 ${NOT_YOUR_AGENCY}`);
    expect(await open(LEE, 'A-tom')).toBe('ok');
    expect(await open(TOM, 'A-lee')).toBe(`403 ${NOT_YOUR_AGENCY}`);
    expect(await open(OLIVE, 'A-new')).toBe(`403 ${NOT_YOUR_AGENCY}`);
    expect(await open(BOSS, 'A-new')).toBe('ok');
  });
});

// ── /assignments/capacity, and who reaches these routes at all ────────────────

describe('what stays as it was', () => {
  it('the capacity matrix holds per-seller numbers and no agency', async () => {
    const rows = (await build().assignments.capacity()) as Row[];
    expect(rows.find((r) => r.employeeId === 'e-xav')).toMatchObject({ assigned: 3, capacity: 30 });
    for (const r of rows) {
      expect(Object.keys(r).sort()).toEqual(['assigned', 'capacity', 'code', 'employeeId', 'inTraining', 'name', 'pct', 'position', 'remaining', 'status']);
    }
  });

  it('these reads still admit only admin and the closer role at the guard (managers through it)', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AssignmentController)).toEqual(['admin', 'closer']);
    expect(Reflect.getMetadata(ROLES_KEY, AutoAssignController)).toEqual(['admin', 'closer']);
    for (const m of ['history', 'byEmployee', 'capacity'] as const) {
      expect(Reflect.getMetadata(ROLES_KEY, AssignmentController.prototype[m])).toBeUndefined();
    }
    for (const m of ['propose', 'history'] as const) {
      expect(Reflect.getMetadata(ROLES_KEY, AutoAssignController.prototype[m])).toBeUndefined();
    }
  });
});
