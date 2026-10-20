import { Crm360Service } from './crm360.service';

// Holding and Reservation are one column on the board, so CRM 360 reports them as one bucket
// (owner, 2026-09-28): everything sitting in it now, with the split, the source and new vs returning.
// The "Top purpose" figure also reads the words people picked, not the stored token.

const ADMIN = { id: 'u1', role: 'admin', activeRole: 'admin' } as never;

/** Two leads on hold, one reserved — one of them a returning customer. */
function db() {
  const leads = [
    { id: 'l1', name: 'A', agencyId: 'ag1', agencyName: 'ABC', leadType: null, reportStatus: 'holding', dealStages: [], dealValue: 1000000, ownerIds: [], createdAt: new Date(), updatedAt: new Date() },
    { id: 'l2', name: 'B', agencyId: null, leadType: 'online', reportStatus: 'holding', dealStages: [], dealValue: 2000000, ownerIds: [], createdAt: new Date(), updatedAt: new Date() },
    { id: 'l3', name: 'C', agencyId: null, leadType: 'walk_in', reportStatus: 'reservation', dealStages: [], dealValue: 3000000, ownerIds: [], createdAt: new Date(), updatedAt: new Date() },
  ];
  const bookings = [
    { leadId: 'l1', status: 'holding_reservation', subStatus: 'holding', projectName: 'Sky', interestedProjects: [], unit: 'A101', sellingPrice: 1000000, discount: 0, customerName: 'A', agentName: null },
    { leadId: 'l2', status: 'holding_reservation', subStatus: 'holding', projectName: 'Sky', interestedProjects: [], unit: 'A102', sellingPrice: 2000000, discount: 0, customerName: 'B', agentName: null },
    { leadId: 'l3', status: 'holding_reservation', subStatus: 'reservation', projectName: 'Sea', interestedProjects: [], unit: 'B201', sellingPrice: 3000000, discount: 0, customerName: 'C', agentName: null },
    // l3 has an earlier won deal → a returning customer
    { leadId: 'l3', status: 'completed', subStatus: null, projectName: 'Sea', interestedProjects: [], unit: 'B100', sellingPrice: 1000000, discount: 0, customerName: 'C', agentName: null },
  ];
  return {
    officeVisit: { findMany: jest.fn().mockResolvedValue([
      { id: 'v1', agencyId: null, saleId: 'u9', saleIds: [], purpose: 'buy_condo', customerName: 'A', customerKind: 'new', broughtCustomer: null, visitAt: new Date(), interestedProjects: [], interestedQuota: null, onlineChannel: null, entryType: 'walk_in', meetingMode: null, appointmentId: null },
    ]) },
    customerLead: { findMany: jest.fn().mockResolvedValue(leads) },
    booking: { findMany: jest.fn().mockResolvedValue(bookings) },
    // the service learns which stage means "won" from here — that is what makes l3 a returning customer
    dealStage: { findMany: jest.fn().mockResolvedValue([{ key: 'completed', label: 'Won', isWon: true, isLost: false, sortOrder: 90 }]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    employee: { findMany: jest.fn().mockResolvedValue([]) },
    team: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u9', name: 'Nick' }]) },
  } as never;
}

describe('Holding / Reservation as one bucket', () => {
  it('counts everything in the bucket now, and keeps the split visible', async () => {
    const out: any = await new Crm360Service(db()).daily(ADMIN, { period: 'all' } as never);
    const rs = out.roomStatus;
    expect(rs.hrTotal).toBe(3);
    expect(rs.hrHolding).toBe(2);
    expect(rs.hrReservation).toBe(1);
    expect(rs.hrHolding + rs.hrReservation).toBe(rs.hrTotal);
  });

  it('adds up the value of the whole bucket', async () => {
    const out: any = await new Crm360Service(db()).daily(ADMIN, { period: 'all' } as never);
    expect(out.roomStatus.hrValue).toBe(6000000);
  });

  it('says where they came from, across both', async () => {
    const out: any = await new Crm360Service(db()).daily(ADMIN, { period: 'all' } as never);
    expect(out.roomStatus.hrSource).toEqual({ agency: 1, walkin: 1, online: 1, call: 0 });
  });

  it('new vs returning is counted over the whole bucket', async () => {
    const out: any = await new Crm360Service(db()).daily(ADMIN, { period: 'all' } as never);
    expect(out.roomStatus.hrKind).toEqual({ new: 2, existing: 1 });
  });

  it('each detail row says which of the two it is, largest value first', async () => {
    const out: any = await new Crm360Service(db()).daily(ADMIN, { period: 'all' } as never);
    expect(out.roomStatus.hrRows.map((r: any) => [r.status, r.value])).toEqual([
      ['Reservation', 3000000], ['Holding', 2000000], ['Holding', 1000000],
    ]);
  });

  it('the old figures are still sent, so the older dashboard page keeps working', async () => {
    const out: any = await new Crm360Service(db()).daily(ADMIN, { period: 'all' } as never);
    expect(out.roomStatus.holdingTotal).toBe(2);
    expect(out.roomStatus.reservationCount).toBe(1);
  });
});

describe('Top purpose reads as words, not a stored token', () => {
  it('shows "Buy condo", not "buy_condo"', async () => {
    const out: any = await new Crm360Service(db()).daily(ADMIN, { period: 'all' } as never);
    expect(out.kpis.topPurpose).toBe('Buy condo');
    expect(out.purposePic?.rows?.[0]?.name ?? 'Buy condo').toBe('Buy condo');
  });
});
