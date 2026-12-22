import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { matches, table, type Row } from '../management/where';
import { AssignmentService } from '../../src/assignment/assignment.service';
import { AssignmentController } from '../../src/assignment/assignment.controller';
import { AutoAssignService } from '../../src/autoassign/autoassign.service';
import { AutoAssignController } from '../../src/autoassign/autoassign.controller';
import {
  ASSIGN_SELF, ASSIGN_TAKEN, BULK_MANAGERS_ONLY, UNASSIGN_NOT_YOURS,
  agenciesRefused, agencyAssignable, assigneeRefusal, managesAssignments,
} from '../../src/assignment/assignment.rules';

/**
 * Who may hand an agency to whom (owner, 2026-12-11: "fix it as proposed").
 *
 * Being given an agency puts it in your sight, so `POST /assignments` took any agency and any person:
 * anybody allowed to assign could give themselves any agency in the company. For anyone who is not a
 * manager (manager, admin or super_admin on either role) it now takes an agency that is theirs to
 * change, or one with no seller yet; never themselves; only an active seller. Unassigning takes an
 * agency that is theirs; bulk is managers only; auto-assign keeps the same rules.
 *
 * One small company, read through the REAL sight filters (test/management/where.ts runs a Prisma
 * `where` against rows):
 *
 *   Lee    closer role, leader of team T1 (Team.leaderId)   Tom    closer role, member of T1, not its leader
 *   Sam    sales role - may not assign at all               Cleo   closer role, on a deal at A-deal only
 *   Olive  sales role, Online Sale by position              Boss   manager
 *   Xavier everybody else's seller                          Gone   left the company    Sue  Agency Support
 */

const BOSS = { id: 'u-boss', role: 'manager', activeRole: 'manager', name: 'Boss' } as any;
const ADMIN = { id: 'u-admin', role: 'admin', activeRole: 'admin', name: 'Admin' } as any;
const LEE = { id: 'u-lee', role: 'closer', activeRole: 'closer', employeeId: 'e-lee', name: 'Lee' } as any;
const TOM = { id: 'u-tom', role: 'closer', activeRole: 'closer', employeeId: 'e-tom', name: 'Tom' } as any;
const SAM = { id: 'u-sam', role: 'sales', activeRole: 'sales', employeeId: 'e-sam', name: 'Sam' } as any;
const CLEO = { id: 'u-cleo', role: 'closer', activeRole: 'closer', employeeId: 'e-cleo', name: 'Cleo' } as any;
// no employeeId on the token: found by Employee.userId, as the shared resolver does
const OLIVE = { id: 'u-olive', role: 'sales', activeRole: 'sales', name: 'Olive' } as any;

const emp = (id: string, name: string, teamId: string | null, position = 'sales', isActive = true) =>
  ({ id, userId: `u-${id.slice(2)}`, name, teamId, position, isActive });

function world() {
  const assignment = (agencyId: string, employeeId: string, isActive = true) => ({ agencyId, employeeId, isActive });
  const agencyAssignment = [
    assignment('A-lee', 'e-lee'), assignment('A-tom', 'e-tom'), assignment('A-sam', 'e-sam'),
    assignment('A-cleo', 'e-cleo'), assignment('A-xav', 'e-xav'), assignment('A-deal', 'e-xav'),
    assignment('A-old', 'e-sam', false), // its only seller was taken off: nobody looks after it
  ];
  const agencyIds = ['A-lee', 'A-tom', 'A-sam', 'A-cleo', 'A-xav', 'A-deal', 'A-old', 'A-new'];
  const rows: Record<string, Row[]> = {
    employee: [
      emp('e-lee', 'Lee', 'T1', 'closer'), emp('e-tom', 'Tom', 'T1', 'closer'), emp('e-sam', 'Sam', null),
      emp('e-cleo', 'Cleo', 'T2', 'closer'), emp('e-olive', 'Olive', null, 'online_sale'), emp('e-xav', 'Xavier', 'T2'),
      emp('e-gone', 'Gone', null, 'sales', false), emp('e-sue', 'Sue', null, 'agency_support'),
    ],
    team: [
      { id: 'T1', leaderId: 'e-lee', isActive: true },
      { id: 'T2', leaderId: 'e-xav', isActive: true }, // Cleo is filed under T2 but does not lead it
    ],
    agencyAssignment,
    // `assignments` is the same objects, so the relation filter sees what the table holds
    agency: agencyIds.map((id) => ({ id, name: id, assignments: agencyAssignment.filter((a) => a.agencyId === id) })),
    // Cleo closes a deal at A-deal: it opens the agency to Cleo, it does not make it Cleo's to change
    booking: [{ id: 'B-1', saleId: 'u-xav', closerId: 'u-cleo', createdById: 'u-xav', agencyId: 'A-deal', leadId: null, deletedAt: null }],
  };
  const db: Record<string, any> = {};
  for (const [name, list] of Object.entries(rows)) {
    const t = table(list);
    db[name] = { ...t, findUnique: t.findFirst };
  }
  db.agencyAssignment.upsert = jest.fn(async (a: Row) => a.create);
  db.agencyAssignment.updateMany = jest.fn(async (a: Row) => ({ count: rows.agencyAssignment.filter((r) => matches(r, a.where)).length }));
  db.agencyAssignment.createMany = jest.fn(async () => ({ count: 0 }));
  db.agency.update = jest.fn(async () => ({}));
  db.customerLead = { updateMany: jest.fn(async () => ({ count: 0 })) };
  // main and co-seller changes are written in one transaction (2026-12-22); the fake runs it on itself
  db.$transaction = jest.fn(async (fn: any) => (typeof fn === 'function' ? fn(db) : Promise.all(fn)));
  return db as any;
}

function build() {
  const db = world();
  const onboarding = { onSellerAssigned: jest.fn(async () => undefined), onSellersAssigned: jest.fn(async () => undefined) };
  const audit = { log: jest.fn(async () => undefined) };
  const service = new AssignmentService(db, onboarding as any, audit as any);
  const auto = new AutoAssignService(db);
  return { db, assignments: new AssignmentController(service), autoAssign: new AutoAssignController(auto) };
}

/** Run a call and say how it ended: 'ok', or the refusal's status and message. */
async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return 'ok';
  } catch (e) {
    const status = e instanceof ForbiddenException ? 403 : e instanceof BadRequestException ? 400 : e instanceof NotFoundException ? 404 : 500;
    return `${status} ${(e as Error).message}`;
  }
}

// ── the rules, as pure functions ──────────────────────────────────────────────

describe('assignment.rules', () => {
  it('managers are manager, admin or super_admin on either role - the deals board test', () => {
    expect(managesAssignments(BOSS)).toBe(true);
    expect(managesAssignments(ADMIN)).toBe(true);
    expect(managesAssignments({ role: 'super_admin' })).toBe(true);
    expect(managesAssignments({ role: 'sales', activeRole: 'manager' })).toBe(true);
    expect(managesAssignments(LEE)).toBe(false); // the closer role alone is not
    expect(managesAssignments(OLIVE)).toBe(false);
    expect(managesAssignments(null)).toBe(false);
  });

  it('an assignee: themselves is not allowed (403); gone or not a seller is a bad request (400)', () => {
    const me = { userId: 'u-lee', employeeId: 'e-lee' };
    const p = (x: Partial<{ id: string; userId: string | null; isActive: boolean; position: string | null }>) =>
      ({ id: 'e-x', userId: 'u-x', name: 'Xavier', isActive: true, position: 'sales', ...x });
    expect(assigneeRefusal(null, me)).toBeInstanceOf(NotFoundException);
    expect(assigneeRefusal(p({ id: 'e-lee' }), me)).toBeInstanceOf(ForbiddenException);
    // the same person, found by their login when the token carried no employee id
    expect(assigneeRefusal(p({ userId: 'u-lee' }), { userId: 'u-lee', employeeId: null })).toBeInstanceOf(ForbiddenException);
    expect(assigneeRefusal(p({ isActive: false }), me)?.message).toBe('Xavier is not an active employee, so no agency can be assigned to them.');
    expect(assigneeRefusal(p({ position: 'agency_support' }), me)?.message)
      .toBe('Xavier is not a seller (Sales, Closer or Online Sale), so no agency can be assigned to them.');
    expect(assigneeRefusal(p({ position: null }), me)).toBeInstanceOf(BadRequestException);
    for (const position of ['sales', 'closer', 'online_sale']) expect(assigneeRefusal(p({ position }), me)).toBeNull();
  });

  it('an agency: theirs to change, or nobody looks after it yet', () => {
    expect(agencyAssignable({ inSight: true, hasSeller: true })).toBe(true);
    expect(agencyAssignable({ inSight: true, hasSeller: false })).toBe(true);
    expect(agencyAssignable({ inSight: false, hasSeller: false })).toBe(true);
    expect(agencyAssignable({ inSight: false, hasSeller: true })).toBe(false);
  });

  it('several refused at once names the first five', () => {
    const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    expect(agenciesRefused('assign', names, 9))
      .toBe('7 of these 9 agencies already have a seller and are not yours (A, B, C, D, E and 2 more), so nothing was assigned. Ask a manager.');
    expect(agenciesRefused('unassign', ['A'], 3)).toBe('1 of these agencies are not yours (A), so nothing was changed. Ask a manager.');
  });
});

// ── POST /assignments ─────────────────────────────────────────────────────────

describe('POST /assignments', () => {
  const assign = (user: any, agencyId: string, employeeId: string) => {
    const t = build();
    return { t, result: outcome(() => t.assignments.assign(user, { agencyId, employeeId })) };
  };
  const expectOk = async (user: any, agencyId: string, employeeId: string) => {
    const { t, result } = assign(user, agencyId, employeeId);
    expect(await result).toBe('ok');
    expect(t.db.agencyAssignment.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { agencyId_employeeId: { agencyId, employeeId } },
    }));
  };
  const expectRefused = async (user: any, agencyId: string, employeeId: string, said: string) => {
    const { t, result } = assign(user, agencyId, employeeId);
    expect(await result).toBe(said);
    expect(t.db.agencyAssignment.upsert).not.toHaveBeenCalled(); // refused before anything is written
  };

  it('a plain seller still may not assign at all', async () => {
    await expectRefused(SAM, 'A-sam', 'e-tom', '403 Only Online Sale, Closer or an administrator can assign an agency to a salesperson');
  });

  it("a team leader: their own and their team's agencies, and agencies with no seller", async () => {
    await expectOk(LEE, 'A-lee', 'e-tom');
    await expectOk(LEE, 'A-tom', 'e-sam'); // a teammate's
    await expectOk(LEE, 'A-new', 'e-tom'); // nobody has ever looked after it
    await expectOk(LEE, 'A-old', 'e-tom'); // its only seller was taken off
    await expectRefused(LEE, 'A-xav', 'e-tom', `403 ${ASSIGN_TAKEN}`); // another team's
  });

  it("a teammate: their own, not the leader's or another teammate's", async () => {
    await expectOk(TOM, 'A-tom', 'e-sam');
    await expectRefused(TOM, 'A-lee', 'e-sam', `403 ${ASSIGN_TAKEN}`);
  });

  it('the closer role: being on a deal at an agency does not make it theirs to give away', async () => {
    await expectOk(CLEO, 'A-cleo', 'e-sam');
    await expectRefused(CLEO, 'A-deal', 'e-sam', `403 ${ASSIGN_TAKEN}`);
    await expectRefused(CLEO, 'A-sam', 'e-tom', `403 ${ASSIGN_TAKEN}`);
  });

  it('Online Sale hands a new agency to a seller, and nothing that already has one', async () => {
    await expectOk(OLIVE, 'A-new', 'e-sam');
    await expectOk(OLIVE, 'A-old', 'e-xav');
    await expectRefused(OLIVE, 'A-xav', 'e-sam', `403 ${ASSIGN_TAKEN}`);
  });

  it('nobody but a manager assigns an agency to themselves', async () => {
    await expectRefused(LEE, 'A-lee', 'e-lee', `403 ${ASSIGN_SELF}`);
    await expectRefused(LEE, 'A-new', 'e-lee', `403 ${ASSIGN_SELF}`);
    await expectRefused(CLEO, 'A-new', 'e-cleo', `403 ${ASSIGN_SELF}`);
    await expectRefused(OLIVE, 'A-new', 'e-olive', `403 ${ASSIGN_SELF}`); // found by their login
  });

  it('only to an active seller - Sales, Closer or Online Sale', async () => {
    await expectRefused(OLIVE, 'A-new', 'e-gone', '400 Gone is not an active employee, so no agency can be assigned to them.');
    await expectRefused(OLIVE, 'A-new', 'e-sue', '400 Sue is not a seller (Sales, Closer or Online Sale), so no agency can be assigned to them.');
    await expectRefused(OLIVE, 'A-new', 'e-nobody', '404 Employee not found');
    await expectOk(LEE, 'A-new', 'e-olive'); // Online Sale is a seller too
    await expectOk(LEE, 'A-new', 'e-cleo');
  });

  it('a manager is unchanged: any agency, to anybody', async () => {
    await expectOk(BOSS, 'A-xav', 'e-sue');
    await expectOk(BOSS, 'A-deal', 'e-gone');
    await expectOk(ADMIN, 'A-lee', 'e-tom');
  });
});

// ── DELETE /assignments ───────────────────────────────────────────────────────

describe('DELETE /assignments', () => {
  const unassign = async (user: any, agencyId: string, employeeId: string) => {
    const t = build();
    const said = await outcome(() => t.assignments.unassign(user, { agencyId, employeeId }));
    return { said, wrote: t.db.agencyAssignment.updateMany.mock.calls.length > 0 };
  };

  it("a team leader takes sellers off their own and their team's agencies", async () => {
    expect(await unassign(LEE, 'A-tom', 'e-tom')).toEqual({ said: 'ok', wrote: true });
    expect(await unassign(LEE, 'A-lee', 'e-lee')).toEqual({ said: 'ok', wrote: true });
    expect(await unassign(LEE, 'A-xav', 'e-xav')).toEqual({ said: `403 ${UNASSIGN_NOT_YOURS}`, wrote: false });
  });

  it("a teammate, the closer role and Online Sale only off agencies that are theirs", async () => {
    expect(await unassign(TOM, 'A-tom', 'e-tom')).toEqual({ said: 'ok', wrote: true });
    expect(await unassign(TOM, 'A-lee', 'e-lee')).toEqual({ said: `403 ${UNASSIGN_NOT_YOURS}`, wrote: false });
    expect(await unassign(CLEO, 'A-deal', 'e-xav')).toEqual({ said: `403 ${UNASSIGN_NOT_YOURS}`, wrote: false });
    expect(await unassign(OLIVE, 'A-xav', 'e-xav')).toEqual({ said: `403 ${UNASSIGN_NOT_YOURS}`, wrote: false });
  });

  it('a plain seller still may not; a manager still may', async () => {
    expect((await unassign(SAM, 'A-sam', 'e-sam')).said).toMatch(/^403 Only Online Sale/);
    expect(await unassign(BOSS, 'A-xav', 'e-xav')).toEqual({ said: 'ok', wrote: true });
  });
});

// ── POST /assignments/bulk ────────────────────────────────────────────────────

describe('POST /assignments/bulk', () => {
  const bulk = async (user: any) => {
    const t = build();
    const said = await outcome(() => t.assignments.bulkAssign(user, { items: [{ agencyId: 'A-xav', employeeId: 'e-tom' }] }));
    return { said, wrote: t.db.agencyAssignment.upsert.mock.calls.length + t.db.customerLead.updateMany.mock.calls.length > 0 };
  };

  it('managers only: it also rewrites the seller of every customer at those agencies', async () => {
    for (const who of [LEE, TOM, CLEO, OLIVE, SAM]) {
      expect(await bulk(who)).toEqual({ said: `403 ${BULK_MANAGERS_ONLY}`, wrote: false });
    }
    for (const who of [BOSS, ADMIN, { id: 'u-x', role: 'super_admin', activeRole: 'super_admin' }]) {
      expect(await bulk(who)).toEqual({ said: 'ok', wrote: true });
    }
  });
});

// ── /auto-assign/apply and /auto-assign/set-exact ─────────────────────────────

describe('auto-assign: the closer role reaches it, so the same rules hold', () => {
  const apply = async (user: any, pairs: [string, string][]) => {
    const t = build();
    const said = await outcome(() => t.autoAssign.apply(user, { assignments: pairs.map(([agencyId, employeeId]) => ({ agencyId, employeeId })) }));
    return { said, wrote: t.db.agencyAssignment.updateMany.mock.calls.length > 0 };
  };
  const setExact = async (user: any, employeeId: string, agencyIds: string[]) => {
    const t = build();
    const said = await outcome(() => t.autoAssign.setExact(user, { employeeId, agencyIds }));
    return { said, wrote: t.db.agencyAssignment.updateMany.mock.calls.length > 0 };
  };

  it('apply: agencies that are theirs or have no seller go through', async () => {
    expect(await apply(CLEO, [['A-cleo', 'e-sam'], ['A-new', 'e-tom']])).toEqual({ said: 'ok', wrote: true });
    expect(await apply(LEE, [['A-tom', 'e-sam'], ['A-old', 'e-tom']])).toEqual({ said: 'ok', wrote: true });
  });

  it('apply: one agency that is not theirs refuses the whole proposal, naming it', async () => {
    expect(await apply(CLEO, [['A-cleo', 'e-sam'], ['A-xav', 'e-sam'], ['A-deal', 'e-sam']])).toEqual({
      said: `403 ${agenciesRefused('assign', ['A-xav', 'A-deal'], 3)}`, wrote: false,
    });
  });

  it('apply: never to themselves, only to active sellers', async () => {
    expect(await apply(CLEO, [['A-new', 'e-cleo']])).toEqual({ said: `403 ${ASSIGN_SELF}`, wrote: false });
    expect((await apply(LEE, [['A-new', 'e-sue']])).said).toMatch(/^400 Sue is not a seller/);
  });

  it('set-exact: the agencies the person loses must be theirs to change too', async () => {
    expect(await setExact(LEE, 'e-tom', ['A-new'])).toEqual({ said: 'ok', wrote: true }); // Tom's A-tom is Lee's team's
    expect(await setExact(CLEO, 'e-sam', ['A-cleo'])).toEqual({ said: `403 ${UNASSIGN_NOT_YOURS}`, wrote: false }); // Sam's A-sam
    expect(await setExact(CLEO, 'e-tom', ['A-xav'])).toEqual({ said: `403 ${ASSIGN_TAKEN}`, wrote: false });
    expect(await setExact(CLEO, 'e-cleo', [])).toEqual({ said: `403 ${ASSIGN_SELF}`, wrote: false });
  });

  it('a manager is unchanged', async () => {
    expect(await apply(BOSS, [['A-xav', 'e-sue'], ['A-deal', 'e-gone']])).toEqual({ said: 'ok', wrote: true });
    expect(await setExact(BOSS, 'e-sam', ['A-xav'])).toEqual({ said: 'ok', wrote: true });
  });
});
