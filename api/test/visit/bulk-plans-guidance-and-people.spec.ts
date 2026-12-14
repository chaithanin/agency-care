import { ForbiddenException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { MAX_GUIDANCE, coVisitorIds, planGuidance } from '../../src/visit/plan-spread.rules';
import { MAX_ATTENDEES } from '../../src/visit/visit-attendees.rules';
import { VisitService } from '../../src/visit/visit.service';

/**
 * Create Visit Plans on the Agencies page (owner, 2026-12-12): "how many agency visit per day",
 * "add sapce to add comments to guide the seller to tallk about something when we visit them",
 * "the type of activities, visit agency office, or call agency , or text agency", "attached files",
 * and "add another seller or user to here so both of them get this plan".
 *
 * The per-day layout and the call-or-text choice already existed (plan-spread.spec.ts). What is new
 * on the server: the guidance on every plan, the people going along as ATTENDEES of each plan (one
 * visit in two people's lists, never two visits), the created plans' ids for the files, and the
 * same "whose plans may you make" rule as a single plan.
 */

type AnyRow = Record<string, any>;

function makeSvc(opts: { existing?: AnyRow[]; staff?: string[]; scope?: { me: string; ids: string[] } | null } = {}) {
  const created: AnyRow[] = [];
  const attendees: AnyRow[] = [];
  const emitted: AnyRow[] = [];
  const transactions: number[] = [];
  const prisma = {
    employee: {
      findUnique: async () => ({ name: 'Taisa' }),
      findMany: async ({ where }: any) => (where.id.in as string[]).filter((id) => (opts.staff ?? ['emp2', 'emp3']).includes(id)).map((id) => ({ id })),
    },
    staffSchedule: { findMany: async () => [] },
    visitPlan: {
      findMany: async () => (opts.existing ?? []).map((x) => ({ agencyId: x.agencyId, planDate: new Date(`${x.day}T00:00:00.000Z`) })),
      createMany: async (a: { data: AnyRow[] }) => { created.push(...a.data); return { count: a.data.length }; },
    },
    visitAttendee: {
      createMany: async (a: { data: AnyRow[] }) => { attendees.push(...a.data); return { count: a.data.length }; },
    },
    $transaction: async (ops: Promise<unknown>[]) => { transactions.push(ops.length); return Promise.all(ops); },
    auditLog: { create: async () => ({}) },
  };
  const svc = new VisitService(prisma as never, { get: () => undefined } as never, {} as never, { emitChange: (_k: string, p: AnyRow) => emitted.push(p) } as never);
  (svc as unknown as { checkPendingReports: () => Promise<null> }).checkPendingReports = async () => null;
  // whose plans this person may make has its own tests (self-scope.spec.ts); here it is a given
  (svc as unknown as { visitScope: () => Promise<unknown> }).visitScope = async () => (opts.scope === undefined ? null : opts.scope);
  return { svc, created, attendees, emitted, transactions };
}

const items = [
  { agencyId: 'a1', planDate: '2026-12-15', workflowTemplate: 'routine_visit' },
  { agencyId: 'a2', planDate: '2026-12-15', workflowTemplate: 'routine_visit' },
  { agencyId: 'a3', planDate: '2026-12-16', workflowTemplate: 'routine_visit' },
];
const SELLER = { id: 'u-taisa', role: 'sales', employeeId: 'emp1' } as never;

describe('guidance for the seller', () => {
  it('is kept on every plan as its task details, not as the content the seller edits', async () => {
    const { svc, created } = makeSvc();
    await svc.bulkCreate({ employeeId: 'emp1', items, requestDetails: '  Ask about the new price list  ' } as never, 'u1');
    expect(created.map((c) => c.requestDetails)).toEqual(['Ask about the new price list', 'Ask about the new price list', 'Ask about the new price list']);
    expect(created.every((c) => c.note === undefined)).toBe(true);
  });

  it('blank guidance leaves the field alone', async () => {
    const { svc, created } = makeSvc();
    await svc.bulkCreate({ employeeId: 'emp1', items, requestDetails: '   ' } as never, 'u1');
    expect(created.every((c) => !('requestDetails' in c))).toBe(true);
  });

  it('the rule: trimmed, capped, and nothing for something that is not text', () => {
    expect(planGuidance(' talk about Phase 2 ')).toBe('talk about Phase 2');
    expect(planGuidance('x'.repeat(MAX_GUIDANCE + 10))).toHaveLength(MAX_GUIDANCE);
    expect(planGuidance(42)).toBeUndefined();
    expect(planGuidance('')).toBeUndefined();
  });
});

describe('another seller on the same plans', () => {
  it('is added to EVERY plan as an attendee - one visit in two lists, not two visits', async () => {
    const { svc, created, attendees, transactions } = makeSvc();
    const res: AnyRow = await svc.bulkCreate({ employeeId: 'emp1', items, attendeeIds: ['emp2'] } as never, 'u1');
    expect(created).toHaveLength(3);                       // three plans, not six
    expect(attendees).toHaveLength(3);
    expect(attendees.map((a) => a.visitPlanId)).toEqual(res.planIds);
    expect(attendees.every((a) => a.employeeId === 'emp2' && a.addedById === 'u1')).toBe(true);
    expect(transactions).toEqual([2]);                     // plans and attendees together
  });

  it('two people going along: each on each plan', async () => {
    const { svc, attendees } = makeSvc();
    await svc.bulkCreate({ employeeId: 'emp1', items, attendeeIds: ['emp2', 'emp3'] } as never, 'u1');
    expect(attendees).toHaveLength(6);
  });

  it('both people are told their list changed', async () => {
    const { svc, emitted } = makeSvc();
    await svc.bulkCreate({ employeeId: 'emp1', items, attendeeIds: ['emp2'] } as never, 'u1');
    expect(emitted).toEqual(expect.arrayContaining([{ employeeId: 'emp1' }, { employeeId: 'emp2' }]));
  });

  it('the seller of the plans is not added as their own attendee', async () => {
    const { svc, attendees, transactions } = makeSvc();
    await svc.bulkCreate({ employeeId: 'emp1', items, attendeeIds: ['emp1'] } as never, 'u1');
    expect(attendees).toHaveLength(0);
    expect(transactions).toEqual([]);
  });

  it('somebody who is not on the staff list fails the request before anything is written', async () => {
    const { svc, created, attendees } = makeSvc({ staff: ['emp2'] });
    await expect(svc.bulkCreate({ employeeId: 'emp1', items, attendeeIds: ['emp2', 'ghost'] } as never, 'u1')).rejects.toThrow(/not on the staff list/);
    expect(created).toHaveLength(0);
    expect(attendees).toHaveLength(0);
  });

  it('plans that already exist are skipped, and so is adding people to them', async () => {
    const { svc, created, attendees } = makeSvc({ existing: [{ agencyId: 'a1', day: '2026-12-15' }] });
    const res: AnyRow = await svc.bulkCreate({ employeeId: 'emp1', items, attendeeIds: ['emp2'] } as never, 'u1');
    expect(created.map((c) => c.agencyId)).toEqual(['a2', 'a3']);
    expect(attendees).toHaveLength(2);
    expect(res).toMatchObject({ created: 2, skippedExisting: 1 });
  });

  it('the rule: blanks, repeats and the owner dropped; not a list is a problem; too many is refused', () => {
    expect(coVisitorIds(['emp2', '', 'emp2', 'emp1', 'emp3'], 'emp1')).toEqual({ ids: ['emp2', 'emp3'], problem: null });
    expect(coVisitorIds(undefined, 'emp1')).toEqual({ ids: [], problem: null });
    expect(coVisitorIds('emp2', 'emp1').problem).toMatch(/list/);
    const many = Array.from({ length: MAX_ATTENDEES + 1 }, (_, i) => `e${i}`);
    expect(coVisitorIds(many, 'emp1').problem).toMatch(/Up to/);
  });
});

describe('the plans are named back, for the files', () => {
  it('one id per plan created, in the order of the rows, and stored as the plan id', async () => {
    const { svc, created } = makeSvc();
    const res: AnyRow = await svc.bulkCreate({ employeeId: 'emp1', items } as never, 'u1');
    expect(res.planIds).toHaveLength(3);
    expect(created.map((c) => c.id)).toEqual(res.planIds);
    expect(new Set(res.planIds).size).toBe(3);
  });

  it('nothing created is no ids', async () => {
    const { svc } = makeSvc({ existing: items.map((i) => ({ agencyId: i.agencyId, day: i.planDate })) });
    const res: AnyRow = await svc.bulkCreate({ employeeId: 'emp1', items } as never, 'u1');
    expect(res.planIds).toEqual([]);
  });
});

describe('whose plans may be made this way - the same as one plan', () => {
  it('a seller plans for themselves', async () => {
    const { svc, created } = makeSvc({ scope: { me: 'emp1', ids: ['emp1'] } });
    await svc.bulkCreate({ employeeId: 'emp1', items } as never, 'u-taisa', 'Taisa', SELLER);
    expect(created).toHaveLength(3);
  });

  it('a seller cannot plan for somebody else, and is told so rather than quietly re-pointed', async () => {
    const { svc, created } = makeSvc({ scope: { me: 'emp1', ids: ['emp1'] } });
    await expect(svc.bulkCreate({ employeeId: 'emp9', items } as never, 'u-taisa', 'Taisa', SELLER)).rejects.toBeInstanceOf(ForbiddenException);
    expect(created).toHaveLength(0);
  });

  it('a team leader plans for the team', async () => {
    const { svc, created } = makeSvc({ scope: { me: 'emp1', ids: ['emp1', 'emp9'] } });
    await svc.bulkCreate({ employeeId: 'emp9', items } as never, 'u-taisa', 'Taisa', SELLER);
    expect(created).toHaveLength(3);
  });

  it('the preview asks the same question - nobody reads the days off of a person they cannot plan for', async () => {
    const { svc } = makeSvc({ scope: { me: 'emp1', ids: ['emp1'] } });
    await expect(svc.previewSpread({ employeeId: 'emp9', startDate: '2026-12-15', perDay: 3, agencyIds: ['a1'] }, SELLER)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.previewSpread({ employeeId: 'emp1', startDate: '2026-12-15', perDay: 3, agencyIds: ['a1'] }, SELLER)).resolves.toMatchObject({ total: 1 });
  });

  it('management is not limited', async () => {
    const { svc, created } = makeSvc({ scope: null });
    await svc.bulkCreate({ employeeId: 'emp9', items } as never, 'u-nina', 'Nina', { id: 'u-nina', role: 'manager' } as never);
    expect(created).toHaveLength(3);
  });

  it('the routes are open to sales, and hand the person to the service', () => {
    const CTRL = readFileSync(join(__dirname, '..', '..', 'src', 'visit', 'visit.controller.ts'), 'utf8');
    for (const route of ["@Post('plans/bulk/preview')", "@Post('plans/bulk')"]) {
      const i = CTRL.indexOf(route);
      expect(CTRL.slice(i - 50, i)).toContain("@Roles('admin', 'closer', 'sales')");
    }
    expect(CTRL).toContain('this.service.previewSpread(dto, user)');
    expect(CTRL).toContain('this.service.bulkCreate(dto, user.id, user.name, user)');
  });
});
