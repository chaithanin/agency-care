import { readFileSync } from 'fs';
import { join } from 'path';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';

/**
 * An agency's Leads & Deals tab shows that agency's records (owner, 2026-11-17: "every time we
 * click on agency we need to see the report under this agency only").
 *
 * ── What was wrong, measured rather than guessed ────────────────────────────
 *
 * The `where` built at the top of `list` belongs to the customerLead query alone. A second block
 * at the bottom appends every active agency as a synthetic row, so that /customers and /reports
 * agree on one set — and it had no idea a filter had been applied.
 *
 * Against production, Asset Management Property (C000758):
 *
 *     rows returned                69
 *     rows belonging to it          8
 *     rows belonging to somebody else  61
 *
 * The real leads were filtered correctly all along; they were buried. The tab says "Leads & Deals"
 * for this agency, so this was not noise, it was a wrong answer.
 */

type Row = Record<string, any>;

function make(opts: { leads?: Row[]; agencies?: Row[] } = {}) {
  const seen: { leadWhere?: Row; agencyCalled: boolean } = { agencyCalled: false };
  const prisma = {
    customerLead: {
      // the first read is the filtering scan; a second fetches full rows for the page by id
      findMany: async (args: { where: Row }) => { if (!seen.leadWhere) seen.leadWhere = args.where; return opts.leads ?? []; },
    },
    agency: {
      findMany: async () => { seen.agencyCalled = true; return opts.agencies ?? []; },
    },
    employee: { findMany: async () => [] },
    booking: { findMany: async () => [] },
    // The list decorates its rows with counts it looks up separately. None of that is what these
    // tests are about, so each one finds nothing.
    customerRecord: { groupBy: async () => [] },
    appointment: { groupBy: async () => [], findMany: async () => [] },
    officeVisit: { groupBy: async () => [], findMany: async () => [] },
    conversationLog: { groupBy: async () => [], findMany: async () => [] },
    quotation: { findMany: async () => [], groupBy: async () => [] },
    salesOrder: { findMany: async () => [], groupBy: async () => [] },
  };
  const svc = new CustomerLeadService(prisma as never, undefined as never, undefined as never);
  return { svc, seen };
}

const lead = (over: Row = {}) => ({
  id: 'l1', name: 'Mr. Navindar Singh', primaryType: 'lead', agencyId: 'ag-mine',
  ownerIds: [], tags: [], dealStages: [], createdAt: new Date(), updatedAt: new Date(), ...over,
});

const agency = (over: Row = {}) => ({
  id: 'ag-other', name: 'Somebody Else Co., Ltd.', phone: null, status: 'active', zone: null,
  gradeRelationship: null, lastVisitAt: null, createdAt: new Date(), updatedAt: new Date(),
  assignments: [], ...over,
});

describe('asking for one agency', () => {
  it('does not pull in every other agency as a row', async () => {
    const { svc, seen } = make({ leads: [lead()], agencies: [agency(), agency({ id: 'ag-third' })] });
    const res: any = await svc.list({ agencyId: 'ag-mine' } as never);
    const rows = res.items ?? res;
    // The whole bug in one assertion: before this, the two agencies were appended here.
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('l1');
    // and the merge query is not even run, so the page does not pay for 3000 rows it discards
    expect(seen.agencyCalled).toBe(false);
  });

  it('still passes the filter to the database — the fix is not "return nothing"', async () => {
    const { svc, seen } = make({ leads: [lead()] });
    await svc.list({ agencyId: 'ag-mine' } as never);
    expect(seen.leadWhere?.agencyId).toBe('ag-mine');
  });

  it('every row that comes back belongs to the agency that was asked for', async () => {
    // The shape of the production measurement, as a test: 61 of 69 rows had another agency's id.
    const { svc } = make({
      leads: [lead({ id: 'a' }), lead({ id: 'b' })],
      agencies: Array.from({ length: 61 }, (_, i) => agency({ id: `other-${i}` })),
    });
    const res: any = await svc.list({ agencyId: 'ag-mine' } as never);
    const rows = res.items ?? res;
    expect(rows).toHaveLength(2);
    expect(rows.every((r: Row) => r.agencyId === 'ag-mine')).toBe(true);
  });
});

describe('what must keep working', () => {
  it('the customers list with no agency asked for still merges agencies in', async () => {
    // This block exists so /customers and /reports describe the same set. Removing it outright,
    // rather than scoping it, would have been a different and larger bug.
    const { svc, seen } = make({ leads: [lead({ agencyId: null })], agencies: [agency()] });
    const res: any = await svc.list({} as never);
    const rows = res.items ?? res;
    expect(seen.agencyCalled).toBe(true);
    expect(rows.some((r: Row) => r.id === 'ag:ag-other')).toBe(true);
  });

  it('and so does the Agency tab of that list', async () => {
    const { svc, seen } = make({ leads: [], agencies: [agency()] });
    await svc.list({ primaryType: 'agency' } as never);
    expect(seen.agencyCalled).toBe(true);
  });

  it('the me/team scopes still skip it, as they always did', async () => {
    const { svc, seen } = make({ leads: [], agencies: [agency()] });
    await svc.list({ scope: 'me', employeeId: 'e1' } as never);
    expect(seen.agencyCalled).toBe(false);
  });
});

describe('the source says which filter turns it off', () => {
  const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'customer-lead', 'customer-lead.service.ts'), 'utf8');

  it('the guard is on agencyId, ahead of the primaryType condition', () => {
    expect(SRC).toContain('const includeAgencies = !params.agencyId');
    // Control: the original condition is still there rather than replaced, so the Agency tab of
    // the customers list keeps the behaviour it had.
    expect(SRC).toContain("params.primaryType === 'agency'");
  });
});
