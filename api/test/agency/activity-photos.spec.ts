import 'reflect-metadata';
import { AgencyService } from '../../src/agency/agency.service';

/**
 * Photos on the agency's own history (owner's decision, 2026-10-05).
 *
 * A visit can carry two sets of pictures taken in two different ways — work photos, which need no
 * check-in, and the check-in photos themselves — and the agency's page showed neither, although both
 * were already stored. The owner asked for them to appear on the agency plan and report.
 *
 * What these pin down is that BOTH sets arrive, merged, and that a visit with no pictures says so by
 * carrying an empty list rather than an undefined that the page would have to guess about.
 */
function svc(visits: unknown[]) {
  const named: Record<string, unknown> = {
    agency: { findUnique: jest.fn().mockResolvedValue({ id: 'a1', name: 'Acme', code: 'AG-1' }) },
    visitPlan: { findMany: jest.fn().mockResolvedValue(visits) },
  };
  /*
   * The timeline reads a dozen tables to build one history. Listing them by name made this test
   * break every time another was added, which says nothing about whether photos arrive. Anything
   * not named above answers "nothing here" instead.
   */
  const db: any = new Proxy(named, {
    get(target, key: string) {
      if (key in target) return target[key];
      return {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        groupBy: jest.fn().mockResolvedValue([]),
        aggregate: jest.fn().mockResolvedValue({}),
      };
    },
  });
  // Six collaborators; only prisma is exercised here. `nest build` catches a wrong count, jest
  // (isolatedModules) does not, so the arity is kept right deliberately.
  return {
    s: new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never),
    db,
  };
}

const visit = (over: Record<string, unknown> = {}) => ({
  id: 'vp1', planDate: new Date('2026-10-01T00:00:00.000Z'), status: 'done',
  employee: { name: 'Anna', code: 'S-001' },
  report: { visitType: 'visit_agency', purposes: [], summary: 'ok', interestLevel: 'high', newLeads: 1 },
  checkin: { checkinAt: new Date(), checkOutAt: null, durationMinutes: 30, photos: [] },
  workPhotos: [],
  ...over,
});

/** The visit row out of whatever the timeline returned. */
async function visitEvent(visits: unknown[]) {
  const { s } = svc(visits);
  const out: any = await s.getTimeline('a1');
  const events = out.events ?? out;
  return (events as any[]).find((e) => e.type === 'visit');
}

describe('a visit on the agency timeline carries its photos', () => {
  it('brings the work photos through', async () => {
    const ev = await visitEvent([visit({ workPhotos: [{ id: 'w1', url: 'https://x/w1.jpg', caption: 'front' }] })]);
    expect(ev.metadata.photos).toEqual([{ id: 'w1', url: 'https://x/w1.jpg', caption: 'front' }]);
  });

  it('brings the check-in photos through as well, not instead', async () => {
    const ev = await visitEvent([visit({
      workPhotos: [{ id: 'w1', url: 'https://x/w1.jpg', caption: null }],
      checkin: { checkinAt: new Date(), durationMinutes: 10, photos: [{ id: 'c1', url: 'https://x/c1.jpg', phase: 'during' }] },
    })]);
    expect(ev.metadata.photos.map((p: any) => p.id)).toEqual(['w1', 'c1']);
    // The phase is what a check-in photo has instead of a caption; it is kept rather than dropped.
    expect(ev.metadata.photos[1].caption).toBe('during');
  });

  it('says how many in the line itself, so the count is visible without opening anything', async () => {
    const ev = await visitEvent([visit({
      workPhotos: [{ id: 'w1', url: 'u1', caption: null }, { id: 'w2', url: 'u2', caption: null }],
    })]);
    expect(ev.description).toContain('2');
  });

  it('a visit with no pictures carries an empty list, not undefined', async () => {
    // The page reads metadata.photos directly; undefined would make every caller guard it.
    const ev = await visitEvent([visit()]);
    expect(ev.metadata.photos).toEqual([]);
    expect(ev.description).not.toContain('📷');
  });

  it('carries the plan id, so a photo can be traced back to the visit it came from', async () => {
    const ev = await visitEvent([visit()]);
    expect(ev.metadata.planId).toBe('vp1');
  });
});
