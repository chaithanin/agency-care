import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';

/**
 * Item 3 — Lead Status Quantitative Report classification.
 * The report classifies each deal by its CURRENT Kanban stage (Booking.status), the same source of
 * truth as the board — never by a possibly-stale reportStatus. One deal = one current stage = one bucket.
 * completed → Closed Deals, cancelled → Cancelled.
 */
const MGR = { id: 'mgr', role: 'admin', activeRole: 'admin' } as any;

const db = (deals: any[]) => ({
  dealsSetting: { findUnique: jest.fn().mockResolvedValue(null) },
  dealStage: { findMany: jest.fn().mockResolvedValue([{ key: 'open' }, { key: 'first_follow_up' }, { key: 'second_follow_up' }, { key: 'third_follow_up' }, { key: 'fourth_follow_up' }, { key: 'holding_reservation' }, { key: 'missed' }, { key: 'completed' }, { key: 'cancelled' }]) },
  booking: { findMany: jest.fn().mockResolvedValue(deals) },
  customerLead: { findMany: jest.fn().mockResolvedValue([]) },
  employee: { findMany: jest.fn().mockResolvedValue([]) },
  user: { findMany: jest.fn().mockResolvedValue([]) },
} as any);
const svc = (d: any) => new DealsService(d, {} as any, {} as any, {} as any);
// Holding and Reservation are one stage now; which of the two a deal is lives in its sub status.
const deal = (id: string, status: string, reportStatus: any = null, subStatus: any = null) =>
  ({ id, leadId: null, saleId: 'u1', closerId: null, status, subStatus, reportStatus, customerName: id });

describe('report classification — current stage, not stale reportStatus', () => {
  it('maps every active stage to its bucket, one deal = one bucket', async () => {
    const r = await svc(db([
      deal('a', 'holding_reservation', null, 'holding'), deal('b', 'holding_reservation', null, 'reservation'), deal('c', 'open'),
      deal('d', 'first_follow_up'), deal('e', 'second_follow_up'), deal('f', 'third_follow_up'),
      deal('g', 'missed'), deal('h', 'completed'), deal('i', 'cancelled'),
    ])).report(MGR, {});
    const t = r.totals;
    expect([t.holding, t.reservation, t.open, t.followUp1, t.followUp2, t.followUp3, t.missed, t.closedDeals, t.cancelled])
      .toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(r.dealCount).toBe(9);
  });

  it('completed → Closed Deals, cancelled → Cancelled', async () => {
    const r = await svc(db([deal('d1', 'completed'), deal('d2', 'cancelled')])).report(MGR, {});
    expect(r.totals.closedDeals).toBe(1);
    expect(r.totals.cancelled).toBe(1);
  });

  it('stale reportStatus does NOT override current stage', async () => {
    // current stage = completed (Closed Deals); stale reportStatus = open → must count as Closed Deals, not Open.
    const r = await svc(db([deal('d1', 'completed', 'open')])).report(MGR, {});
    expect(r.totals.closedDeals).toBe(1);
    expect(r.totals.open).toBe(0);
  });

  it('reportStatus is entirely ignored for classification (stage missed, stale rs=holding → Missed)', async () => {
    const r = await svc(db([deal('d1', 'missed', 'holding')])).report(MGR, {});
    expect(r.totals.missed).toBe(1);
    expect(r.totals.holding).toBe(0);
  });

  it('a deal in an inactive/unmapped stage is left out of the report entirely', async () => {
    // The report is filtered to the board's ACTIVE stages so that report total = sum of the stage
    // columns = cards on the board (deals.service.ts). A legacy stage such as 'booking' is therefore
    // not reported at all — it used to still count towards customers/dealCount.
    const r = await svc(db([deal('d1', 'booking')])).report(MGR, {});
    const t = r.totals;
    const bucketSum = t.holding + t.reservation + t.open + t.followUp1 + t.followUp2 + t.followUp3 + t.followUp4 + t.missed + t.closedDeals + t.cancelled;
    expect(bucketSum).toBe(0);
    expect(t.customers).toBe(0);
    expect(r.dealCount).toBe(0);
  });

  it('fourth_follow_up → followUp4 bucket, exactly once, without touching other follow-up buckets', async () => {
    const r = await svc(db([
      deal('a', 'first_follow_up'), deal('b', 'second_follow_up'),
      deal('c', 'third_follow_up'), deal('d', 'fourth_follow_up'),
    ])).report(MGR, {});
    const t = r.totals;
    expect([t.followUp1, t.followUp2, t.followUp3, t.followUp4]).toEqual([1, 1, 1, 1]);
    expect(r.dealCount).toBe(4);
  });

  it('fourth_follow_up ignores stale reportStatus (current stage is authoritative)', async () => {
    const r = await svc(db([deal('d1', 'fourth_follow_up', 'open')])).report(MGR, {});
    expect(r.totals.followUp4).toBe(1);
    expect(r.totals.open).toBe(0);
  });
});
