import { HomeService } from '../../src/home/home.service';
import { matrixFeedEntry } from '../../src/home/feed-describe.rules';

/**
 * Agency Matrix ticks reach the Home feed (owner, 2026-12-01: "Phak updated the task and it does not
 * show on the main page").
 *
 * What was wrong: Phak marked six agencies "LINE: done" in the Agency Matrix. Each tick wrote an
 * `agency_matrix` History row and a done VisitPlan - but no visit report, and the Home feed showed
 * activities only through reports (or through History rows of a fixed list of entities that did not
 * include `agency_matrix`). The work was recorded and invisible.
 *
 * Now a tick a person makes in the Matrix is a feed card: who, which agency, what (LINE / call /
 * visit...), for which day. Rows an appointment writes into the Matrix are left out - the
 * appointment is already its own card.
 */

type Row = Record<string, any>;

function service(audits: Row[]) {
  const asked: Row[] = [];
  const empty = { findMany: async () => [], findFirst: async () => null, findUnique: async () => null, count: async () => 0 };
  const prisma: Row = new Proxy({}, {
    get: (_t, model: string) => {
      if (model === 'auditLog') {
        return {
          findMany: async (a: Row) => {
            asked.push(a.where);
            const ent = a.where?.entity;
            const ok = (e: string) => (typeof ent === 'string' ? e === ent : ent?.in ? ent.in.includes(e) : true);
            return audits.filter((r) => ok(r.entity));
          },
        };
      }
      if (model === 'agency') return { ...empty, findMany: async (a: Row) => [{ id: 'ag1', name: 'Sea View Realty' }].filter((x) => a.where.id.in.includes(x.id)) };
      return empty;
    },
  });
  return { svc: new HomeService(prisma as never, {} as never, {} as never), asked };
}

const at = (iso: string) => new Date(iso);
// a manager reads the whole feed; a seller's sight is tested in test/sight/seller-sight-sa.spec.ts
const VIEWER = { id: 'u-viewer', role: 'manager' } as never;
const PHAK = { name: 'Phak', photoUrl: null };
const lineDone = (id: string, when: string, status = 'done') => ({
  id, entity: 'agency_matrix', entityId: 'ag1', action: 'update', userId: 'u-phak', createdAt: at(when), user: PHAK,
  metadata: { via: 'matrix', note: `2026-12-01 line: ${status}`, date: '2026-12-01', activityType: 'line', status },
});

describe('matrixFeedEntry', () => {
  it('a LINE tick marked done reads as a contact made', () => {
    expect(matrixFeedEntry({ via: 'matrix', activityType: 'line', status: 'done', date: '2026-12-01' }))
      .toEqual({ kind: 'line', label: 'LINE', title: 'Contacted the agency on LINE', day: '2026-12-01' });
  });

  it('call, visit and the others have their own words; planned and cancelled say so', () => {
    expect(matrixFeedEntry({ via: 'matrix', activityType: 'call', status: 'done' })?.title).toBe('Called the agency');
    expect(matrixFeedEntry({ via: 'matrix', activityType: 'visit', status: 'done' })?.title).toBe('Visited the agency');
    expect(matrixFeedEntry({ via: 'matrix', activityType: 'visit', status: 'planned' })?.title).toBe('Site Visit planned');
    expect(matrixFeedEntry({ via: 'matrix', activityType: 'plan', status: 'cancelled' })?.title).toBe('Plan cancelled');
    expect(matrixFeedEntry({ via: 'matrix', activityType: 'line', note: 'removed 2026-12-01 line' })?.title).toBe('Removed a LINE mark');
    expect(matrixFeedEntry({ via: 'matrix', activityType: 'visit', changes: ['tags'] })?.title).toBe('Updated the follow-up flags on a Site Visit');
  });

  it('a row an appointment wrote, or one it cannot read, is no card (negative)', () => {
    expect(matrixFeedEntry({ via: 'appointment_create', date: '2026-12-01' })).toBeNull();
    expect(matrixFeedEntry({ via: 'matrix', activityType: 'mystery' })).toBeNull();
    expect(matrixFeedEntry(null)).toBeNull();
  });
});

describe('HomeService.feed', () => {
  it('Phak\'s LINE ticks are on the feed, with the agency and the day', async () => {
    const { svc } = service([lineDone('a1', '2026-12-01T04:51:58Z')]);
    const feed = await svc.feed(VIEWER, {});
    const card = feed.find((p: Row) => p.type === 'agency_matrix');
    expect(card).toMatchObject({
      id: 'au-a1', actor: 'Phak', kind: 'line', kindLabel: 'LINE', title: 'Contacted the agency on LINE',
      customerName: 'Sea View Realty', status: 'done',
    });
    expect(card.description).toMatch(/^For /);
  });

  it('the same tick re-saved on one day is one card, not two', async () => {
    const { svc } = service([lineDone('a2', '2026-12-01T06:03:00Z'), lineDone('a1', '2026-12-01T05:04:16Z')]);
    const cards = (await svc.feed(VIEWER, {})).filter((p: Row) => p.type === 'agency_matrix');
    expect(cards).toHaveLength(1);
    expect(cards[0].count).toBe(2);
  });

  it('a row an appointment wrote into the Matrix is not a card (it is the appointment\'s)', async () => {
    const { svc } = service([{ ...lineDone('a3', '2026-12-01T04:00:00Z'), metadata: { via: 'appointment_create', date: '2026-12-01' } }]);
    const feed = await svc.feed(VIEWER, {});
    expect(feed.filter((p: Row) => p.type === 'agency_matrix')).toEqual([]);
  });

  it('the Activity and Text filters ask for Matrix rows too', async () => {
    const { svc, asked } = service([]);
    await svc.feed(VIEWER, { type: 'activity' });
    await svc.feed(VIEWER, { type: 'text' });
    const entityAsks = asked.map((w) => JSON.stringify(w.entity));
    expect(entityAsks.some((e) => e.includes('agency_matrix') && e.includes('activity'))).toBe(true);
    expect(entityAsks.some((e) => e.includes('agency_matrix') && e.includes('visit_plan'))).toBe(true);
  });
});
