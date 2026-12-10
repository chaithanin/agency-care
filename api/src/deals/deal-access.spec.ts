import { ForbiddenException } from '@nestjs/common';
import { DealsService } from './deals.service';

/**
 * Who may work a deal they did not personally own.
 *
 * A deal has ONE `saleId`, but several people are often on it: the "Sales (assigned)" picker writes
 * to the linked LEAD's `ownerIds`. Reading always honoured that; three write paths carried an older,
 * stricter copy of the rule that did not, so a co-sale could open a deal and then be refused on save
 * with "This is not your deal". These tests pin the one rule in place.
 *
 * Since the owner's 2026-12-10 rule that one rule is the shared sight (deals/deal-sight.ts on top of
 * common/customer-sight.ts), and a refusal is a 403 with the shared words, not a 400.
 */

const SALES = { id: 'u-anna', name: 'Anna', role: 'sales', activeRole: 'sales', employeeId: 'e-anna' } as never;
const MANAGER = { id: 'u-mgr', name: 'Manager', role: 'manager', activeRole: 'manager' } as never;

// Osman is the deal's salesperson; Anna is a co-sale on the linked lead.
const DEAL = {
  id: 'd1', bookingNo: 'BK-20260917-01', saleId: 'u-osman', closerId: null, createdById: 'u-osman',
  leadId: 'lead1', deletedAt: null, status: 'open', subStatus: null,
};

function prismaMock(over: Record<string, any> = {}) {
  const base: any = {
    booking: { findUnique: jest.fn().mockResolvedValue(DEAL), findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
    employee: {
      findUnique: jest.fn().mockResolvedValue({ id: 'e-anna', teamId: null, position: 'sales' }),
      findFirst: jest.fn().mockResolvedValue({ id: 'e-anna', teamId: null, position: 'sales' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    team: { findMany: jest.fn().mockResolvedValue([]) }, // Anna leads no team
    customerLead: { findUnique: jest.fn().mockResolvedValue({ ownerIds: ['e-anna'], closerIds: [] }), findMany: jest.fn().mockResolvedValue([]) },
    dealStage: { findUnique: jest.fn().mockResolvedValue({ key: 'open', isWon: false, isLost: false }) },
  };
  return Object.assign(base, over);
}

const audit = { log: jest.fn() } as never;
const realtime = { emitChange: jest.fn() } as never;
const notify = { createInApp: jest.fn().mockResolvedValue(undefined) } as never;
const commission = { onDealSold: jest.fn().mockResolvedValue(0), recalculate: jest.fn().mockResolvedValue(0) } as never;

const make = (db: any) => new DealsService(db, audit, realtime, notify, commission);
const access = (svc: DealsService, user: unknown, deal: unknown) =>
  (svc as unknown as { assertDealAccess: (u: unknown, d: unknown) => Promise<void> }).assertDealAccess(user, deal);

describe('who may work a deal', () => {
  it('lets a co-sale through — assigned to the lead, not named on the deal', async () => {
    await expect(access(make(prismaMock()), SALES, DEAL)).resolves.toBeUndefined();
  });

  it('lets a co-closer through the same way', async () => {
    const db = prismaMock();
    db.customerLead.findUnique.mockResolvedValue({ ownerIds: [], closerIds: ['e-anna'] });
    await expect(access(make(db), SALES, DEAL)).resolves.toBeUndefined();
  });

  it('lets the deal’s own salesperson and any manager through', async () => {
    const svc = make(prismaMock());
    await expect(access(svc, { ...(SALES as object), id: 'u-osman' }, DEAL)).resolves.toBeUndefined();
    await expect(access(svc, MANAGER, DEAL)).resolves.toBeUndefined();
  });

  it('still refuses someone with no connection to the deal', async () => {
    const db = prismaMock();
    db.customerLead.findUnique.mockResolvedValue({ ownerIds: ['e-someone-else'], closerIds: [] });
    await expect(access(make(db), SALES, DEAL)).rejects.toThrow(ForbiddenException);
  });

  it('refuses when the deal has no lead to be assigned to', async () => {
    await expect(access(make(prismaMock()), SALES, { ...DEAL, leadId: null })).rejects.toThrow(/not your deal/);
  });

  it('refuses a salesperson who has no employee record — nothing to match against', async () => {
    const db = prismaMock();
    db.employee.findUnique.mockResolvedValue(null);
    db.employee.findFirst.mockResolvedValue(null);
    await expect(access(make(db), SALES, DEAL)).rejects.toThrow(/not your deal/);
  });
});

describe('the write paths use that rule', () => {
  it('update() consults the linked lead instead of stopping at saleId', async () => {
    const db = prismaMock();
    db.booking.update.mockResolvedValue({ ...DEAL, objection: 'price' });
    const svc = make(db);

    // Anna edits Osman's deal. Before the fix this threw "This is not your deal".
    await svc.update(SALES, 'd1', { objection: 'price' }).catch(() => undefined);

    expect(db.customerLead.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'lead1' } }),
    );
    expect(db.booking.update).toHaveBeenCalled();
  });

  it('moveStage() does too', async () => {
    const db = prismaMock();
    db.booking.update.mockResolvedValue({ ...DEAL, status: 'first_follow_up' });
    const svc = make(db);

    await svc.moveStage(SALES, 'd1', 'first_follow_up').catch(() => undefined);

    expect(db.customerLead.findUnique).toHaveBeenCalled();
  });

  it('convertToSoldDeal() is deliberately NOT widened — creating a sale stays with the deal owner', async () => {
    const db = prismaMock();
    await expect(svcConvert(db)).rejects.toThrow(/salesperson, its closer or a manager/);
  });
});

function svcConvert(db: unknown) {
  return make(db).convertToSoldDeal(SALES, 'd1', {} as never);
}
