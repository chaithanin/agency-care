import 'reflect-metadata';
import {
  CustomerSightService, agencySightWhere, leadInSight, leadSightWhere, type Sight,
} from '../../src/common/customer-sight';
import { WorkVisibilityService } from '../../src/common/work-visibility';

/**
 * Owner, 2026-12-10: "every seller can only see this customer and agency list, only if we add him to
 * deals he can see and join activities". Answers the same day: only team leaders keep team access;
 * agency profiles are the seller's own; Online Sale sees everybody only on Online Leads.
 */

const seller: Sight = {
  all: false, employeeIds: ['e-me'], userIds: ['u-me'], teamIds: [], dealLeadIds: ['L-deal'], dealAgencyIds: ['A-deal'],
};

describe('which customers a seller sees', () => {
  it('a manager has no limit', () => {
    expect(leadSightWhere({ all: true })).toBeNull();
    expect(leadInSight({ all: true }, { id: 'x' })).toBe(true);
  });

  it('their own, as seller or closer', () => {
    expect(leadInSight(seller, { id: 'L1', ownerIds: ['e-me'] })).toBe(true);
    expect(leadInSight(seller, { id: 'L2', closerIds: ['e-me'] })).toBe(true);
    // a few old rows keep the closer's User id
    expect(leadInSight(seller, { id: 'L3', closerIds: ['u-me'] })).toBe(true);
  });

  it("a teammate's is NOT theirs any more — the team is the lead's alone", () => {
    expect(leadInSight(seller, { id: 'L4', ownerIds: ['e-mate'], teamId: 't1' })).toBe(false);
  });

  it('the customer of a deal they were added to', () => {
    expect(leadInSight(seller, { id: 'L-deal', ownerIds: ['e-other'] })).toBe(true);
  });

  it('the where says the same', () => {
    const w = leadSightWhere(seller) as { OR: unknown[] };
    expect(w.OR).toEqual([
      { ownerIds: { hasSome: ['e-me'] } },
      { closerIds: { hasSome: ['e-me', 'u-me'] } },
      { id: { in: ['L-deal'] } },
    ]);
  });

  it('a team lead sees the team, by its members and by the team on the customer', () => {
    const lead: Sight = { ...seller, employeeIds: ['e-me', 'e-mate'], teamIds: ['t1'] };
    expect(leadInSight(lead, { id: 'L4', ownerIds: ['e-mate'] })).toBe(true);
    expect(leadInSight(lead, { id: 'L5', teamId: 't1' })).toBe(true);
    expect((leadSightWhere(lead) as { OR: unknown[] }).OR).toContainEqual({ teamId: { in: ['t1'] } });
  });
});

describe('which agencies a seller sees', () => {
  it('a manager has no limit', () => expect(agencySightWhere({ all: true })).toBeNull());

  it('those assigned to them, and those of their deals', () => {
    expect(agencySightWhere(seller)).toEqual({ OR: [
      { assignments: { some: { isActive: true, employeeId: { in: ['e-me'] } } } },
      { id: { in: ['A-deal'] } },
    ] });
  });

  it('nobody to match matches nothing, never everything', () => {
    expect(agencySightWhere({ ...seller, employeeIds: [], dealAgencyIds: [] })).toEqual({ id: { in: [] } });
  });
});

describe('CustomerSightService.sightFor', () => {
  function make(o: { emp?: { id: string; teamId?: string | null; position?: string | null } | null; deals?: { leadId: string | null; agencyId: string | null }[]; leads?: string[]; agencies?: string[] }) {
    const calls: unknown[] = [];
    const prisma = {
      employee: {
        findFirst: async () => o.emp ?? null,
        findUnique: async () => (o.emp ? { ...o.emp } : null),
        findMany: async () => [{ id: 'e-me', userId: 'u-me' }, { id: 'e-mate', userId: 'u-mate' }],
      },
      // the teams this employee is set as the leader of
      team: { findMany: async () => (o.leads ?? []).map((id) => ({ id })) },
      booking: { findMany: async (args: unknown) => { calls.push(args); return o.deals ?? []; } },
      // the agencies assigned to them, main or co-seller (2026-12-22): their customers are in sight
      agencyAssignment: { findMany: async () => (o.agencies ?? []).map((agencyId) => ({ agencyId })) },
    };
    const svc = new CustomerSightService(prisma as never, new WorkVisibilityService(prisma as never));
    return { svc, calls };
  }

  it('a manager costs no query', async () => {
    const { svc, calls } = make({});
    expect(await svc.sightFor({ id: 'u', role: 'manager' } as never)).toEqual({ all: true });
    expect(calls).toHaveLength(0);
  });

  it("a seller: themselves, and their deals' customers and agencies", async () => {
    const { svc } = make({ emp: { id: 'e-me', teamId: 't1' }, deals: [{ leadId: 'L9', agencyId: 'A9' }, { leadId: null, agencyId: 'A9' }], agencies: ['A1', 'A1', 'A2'] });
    const s = await svc.sightFor({ id: 'u-me', role: 'sales' } as never);
    expect(s).toEqual({ all: false, employeeIds: ['e-me'], userIds: ['u-me'], teamIds: [], dealLeadIds: ['L9'], dealAgencyIds: ['A9'], agencyIds: ['A1', 'A2'] });
  });

  it('the leader set on a team sees it, whatever their role', async () => {
    const { svc } = make({ emp: { id: 'e-me', teamId: 't1' }, leads: ['t1'] });
    const s = await svc.sightFor({ id: 'u-me', role: 'sales' } as never);
    expect(s.all).toBe(false);
    if (!s.all) {
      expect(s.employeeIds.sort()).toEqual(['e-mate', 'e-me']);
      expect(s.userIds.sort()).toEqual(['u-mate', 'u-me']);
      expect(s.teamIds).toEqual(['t1']);
    }
  });

  it('the closer role alone opens no team any more', async () => {
    const { svc } = make({ emp: { id: 'e-me', teamId: 't1' } });
    const s = await svc.sightFor({ id: 'u-me', role: 'closer' } as never);
    expect(s).toMatchObject({ all: false, employeeIds: ['e-me'], teamIds: [] });
  });

  it('deals: false reads no deals', async () => {
    const { svc, calls } = make({ emp: { id: 'e-me' } });
    await svc.sightFor({ id: 'u-me', role: 'sales' } as never, { deals: false });
    expect(calls).toHaveLength(0);
  });

  it('no employee record: only what their own deals give', async () => {
    const { svc } = make({ emp: null });
    const s = await svc.sightFor({ id: 'u-x', role: 'sales' } as never);
    expect(s).toMatchObject({ all: false, employeeIds: [], userIds: ['u-x'] });
  });
});
