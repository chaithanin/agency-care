import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';

/**
 * Bidirectional Customer/Lead Report Status ↔ linked Deal/Kanban stage synchronization.
 *   Direction 1: CustomerLeadService.update({ reportStatus }) → linked Booking(s).status (RS_TO_STAGE).
 *   Direction 2: DealsService.moveStage(stage)               → linked CustomerLead.reportStatus (reverse).
 * Both reuse the canonical mappings; neither invents a new one. Tests assert the Prisma write shape.
 *
 * Updated 2026-09-29: since Phase 1 (live 19 Sep) Holding and Reservation are ONE stage,
 * `holding_reservation`; which of the two a deal is travels as its sub status. The old keys `holding`
 * and `reserve` are still accepted and land on the merged stage. Every stage move also writes a
 * status-history row.
 */

const MERGED = 'holding_reservation';

// ── Direction 2: drag/drop / stage move → lead reportStatus ──────────────────
describe('Direction 2 — moveStage syncs the linked lead reportStatus', () => {
  const MGR = { id: 'mgr', role: 'admin', name: 'Mgr' } as any;

  const run = async (leadId: string | null, from: string, to: string, sub?: string) => {
    const leadUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const bookingUpdate = jest.fn().mockResolvedValue({ id: 'D1', status: to });
    const historyCreate = jest.fn().mockResolvedValue({});
    const db = {
      dealStage: { findUnique: jest.fn(({ where }: any) => Promise.resolve({ key: where.key, label: where.key, isWon: false, isLost: false })) },
      booking: {
        findUnique: jest.fn().mockResolvedValue({ id: 'D1', status: from, subStatus: null, leadId, deletedAt: null, saleId: 'u1', closerId: null, createdById: 'u1' }),
        update: bookingUpdate,
      },
      customerLead: { updateMany: leadUpdateMany },
      leadStatusHistory: { create: historyCreate },
    } as any;
    const svc = new DealsService(db, { log: jest.fn() } as any, { emitChange: jest.fn() } as any, { createInApp: jest.fn() } as any);
    await svc.moveStage(MGR, 'D1', to, undefined, sub);
    return { lead: leadUpdateMany, deal: bookingUpdate.mock.calls[0]?.[0]?.data, history: historyCreate };
  };

  it('Holding → 4th follow-up sets lead reportStatus = fourth_follow_up (with an idempotent guard)', async () => {
    const { lead } = await run('L1', MERGED, 'fourth_follow_up');
    expect(lead).toHaveBeenCalledTimes(1);
    const arg = lead.mock.calls[0][0];
    expect(arg.where.id).toBe('L1');
    expect(arg.data.reportStatus).toBe('fourth_follow_up');
    expect(arg.where.reportStatus).toEqual({ not: 'fourth_follow_up' });
  });

  it('4th follow-up → Holding (merged stage, sub status holding) sets lead reportStatus = holding', async () => {
    const { lead } = await run('L1', 'fourth_follow_up', MERGED, 'holding');
    expect(lead.mock.calls[0][0].data.reportStatus).toBe('holding');
  });

  it('→ Reservation (merged stage, sub status reservation) sets lead reportStatus = reservation', async () => {
    const { lead } = await run('L1', 'open', MERGED, 'reservation');
    expect(lead.mock.calls[0][0].data.reportStatus).toBe('reservation');
  });

  it('the old keys still work: "holding" and "reserve" land on the merged stage with the right sub status', async () => {
    const h = await run('L1', 'fourth_follow_up', 'holding');
    expect(h.deal).toMatchObject({ status: MERGED, subStatus: 'holding', reportStatus: 'holding' });
    const r = await run('L1', 'open', 'reserve');
    expect(r.deal).toMatchObject({ status: MERGED, subStatus: 'reservation', reportStatus: 'reservation' });
  });

  it('moving onto the merged stage without saying which of the two is refused', async () => {
    await expect(run('L1', 'open', MERGED)).rejects.toThrow('Choose Holding or Reservation');
  });

  it('deal without a linked lead does NOT touch any customer lead', async () => {
    const { lead } = await run(null, MERGED, 'fourth_follow_up', undefined);
    expect(lead).not.toHaveBeenCalled();
  });

  // The deal drawer reads Booking.reportStatus, so moveStage must also keep the DEAL's OWN
  // reportStatus in sync with the new stage (the production defect: drawer showed the stale value).
  it('Holding → 4th follow-up sets Booking.status AND Booking.reportStatus, and clears the sub status', async () => {
    const { deal } = await run('L1', MERGED, 'fourth_follow_up');
    expect(deal.status).toBe('fourth_follow_up');
    expect(deal.reportStatus).toBe('fourth_follow_up');
    expect(deal.subStatus).toBeNull();
  });

  it('→ Holding sets Booking.reportStatus = holding and sub status = holding', async () => {
    const { deal } = await run('L1', 'fourth_follow_up', MERGED, 'holding');
    expect(deal).toMatchObject({ status: MERGED, subStatus: 'holding', reportStatus: 'holding' });
  });

  it('→ Reservation sets Booking.reportStatus = "reservation"', async () => {
    const { deal } = await run('L1', 'open', MERGED, 'reservation');
    expect(deal.reportStatus).toBe('reservation');
  });

  it('deal without a lead still updates its own Booking.reportStatus', async () => {
    const { deal } = await run(null, MERGED, 'fourth_follow_up');
    expect(deal.reportStatus).toBe('fourth_follow_up');
  });

  it('unmapped stage does not write an arbitrary Booking.reportStatus', async () => {
    const { deal } = await run('L1', 'open', 'booking'); // legacy stage, not in STAGE_TO_REPORT_STATUS
    expect(deal.status).toBe('booking');
    expect(deal.reportStatus).toBeUndefined();
  });

  it('every move writes one status-history row, old → new', async () => {
    const { history } = await run('L1', 'open', MERGED, 'reservation');
    expect(history).toHaveBeenCalledTimes(1);
    expect(history.mock.calls[0][0].data).toMatchObject({
      bookingId: 'D1', leadId: 'L1', oldStage: 'open', newStage: MERGED, newSubStatus: 'reservation', changedById: 'mgr',
    });
  });
});

// ── Direction 1: lead reportStatus change → linked deal stage ────────────────
describe('Direction 1 — CustomerLeadService.update syncs linked deal status', () => {
  const build = () => {
    const bookingUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const db = {
      customerLead: { update: jest.fn().mockResolvedValue({ id: 'L1', status: 'active' }) },
      booking: { updateMany: bookingUpdateMany },
      // the won / lost stages: a deal already there is not moved (2026-12-05)
      dealStage: { findMany: jest.fn().mockResolvedValue([{ key: 'transferred' }, { key: 'lost' }]) },
    } as any;
    const audit = { log: jest.fn() } as any;
    const wf = { emit: jest.fn() } as any;
    const svc = new CustomerLeadService(db, {} as any, audit, {} as any, wf);
    jest.spyOn(svc as any, 'assertLeadAccess').mockResolvedValue(undefined);
    return { svc, bookingUpdateMany };
  };
  const update = async (reportStatus: any) => {
    const { svc, bookingUpdateMany } = build();
    await svc.update('L1', { reportStatus }, { id: 'u1' } as any);
    return bookingUpdateMany;
  };

  it('→ fourth_follow_up moves the linked deal(s) to fourth_follow_up (scoped by leadId, guarded)', async () => {
    const f = await update('fourth_follow_up');
    expect(f).toHaveBeenCalledTimes(1);
    const arg = f.mock.calls[0][0];
    expect(arg.where.leadId).toBe('L1');
    expect(arg.where.deletedAt).toBeNull();
    expect(arg.where.OR).toEqual([{ status: { not: 'fourth_follow_up' } }]);
    expect(arg.data).toMatchObject({ status: 'fourth_follow_up', subStatus: null });
  });

  it('NEGATIVE - a deal already won or lost is not pulled back by a lead update', async () => {
    const arg = (await update('holding')).mock.calls[0][0];
    expect(arg.where.AND).toEqual([{ status: { notIn: ['transferred', 'lost'] } }]);
  });

  it('→ holding moves the deal to the merged stage with sub status holding', async () => {
    const arg = (await update('holding')).mock.calls[0][0];
    expect(arg.data).toMatchObject({ status: MERGED, subStatus: 'holding' });
    // a deal already on the merged stage but marked Reservation still gets corrected
    expect(arg.where.OR).toEqual([{ status: { not: MERGED } }, { subStatus: { not: 'holding' } }]);
  });

  it('→ reservation moves the deal to the merged stage with sub status reservation', async () => {
    const arg = (await update('reservation')).mock.calls[0][0];
    expect(arg.data).toMatchObject({ status: MERGED, subStatus: 'reservation' });
  });

  it.each([
    ['first_follow_up', 'first_follow_up'],
    ['second_follow_up', 'second_follow_up'],
    ['third_follow_up', 'third_follow_up'],
    ['missed', 'missed'],
    ['completed', 'completed'],
    ['cancelled', 'cancelled'],
  ])('existing status %s → deal stage %s', async (rs, stage) => {
    const f = await update(rs);
    expect(f.mock.calls[0][0].data.status).toBe(stage);
  });

  it('unknown reportStatus does NOT move any deal (no arbitrary stage)', async () => {
    const f = await update('bogus_status');
    expect(f).not.toHaveBeenCalled();
  });

  it('a lead update without reportStatus does NOT touch any deal', async () => {
    const { svc, bookingUpdateMany } = build();
    await svc.update('L1', { name: 'New name' }, { id: 'u1' } as any);
    expect(bookingUpdateMany).not.toHaveBeenCalled();
  });
});
