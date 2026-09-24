import { summarise } from './commission.rules';
import { CommissionService } from './commission.service';

// Commission PR 4: the summary above the Commission list — built from exactly the rows the list shows.

const row = (over: Record<string, unknown>) => ({
  amount: 100, status: 'approved', lineKind: 'commission', projectName: 'Sky', agencyId: 'a1', agencyName: 'ABC',
  agencyType: 'company', calculatedAt: '2026-09-10T05:00:00Z', ...over,
});

describe('summarise', () => {
  const rows = [
    row({ amount: 400000 }),
    row({ amount: 40000, lineKind: 'cash_bonus', status: 'calculated' }),
    row({ amount: 150000, projectName: 'Sea', agencyId: 'a2', agencyName: 'Freelance Joe', agencyType: 'freelance', status: 'paid' }),
    row({ amount: 90000, agencyId: 'a3', agencyName: 'New Co', agencyType: null, status: 'ready_for_payment', calculatedAt: '2026-08-31T18:00:00Z' }),
    row({ amount: 999999, status: 'cancelled' }), // not owed — left out everywhere
  ];
  const s = summarise(rows);

  it('outstanding = approved or pending payment, not yet paid; cash bonus = the bonus lines', () => {
    expect(s.outstanding).toBe(490000);
    expect(s.cashBonus).toBe(40000);
  });

  it('by project and by agency: largest first; cancelled money is not counted', () => {
    expect(s.byProject.map((b) => [b.label, b.amount])).toEqual([['Sky', 530000], ['Sea', 150000]]);
    expect(s.byAgency.map((b) => b.label)).toEqual(['ABC', 'Freelance Joe', 'New Co']);
    expect(s.byAgency[0]).toMatchObject({ amount: 440000, count: 2 });
  });

  it('by agency type: an agency whose type is not set is shown as such, not guessed', () => {
    expect(s.byAgencyType.map((b) => [b.label, b.amount])).toEqual([['Company', 440000], ['Freelance', 150000], ['Type not set', 90000]]);
  });

  it('by month, in Bangkok time, oldest first (31 Aug 18:00 UTC is 1 Sep in Bangkok)', () => {
    expect(s.byMonth.map((b) => [b.key, b.amount])).toEqual([['2026-09', 680000]]);
    expect(summarise([row({ calculatedAt: '2026-08-31T16:00:00Z' }), row({})]).byMonth.map((b) => b.key)).toEqual(['2026-08', '2026-09']);
  });

  it('nothing in → nothing out', () => {
    expect(summarise([])).toEqual({ outstanding: 0, cashBonus: 0, byProject: [], byAgency: [], byAgencyType: [], byMonth: [] });
  });
});

describe('the list with the new filters', () => {
  const ADMIN = { id: 'u1', role: 'admin', activeRole: 'admin' } as never;
  function svc() {
    const prisma: any = {
      dealCommission: { findMany: jest.fn().mockResolvedValue([
        { id: 'c1', bookingId: 'd1', amount: 400000, status: 'approved', recipientName: 'ABC', lineKind: 'commission', calculatedAt: new Date('2026-09-10') },
        { id: 'c2', bookingId: 'd2', amount: 150000, status: 'approved', recipientName: 'Joe', lineKind: 'commission', calculatedAt: new Date('2026-09-11') },
      ]) },
      booking: { findMany: jest.fn().mockResolvedValue([
        { id: 'd1', bookingNo: 'SD-1', projectName: 'Sky', agencyId: 'a1' },
        { id: 'd2', bookingNo: 'SD-2', projectName: 'Sea', agencyId: 'a2' },
      ]) },
      agency: { findMany: jest.fn().mockResolvedValue([
        { id: 'a1', name: 'ABC', agencyType: 'company' },
        { id: 'a2', name: 'Joe', agencyType: 'freelance' },
      ]) },
    };
    return { s: new CommissionService(prisma, {} as never, {} as never), prisma };
  }

  it('agency type narrows rows, totals and summary together; the choices still list everything', async () => {
    const { s } = svc();
    const out: any = await s.list(ADMIN, { agencyType: 'freelance' });
    expect(out.rows.map((r: any) => r.id)).toEqual(['c2']);
    expect(out.totals.total).toBe(150000);
    expect(out.summary.byAgencyType).toEqual([{ key: 'freelance', label: 'Freelance', amount: 150000, count: 1 }]);
    expect(out.options.projects).toEqual(['Sea', 'Sky']);
    expect(out.options.agencies.map((a: any) => a.name)).toEqual(['ABC', 'Joe']);
  });

  it('project and agency filters; Commission vs Cash Bonus goes to the database query', async () => {
    const { s, prisma } = svc();
    expect((await s.list(ADMIN, { project: 'Sky' }) as any).rows.map((r: any) => r.id)).toEqual(['c1']);
    expect((await s.list(ADMIN, { agencyId: 'a2' }) as any).rows.map((r: any) => r.id)).toEqual(['c2']);
    await s.list(ADMIN, { lineKind: 'cash_bonus' });
    expect(prisma.dealCommission.findMany.mock.calls.at(-1)[0].where).toMatchObject({ lineKind: 'cash_bonus' });
    await s.list(ADMIN, { lineKind: 'nonsense' });
    expect(prisma.dealCommission.findMany.mock.calls.at(-1)[0].where.lineKind).toBeUndefined();
  });
});
