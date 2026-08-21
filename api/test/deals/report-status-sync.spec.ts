import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';

/**
 * Bidirectional Customer/Lead Report Status ↔ linked Deal/Kanban stage synchronization.
 *   Direction 1: CustomerLeadService.update({ reportStatus }) → linked Booking(s).status (RS_TO_STAGE).
 *   Direction 2: DealsService.moveStage(stage)               → linked CustomerLead.reportStatus (reverse).
 * Both reuse the canonical mappings; neither invents a new one. Tests assert the Prisma write shape.
 */

// ── Direction 2: drag/drop / stage move → lead reportStatus ──────────────────
describe('Direction 2 — moveStage syncs the linked lead reportStatus', () => {
  const MGR = { id: 'mgr', role: 'admin', name: 'Mgr' } as any;
  const svc = (before: any, calls: any) => {
    const db = {
      dealStage: { findUnique: jest.fn().mockResolvedValue({ key: before.targetStage, isWon: false, isLost: false }) },
      booking: {
        findUnique: jest.fn().mockResolvedValue(before),
        update: jest.fn().mockResolvedValue({ ...before, status: before.targetStage }),
      },
      customerLead: { updateMany: calls.leadUpdateMany },
    } as any;
    const audit = { log: jest.fn() } as any;
    const realtime = { emitChange: jest.fn() } as any;
    const notify = { createInApp: jest.fn() } as any;
    return new DealsService(db, audit, realtime, notify);
  };
  const move = async (leadId: string | null, from: string, to: string) => {
    const leadUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const before = { id: 'D1', status: from, leadId, deletedAt: null, saleId: 'u1', closerId: null, createdById: 'u1', targetStage: to };
    await svc(before, { leadUpdateMany }).moveStage(MGR, 'D1', to);
    return leadUpdateMany;
  };

  it('holding → fourth_follow_up sets lead reportStatus = fourth_follow_up', async () => {
    const f = await move('L1', 'holding', 'fourth_follow_up');
    expect(f).toHaveBeenCalledTimes(1);
    const arg = f.mock.calls[0][0];
    expect(arg.where.id).toBe('L1');
    expect(arg.data.reportStatus).toBe('fourth_follow_up');
    expect(arg.where.reportStatus).toEqual({ not: 'fourth_follow_up' }); // idempotent guard
  });

  it('fourth_follow_up → holding sets lead reportStatus = holding', async () => {
    const f = await move('L1', 'fourth_follow_up', 'holding');
    expect(f.mock.calls[0][0].data.reportStatus).toBe('holding');
  });

  it('reserve stage maps back to reportStatus "reservation"', async () => {
    const f = await move('L1', 'open', 'reserve');
    expect(f.mock.calls[0][0].data.reportStatus).toBe('reservation');
  });

  it('deal without a linked lead does NOT touch any customer lead', async () => {
    const f = await move(null, 'holding', 'fourth_follow_up');
    expect(f).not.toHaveBeenCalled();
  });

  // The deal drawer reads Booking.reportStatus, so moveStage must also keep the DEAL's OWN
  // reportStatus in sync with the new stage (the production defect: drawer showed the stale value).
  const moveDeal = async (leadId: string | null, from: string, to: string) => {
    const bookingUpdate = jest.fn().mockResolvedValue({ id: 'D1', status: to });
    const db = {
      dealStage: { findUnique: jest.fn().mockResolvedValue({ key: to, isWon: false, isLost: false }) },
      booking: {
        findUnique: jest.fn().mockResolvedValue({ id: 'D1', status: from, leadId, deletedAt: null, saleId: 'u1', closerId: null, createdById: 'u1' }),
        update: bookingUpdate,
      },
      customerLead: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    } as any;
    await new DealsService(db, { log: jest.fn() } as any, { emitChange: jest.fn() } as any, { createInApp: jest.fn() } as any).moveStage(MGR, 'D1', to);
    return bookingUpdate;
  };

  it('holding → fourth_follow_up sets Booking.status AND Booking.reportStatus (deal-drawer source)', async () => {
    const data = (await moveDeal('L1', 'holding', 'fourth_follow_up')).mock.calls[0][0].data;
    expect(data.status).toBe('fourth_follow_up');
    expect(data.reportStatus).toBe('fourth_follow_up');
  });

  it('fourth_follow_up → holding sets Booking.reportStatus = holding', async () => {
    const data = (await moveDeal('L1', 'fourth_follow_up', 'holding')).mock.calls[0][0].data;
    expect(data.reportStatus).toBe('holding');
  });

  it('reserve stage sets Booking.reportStatus = "reservation"', async () => {
    const data = (await moveDeal('L1', 'open', 'reserve')).mock.calls[0][0].data;
    expect(data.reportStatus).toBe('reservation');
  });

  it('deal without a lead still updates its own Booking.reportStatus', async () => {
    const data = (await moveDeal(null, 'holding', 'fourth_follow_up')).mock.calls[0][0].data;
    expect(data.reportStatus).toBe('fourth_follow_up');
  });

  it('unmapped stage does not write an arbitrary Booking.reportStatus', async () => {
    const data = (await moveDeal('L1', 'open', 'booking')).mock.calls[0][0].data; // legacy stage, not in STAGE_TO_REPORT_STATUS
    expect(data.status).toBe('booking');
    expect(data.reportStatus).toBeUndefined();
  });
});

// ── Direction 1: lead reportStatus change → linked deal stage ────────────────
describe('Direction 1 — CustomerLeadService.update syncs linked deal status', () => {
  const build = () => {
    const bookingUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const db = {
      customerLead: { update: jest.fn().mockResolvedValue({ id: 'L1', status: 'active' }) },
      booking: { updateMany: bookingUpdateMany },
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

  it('holding → fourth_follow_up moves the linked deal(s) to fourth_follow_up (scoped by leadId)', async () => {
    const f = await update('fourth_follow_up');
    expect(f).toHaveBeenCalledTimes(1);
    const arg = f.mock.calls[0][0];
    expect(arg.where.leadId).toBe('L1');
    expect(arg.where.deletedAt).toBeNull();
    expect(arg.where.status).toEqual({ not: 'fourth_follow_up' });
    expect(arg.data.status).toBe('fourth_follow_up');
  });

  it('fourth_follow_up → holding sets deal status = holding', async () => {
    const f = await update('holding');
    expect(f.mock.calls[0][0].data.status).toBe('holding');
  });

  it('reportStatus "reservation" maps to deal stage "reserve" (RS_TO_STAGE)', async () => {
    const f = await update('reservation');
    expect(f.mock.calls[0][0].data.status).toBe('reserve');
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
