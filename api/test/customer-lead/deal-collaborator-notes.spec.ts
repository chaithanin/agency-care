import 'reflect-metadata';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';

/**
 * Somebody who assisted on a deal could open it and then not write a word on it.
 *
 * Reported 2026-10-26: "I can not add comment to a deal, which me and Nick were assisted — as he is
 * not in my team." The dialog opened, every note on the customer was readable in it, the General
 * Note box took the text — and Add answered "You can only edit leads owned by you or your team",
 * losing what had been typed.
 *
 * Two rules disagreed about the same person. A deal names its own people and
 * `DealsService.assertDealAccess` admits all of them — sale, closer, creator, and anyone assigned
 * on the linked lead including its `closerIds`. The customer's record asked a different question
 * entirely: only the lead's `ownerIds` and their team. So the deal let her in and the customer kept
 * her out, and `closerIds` was not read at all on the lead side although the field exists and the
 * app assigns it.
 *
 * Reading and appending now follow the deal. Changing the lead's own fields, or deleting it, still
 * does not.
 */

type Lead = { id: string; ownerIds?: string[]; closerIds?: string[]; teamId?: string | null };
type Deal = { leadId: string; saleId?: string | null; closerId?: string | null; createdById?: string | null; deletedAt?: Date | null };
type Emp = { id: string; userId: string; teamId?: string | null };

function make(opts: { leaders?: { id: string; leaderId: string }[]; leads?: Lead[]; deals?: Deal[]; employees?: Emp[]; records?: { id: string; customerLeadId: string; createdById?: string | null }[] } = {}) {
  const leads = opts.leads ?? [];
  const deals = opts.deals ?? [];
  const emps = opts.employees ?? [];
  const records = opts.records ?? [];
  const created: Record<string, unknown>[] = [];

  const prisma = {
    customerLead: {
      findUnique: async ({ where }: { where: { id: string } }) => leads.find((l) => l.id === where.id) ?? null,
      update: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'l1', ...data }),
    },
    employee: {
      findFirst: async ({ where }: { where: { userId?: string; id?: string } }) => (
        emps.find((e) => (where.userId ? e.userId === where.userId : e.id === where.id)) ?? null
      ),
      findUnique: async ({ where }: { where: { id: string } }) => emps.find((e) => e.id === where.id) ?? null,
      // by id (names), or by team (a team lead's team, common/work-visibility.ts)
      findMany: async ({ where }: { where: { id?: { in: string[] }; teamId?: { in: string[] } } }) => (
        emps.filter((e) => (where.id ? where.id.in.includes(e.id) : !!e.teamId && !!where.teamId?.in.includes(e.teamId)))
      ),
    },
    // u-mate's employee is set as the leader of team-nick only in the test that says so
    team: { findMany: async ({ where }: { where: { leaderId: string } }) => (opts.leaders ?? []).filter((l) => l.leaderId === where.leaderId).map((l) => ({ id: l.id })) },
    booking: {
      findFirst: async ({ where }: { where: { leadId: string; OR: Record<string, string>[] } }) => (
        deals.find((d) => d.leadId === where.leadId && !d.deletedAt && where.OR.some((c) => {
          const [k, v] = Object.entries(c)[0];
          return (d as unknown as Record<string, unknown>)[k] === v;
        })) ?? null
      ),
    },
    customerRecord: {
      findUnique: async ({ where }: { where: { id: string } }) => records.find((r) => r.id === where.id) ?? null,
      findMany: async () => [],
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { id: 'rec-new', ...data };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'rec-1', ...data }),
      groupBy: async () => [],
    },
    user: { findMany: async () => [] },
    appointment: { findMany: async () => [] },
  };

  const service = new CustomerLeadService(
    prisma as never, {} as never, { log: async () => {} } as never, {} as never,
    { emit: () => {} } as never, undefined,
  );
  return { service, created };
}

const sales = (id: string) => ({ id, role: 'sales', activeRole: 'sales' });

describe('the person who assisted on the deal', () => {
  // Taisa: not an owner of the customer, not in Nick's team, but on the deal
  const base = {
    leads: [{ id: 'cust-1', ownerIds: ['emp-nick'], closerIds: [], teamId: 'team-nick' }],
    employees: [
      { id: 'emp-nick', userId: 'u-nick', teamId: 'team-nick' },
      { id: 'emp-taisa', userId: 'u-taisa', teamId: 'team-taisa' },
    ],
  };

  it('can add a note when she is the deal closer', async () => {
    const { service, created } = make({ ...base, deals: [{ leadId: 'cust-1', closerId: 'u-taisa' }] });
    await expect(service.createRecord('cust-1', 'u-taisa', { kind: 'conversation', data: { note: 'hi' } }, sales('u-taisa')))
      .resolves.toBeDefined();
    expect(created[0]).toMatchObject({ customerLeadId: 'cust-1', createdById: 'u-taisa' });
  });

  it('can add a note when she is the deal salesperson', async () => {
    const { service } = make({ ...base, deals: [{ leadId: 'cust-1', saleId: 'u-taisa' }] });
    await expect(service.createRecord('cust-1', 'u-taisa', { kind: 'conversation' }, sales('u-taisa')))
      .resolves.toBeDefined();
  });

  it('can add a note when she created the deal', async () => {
    const { service } = make({ ...base, deals: [{ leadId: 'cust-1', createdById: 'u-taisa' }] });
    await expect(service.createRecord('cust-1', 'u-taisa', { kind: 'conversation' }, sales('u-taisa')))
      .resolves.toBeDefined();
  });

  it('can read the customer and its records, which the deal already showed her', async () => {
    const { service } = make({ ...base, deals: [{ leadId: 'cust-1', closerId: 'u-taisa' }] });
    await expect(service.listRecords('cust-1', undefined, sales('u-taisa'))).resolves.toEqual([]);
    await expect(service.recordCounts('cust-1', sales('u-taisa'))).resolves.toEqual({});
  });

  it('can correct the note she just wrote', async () => {
    const { service } = make({
      ...base,
      deals: [{ leadId: 'cust-1', closerId: 'u-taisa' }],
      records: [{ id: 'rec-1', customerLeadId: 'cust-1', createdById: 'u-taisa' }],
    });
    await expect(service.updateRecord('rec-1', { data: { note: 'fixed' } }, sales('u-taisa'))).resolves.toBeDefined();
  });

  it('still may not edit the customer itself, or delete it', async () => {
    // appending to the record is collaboration; the lead's own fields are not hers to change
    const { service } = make({ ...base, deals: [{ leadId: 'cust-1', closerId: 'u-taisa' }] });
    await expect(service.update('cust-1', { name: 'renamed' }, sales('u-taisa')))
      .rejects.toThrow(/only edit leads owned by you or your team/);
    await expect(service.delete('cust-1', sales('u-taisa')))
      .rejects.toThrow(/only edit leads owned by you or your team/);
  });
});

describe('somebody with no connection at all', () => {
  const outsider = {
    leads: [{ id: 'cust-1', ownerIds: ['emp-nick'], closerIds: [], teamId: 'team-nick' }],
    employees: [
      { id: 'emp-nick', userId: 'u-nick', teamId: 'team-nick' },
      { id: 'emp-x', userId: 'u-x', teamId: 'team-other' },
    ],
  };

  it('is still refused, and told what the rule actually is', async () => {
    const { service } = make({ ...outsider, deals: [{ leadId: 'cust-1', closerId: 'u-someone-else' }] });
    await expect(service.createRecord('cust-1', 'u-x', { kind: 'conversation' }, sales('u-x')))
      .rejects.toThrow(/add you to its deal/);
  });

  it('is not let in by a deleted deal', async () => {
    const { service } = make({ ...outsider, deals: [{ leadId: 'cust-1', closerId: 'u-x', deletedAt: new Date() }] });
    await expect(service.createRecord('cust-1', 'u-x', { kind: 'conversation' }, sales('u-x')))
      .rejects.toThrow(/add you to its deal/);
  });

  it('is not let in by a deal belonging to a different customer', async () => {
    const { service } = make({ ...outsider, deals: [{ leadId: 'cust-2', closerId: 'u-x' }] });
    await expect(service.createRecord('cust-1', 'u-x', { kind: 'conversation' }, sales('u-x')))
      .rejects.toThrow(/add you to its deal/);
  });

  it('cannot edit a note somebody else wrote', async () => {
    const { service } = make({
      ...outsider,
      records: [{ id: 'rec-1', customerLeadId: 'cust-1', createdById: 'u-nick' }],
    });
    await expect(service.updateRecord('rec-1', { data: { note: 'tampered' } }, sales('u-x'))).rejects.toThrow();
  });
});

describe('the lead\'s own closer, who was ignored entirely', () => {
  // `closerIds` exists on the lead and the app assigns it; the edit rule read only `ownerIds`
  const assigned = {
    leads: [{ id: 'cust-1', ownerIds: ['emp-nick'], closerIds: ['emp-anna'], teamId: 'team-nick' }],
    employees: [
      { id: 'emp-nick', userId: 'u-nick', teamId: 'team-nick' },
      { id: 'emp-anna', userId: 'u-anna', teamId: 'team-anna' },
    ],
  };

  it('can add a note, with no deal involved at all', async () => {
    const { service } = make(assigned);
    await expect(service.createRecord('cust-1', 'u-anna', { kind: 'conversation' }, sales('u-anna')))
      .resolves.toBeDefined();
  });

  it('and can edit the customer, because being assigned to it is what that rule is for', async () => {
    const { service } = make(assigned);
    await expect(service.update('cust-1', { note: 'x' }, sales('u-anna'))).resolves.toBeDefined();
  });
});

describe('the rules that did not change', () => {
  const own = {
    leads: [{ id: 'cust-1', ownerIds: ['emp-nick'], closerIds: [], teamId: 'team-nick' }],
    employees: [
      { id: 'emp-nick', userId: 'u-nick', teamId: 'team-nick' },
      { id: 'emp-mate', userId: 'u-mate', teamId: 'team-nick' },
    ],
  };

  it('the owner can still do everything', async () => {
    const { service } = make(own);
    await expect(service.createRecord('cust-1', 'u-nick', { kind: 'conversation' }, sales('u-nick'))).resolves.toBeDefined();
    await expect(service.update('cust-1', { note: 'x' }, sales('u-nick'))).resolves.toBeDefined();
  });

  // Owner, 2026-12-10: "only team leaders keep team access" — an ordinary teammate no longer sees
  // a colleague's customer; the team lead (closer) still does.
  it('a teammate no longer may, unless they lead the team', async () => {
    const { service } = make(own);
    await expect(service.update('cust-1', { note: 'x' }, sales('u-mate'))).rejects.toThrow(/owned by you or your team/);
    const led = make({ ...own, leaders: [{ id: 'team-nick', leaderId: 'emp-mate' }] }).service;
    await expect(led.update('cust-1', { note: 'x' }, sales('u-mate'))).resolves.toBeDefined();
  });

  it('a manager is never asked any of this', async () => {
    const { service } = make(own);
    const mgr = { id: 'u-mgr', role: 'manager', activeRole: 'sales' };
    await expect(service.createRecord('cust-1', 'u-mgr', { kind: 'conversation' }, mgr)).resolves.toBeDefined();
  });

  it('an internal caller with no user is never asked either', async () => {
    const { service } = make(own);
    await expect(service.createRecord('cust-1', 'system', { kind: 'conversation' })).resolves.toBeDefined();
  });
});
