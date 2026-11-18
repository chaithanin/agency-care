import { DealsService } from '../deals/deals.service';
import { BookingService } from '../booking/booking.service';
import { CommissionSettingsService } from './commission-settings.service';
import { STATUS_LABEL } from './commission.rules';

// Commission PR 2 (owner, 2026-09-24): a deal takes its agency's rate when it is created; a salesperson
// may still change it; moving the deal to another agency re-fills it only while nobody has changed it.

const manager = { id: 'u1', name: 'M', role: 'manager', activeRole: 'manager' } as never;

function rates(map: Record<string, { ratePct: number; source: 'contract' | 'default' | 'expired_default' } | null>) {
  return { prefillForAgency: jest.fn().mockImplementation(async (id?: string | null) => (id ? map[id] ?? null : null)) };
}

function dealsService(r: ReturnType<typeof rates>, before?: Record<string, unknown>) {
  const prisma: any = {
    dealStage: { findUnique: jest.fn().mockResolvedValue({ key: 'open' }) },
    agency: { findUnique: jest.fn().mockResolvedValue(null) },
    booking: {
      create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'd1', ...data })),
      findUnique: jest.fn().mockResolvedValue(before ? { id: 'd1', deletedAt: null, ...before } : null),
      update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'd1', ...before, ...data })),
    },
  };
  const svc = new DealsService(prisma, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, {} as never, {} as never, r as never);
  jest.spyOn(svc as any, 'genBookingNo').mockResolvedValue('BK-1');
  jest.spyOn(svc as any, 'assertDealAccess').mockResolvedValue(undefined);
  jest.spyOn(svc as any, 'detail').mockResolvedValue({});
  return { svc, prisma };
}

const PREV = process.env.AGENCY_PROFILE_REQUIRED;
beforeAll(() => { process.env.AGENCY_PROFILE_REQUIRED = 'off'; });
afterAll(() => { process.env.AGENCY_PROFILE_REQUIRED = PREV; });

describe('a new deal is filled in with its agency rate', () => {
  it('10% contract agency → 10%, and the deal remembers where it came from', async () => {
    const { svc, prisma } = dealsService(rates({ a10: { ratePct: 10, source: 'contract' } }));
    await svc.create(manager, { agencyId: 'a10' });
    expect(prisma.booking.create.mock.calls[0][0].data).toMatchObject({
      commissionPct: 10, commissionPctPrefill: 10, commissionPctPrefillSource: 'contract',
    });
  });

  it('a rate typed on the form wins; the filled-in value is still recorded', async () => {
    const { svc, prisma } = dealsService(rates({ a8: { ratePct: 8, source: 'default' } }));
    await svc.create(manager, { agencyId: 'a8', commissionPct: '12' });
    expect(prisma.booking.create.mock.calls[0][0].data).toMatchObject({ commissionPct: 12, commissionPctPrefill: 8 });
  });

  it('no agency, or an agency with no type yet → nothing filled in', async () => {
    const { svc, prisma } = dealsService(rates({}));
    await svc.create(manager, {});
    await svc.create(manager, { agencyId: 'untyped' });
    for (const call of prisma.booking.create.mock.calls) {
      expect(call[0].data).toMatchObject({ commissionPct: null, commissionPctPrefill: null, commissionPctPrefillSource: null });
    }
  });

  it('the Booking form fills it in the same way', async () => {
    const prisma: any = {
      booking: { create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'b1', ...data })) },
      unit: { update: jest.fn() },
    };
    // A booking is written inside a transaction since 2026-11-18, so that it and the unit it
    // takes stand or fall together. The rate asserted below is unchanged by that.
    prisma.$transaction = (fn: any) => fn(prisma);
    const svc = new BookingService(prisma, { log: jest.fn() } as never, {} as never, {} as never, {} as never,
      rates({ a3: { ratePct: 3, source: 'default' } }) as never);
    jest.spyOn(svc as any, 'genBookingNo').mockResolvedValue('BK-2');
    jest.spyOn(svc as any, 'syncDeals').mockReturnValue(undefined);
    await svc.create(manager, { agencyId: 'a3' });
    expect(prisma.booking.create.mock.calls[0][0].data).toMatchObject({ commissionPct: 3, commissionPctPrefillSource: 'default' });
  });
});

describe('moving a deal to another agency', () => {
  const R = rates({ a8: { ratePct: 8, source: 'default' }, a10: { ratePct: 10, source: 'contract' } });

  it('rate still the filled-in one → re-filled from the new agency', async () => {
    const { svc, prisma } = dealsService(R, { agencyId: 'a8', commissionPct: 8, commissionPctPrefill: 8 });
    await svc.update(manager, 'd1', { agencyId: 'a10' });
    expect(prisma.booking.update.mock.calls[0][0].data).toMatchObject({ agencyId: 'a10', commissionPct: 10, commissionPctPrefill: 10 });
  });

  it('rate changed by hand → kept; only the reference value moves', async () => {
    const { svc, prisma } = dealsService(R, { agencyId: 'a8', commissionPct: 12, commissionPctPrefill: 8 });
    await svc.update(manager, 'd1', { agencyId: 'a10' });
    const data = prisma.booking.update.mock.calls[0][0].data;
    expect(data.commissionPct).toBeUndefined();
    expect(data.commissionPctPrefill).toBe(10);
  });

  it('agency and rate changed together → the typed rate wins', async () => {
    const { svc, prisma } = dealsService(R, { agencyId: 'a8', commissionPct: 8, commissionPctPrefill: 8 });
    await svc.update(manager, 'd1', { agencyId: 'a10', commissionPct: 9 });
    expect(prisma.booking.update.mock.calls[0][0].data).toMatchObject({ commissionPct: 9, commissionPctPrefill: 10 });
  });

  it('an older deal with no rate is filled in when its agency changes', async () => {
    const { svc, prisma } = dealsService(R, { agencyId: null, commissionPct: null, commissionPctPrefill: null });
    await svc.update(manager, 'd1', { agencyId: 'a8' });
    expect(prisma.booking.update.mock.calls[0][0].data).toMatchObject({ commissionPct: 8 });
  });

  it('the agency changing its own rate later does NOT touch the deal (nothing re-reads it)', async () => {
    const fresh = rates({ a8: { ratePct: 9, source: 'default' } }); // the default has since moved to 9%
    const { svc, prisma } = dealsService(fresh, { agencyId: 'a8', commissionPct: 8, commissionPctPrefill: 8 });
    await svc.update(manager, 'd1', { dealName: 'x' });
    expect(prisma.booking.update.mock.calls[0][0].data.commissionPct).toBeUndefined();
    expect(fresh.prefillForAgency).not.toHaveBeenCalled();
  });
});

describe('prefillForAgency', () => {
  const svc = (agency: any) => new CommissionSettingsService({
    agency: { findUnique: jest.fn().mockResolvedValue(agency) },
    commissionSetting: { findUnique: jest.fn().mockResolvedValue(null) },
  } as never);

  it('contract / default / expired / no type', async () => {
    expect(await svc({ agencyType: 'company', commissionRatePct: 10, agreementExpiry: null }).prefillForAgency('a')).toEqual({ ratePct: 10, source: 'contract' });
    expect(await svc({ agencyType: 'freelance', commissionRatePct: null }).prefillForAgency('a')).toEqual({ ratePct: 3, source: 'default' });
    expect(await svc({ agencyType: 'company', commissionRatePct: 10, agreementExpiry: new Date('2020-01-01') }).prefillForAgency('a'))
      .toEqual({ ratePct: 8, source: 'expired_default' });
    expect(await svc({ agencyType: null, commissionRatePct: null }).prefillForAgency('a')).toBeNull();
    expect(await svc(null).prefillForAgency('a')).toBeNull();
    expect(await svc({}).prefillForAgency(null)).toBeNull();
  });
});

describe('status names (owner, 2026-09-24)', () => {
  it('Calculated reads Draft, Ready for Payment reads Pending Payment; the rest are unchanged', () => {
    expect(STATUS_LABEL.calculated).toBe('Draft');
    expect(STATUS_LABEL.ready_for_payment).toBe('Pending Payment');
    expect(STATUS_LABEL.rejected).toBe('Rejected');
    expect(STATUS_LABEL.on_hold).toBe('On Hold');
    expect(STATUS_LABEL.reversed).toBe('Reversed');
  });
});
