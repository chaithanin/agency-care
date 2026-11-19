import 'reflect-metadata';
import { AgencyOnboardingService } from '../../src/agency-onboarding/agency-onboarding.service';

/**
 * Stage 1, the rest (owner, 2026-10-02). Onboarding gained a date range: seller and agency could be
 * searched, dates could not. It filters on the last activity, because that is what "between these
 * dates" means for an onboarding still in progress.
 */
const ACTOR = { userId: 'u1', role: 'manager', employeeId: 'e1' } as never;

const AUG = new Date('2026-08-15T09:00:00.000Z');
const SEP = new Date('2026-09-10T09:00:00.000Z');

function svc(lastActivity: Record<string, Date | null>) {
  const ids = Object.keys(lastActivity);
  const db: any = {
    agencyOnboardingPhase: {
      findMany: jest.fn().mockResolvedValue(ids.map((id) => ({
        id: `p-${id}`, agencyId: id, employeeId: 'e1', completedAt: null, checklist: {},
      }))),
    },
    agency: {
      findMany: jest.fn().mockResolvedValue(ids.map((id) => ({
        id, code: id.toUpperCase(), name: `Agency ${id}`, phone: '', email: 'a@b.co', ownerName: 'O',
        isNewAgency: true, officeType: 'office', province: 'P', zone: 'Z', address: 'A',
        latitude: null, longitude: null, photos: ['p.jpg'], numSalesAgents: 1,
        existingRelationship: 'yes', facebook: null, instagram: null, tiktok: null, linkedin: null, otherSocial: null,
        lastSaleDate: null, lastUnitsSold: null, totalUnitsSold: null,
      }))),
    },
    employee: { findMany: jest.fn().mockResolvedValue([{ id: 'e1', name: 'Anna' }]) },
    agencyOnboardingDocument: { findMany: jest.fn().mockResolvedValue([]) },
    agencyOnboardingBank: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const s = new AgencyOnboardingService(db, {} as never);
  (s as any).lastProgressAt = async () => new Map(Object.entries(lastActivity));
  return s;
}
const ids = async (s: AgencyOnboardingService, opts: Record<string, string>) =>
  ((await s.list(ACTOR, opts as never)) as { items: { agencyId: string }[] }).items.map((i) => i.agencyId).sort();

describe('onboarding — filter from one date to another', () => {
  const data = { aug: AUG, sep: SEP, never: null };

  it('a range keeps only what moved inside it', async () => {
    expect(await ids(svc(data), { from: '2026-08-01', to: '2026-08-31' })).toEqual(['aug']);
  });

  it('the last day counts in full', async () => {
    // Moved to the Bangkok-day rule (owner, 2026-11-19): the last moment of 31 August is now 23:30
    // in BANGKOK (16:30Z). The old edge, 23:30Z, is 06:30 on 1 September in Bangkok, so it now
    // belongs to September — asserted below rather than deleted.
    expect(await ids(svc({ edge: new Date('2026-08-31T16:30:00.000Z') }), { from: '2026-08-01', to: '2026-08-31' }))
      .toEqual(['edge']);
    expect(await ids(svc({ edge: new Date('2026-08-31T23:30:00.000Z') }), { from: '2026-08-01', to: '2026-08-31' }))
      .toEqual([]);
    expect(await ids(svc({ edge: new Date('2026-08-31T23:30:00.000Z') }), { from: '2026-09-01', to: '2026-09-01' }))
      .toEqual(['edge']);
  });

  it('either end on its own still narrows', async () => {
    expect(await ids(svc(data), { from: '2026-09-01' })).toEqual(['sep']);
    expect(await ids(svc(data), { to: '2026-08-31' })).toEqual(['aug']);
  });

  it('an onboarding that has never moved belongs to no date, so a range excludes it', async () => {
    expect(await ids(svc(data), { from: '2026-01-01', to: '2026-12-31' })).toEqual(['aug', 'sep']);
  });

  it('with no dates everything is listed, including the one that never moved', async () => {
    expect(await ids(svc(data), {})).toEqual(['aug', 'never', 'sep']);
  });

  it('an unreadable date is ignored rather than returning nothing', async () => {
    expect(await ids(svc(data), { from: 'last week' })).toEqual(['aug', 'never', 'sep']);
  });

  it('the counts at the top are the whole picture, not the filtered slice', async () => {
    const out: any = await svc(data).list(ACTOR, { from: '2026-08-01', to: '2026-08-31' } as never);
    expect(out.items).toHaveLength(1);
    expect(out.stats.total).toBe(3);
  });
});
