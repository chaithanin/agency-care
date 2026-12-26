import { AgencyService } from '../../src/agency/agency.service';

/**
 * A database for the Agency Performance tests: it answers the `findMany` calls the report makes
 * (`performanceCustomersAll` and the seller lookups) from plain rows, the way Prisma would, and keeps
 * every call so a test can read what was asked. No SQL: the report counts customers in Node since
 * 2026-12-26, and a `$queryRaw` call fails the test.
 */
export type Row = Record<string, any>;

export interface FakeData {
  agencies?: Row[];
  staff?: Row[];
  stages?: Row[];
  projects?: Row[];
  /** Every lead: those with an agency are the report's own, the rest are found only by id. */
  leads?: Row[];
  /** Office visits where the agency brought a customer. */
  visits?: Row[];
  /** Attended appointments. */
  appointments?: Row[];
  /** The office visits of appointments (`appointmentId`, `agencyId`, `broughtCustomer`). */
  arrivals?: Row[];
  deals?: Row[];
  venio?: Row[];
  employees?: Row[];
  users?: Row[];
  assignments?: Row[];
}

/** The deal board's stages as seeded (prisma.service.ts): only Completed is won, Cancelled is lost. */
export const STAGES = [
  { key: 'register_only', label: 'Register Only', sortOrder: 10, isWon: false, isLost: false },
  { key: 'sent_quotation', label: 'Sent Quotation', sortOrder: 30, isWon: false, isLost: false },
  { key: 'meet_closer', label: 'Meet Closer', sortOrder: 50, isWon: false, isLost: false },
  { key: 'negotiation', label: 'Negotiation', sortOrder: 65, isWon: false, isLost: false },
  { key: 'reserve', label: 'Reservation', sortOrder: 70, isWon: false, isLost: false },
  { key: 'booking_request', label: 'Booking Request', sortOrder: 75, isWon: false, isLost: false },
  { key: 'booking', label: 'Booking', sortOrder: 80, isWon: false, isLost: false },
  { key: 'deposit', label: 'Deposit', sortOrder: 90, isWon: false, isLost: false },
  { key: 'contract', label: 'Contract', sortOrder: 100, isWon: false, isLost: false },
  { key: 'transfer', label: 'Transfer', sortOrder: 110, isWon: false, isLost: false },
  { key: 'completed', label: 'Completed', sortOrder: 120, isWon: true, isLost: false },
  { key: 'cancelled', label: 'Cancelled', sortOrder: 130, isWon: false, isLost: true },
];

const inList = (where: Row | undefined, field: string): string[] | null => where?.[field]?.in ?? null;

export function fakeDb(data: FakeData) {
  const calls: Record<string, Row[]> = {};
  const log = (name: string, args: Row) => { (calls[name] ??= []).push(args); };
  const leads = data.leads ?? [];
  const employees = data.employees ?? [];
  const db = {
    $queryRaw: async () => { throw new Error('the performance report runs no SQL of its own'); },
    agency: { findMany: async (a: Row) => { log('agency', a); return data.agencies ?? []; } },
    agencyStaff: { findMany: async (a: Row) => { log('agencyStaff', a); return data.staff ?? []; } },
    dealStage: { findMany: async (a: Row) => { log('dealStage', a); return data.stages ?? STAGES; } },
    project: { findMany: async (a: Row) => { log('project', a); return data.projects ?? []; } },
    customerLead: {
      findMany: async (a: Row) => {
        log('customerLead', a);
        const ids = inList(a.where, 'id');
        return ids ? leads.filter((l) => ids.includes(l.id)) : leads.filter((l) => l.agencyId);
      },
    },
    officeVisit: {
      findMany: async (a: Row) => {
        log('officeVisit', a);
        return a.where?.appointmentId ? data.arrivals ?? [] : data.visits ?? [];
      },
    },
    appointment: { findMany: async (a: Row) => { log('appointment', a); return data.appointments ?? []; } },
    booking: { findMany: async (a: Row) => { log('booking', a); return data.deals ?? []; } },
    venioDeal: {
      findMany: async (a: Row) => {
        log('venioDeal', a);
        const nos = inList(a.where, 'dealNo') ?? [];
        return (data.venio ?? []).filter((v) => nos.includes(v.dealNo));
      },
    },
    agencyAssignment: { findMany: async (a: Row) => { log('agencyAssignment', a); return data.assignments ?? []; } },
    employee: {
      findMany: async (a: Row) => {
        log('employee', a);
        const ids = inList(a.where, 'id');
        if (ids) return employees.filter((e) => ids.includes(e.id));
        const typed = a.where?.name?.contains;
        if (typed) return employees.filter((e) => e.isActive !== false && e.name.toLowerCase().includes(String(typed).toLowerCase()));
        return employees.filter((e) => e.isActive !== false);
      },
      findFirst: async (a: Row) => {
        log('employee.findFirst', a);
        const [byId, byUser] = a.where.OR;
        return employees.find((e) => e.id === byId.id || (e.userId && e.userId === byUser.userId)) ?? null;
      },
    },
    user: {
      findMany: async (a: Row) => {
        log('user', a);
        const ids = inList(a.where, 'id') ?? [];
        return (data.users ?? []).filter((u) => ids.includes(u.id));
      },
    },
  };
  return { db, calls };
}

export const serviceOn = (db: unknown) =>
  new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);

/**
 * Three agencies, the cases the owner's screenshot turned on (dates in UTC; Bangkok is 7 hours ahead):
 *
 *   Siam Homes      Somchai: registered 2025-03, then BOOKED 2 units on his lead (sold)
 *                   Mali: registered 2026-02, her only deal CANCELLED (brought, not sold)
 *                   Kanya: an office visit in 2026-05, nothing else
 *   Bangkok Realty  Ann: registered 2025-07, a Reservation and a cancelled deal - TWO deals, ONE customer
 *                   Bob: a Venio deal with no date at all, placed by its expected close (2024-06)
 *   Pattaya Living  Chai: imported with no registration date, his imported deal Completed (sold, undated)
 *                   Dao: an attended appointment in 2026-04 where she came in
 *
 * Expected: Siam 2025:1 2026:2 (3), sold 2 units; Bangkok 2024:1 2025:1 (2), nothing sold; Pattaya
 * 2026:1 (1), Chai undated. Grand total 6; one undated, one proxy-dated.
 */
export const SAMPLE: FakeData = {
  agencies: [
    { id: 'siam', name: 'Siam Homes', code: 'SH', phone: '021111111', whatsapp: null },
    { id: 'bkk', name: 'Bangkok Realty', code: 'BR', phone: null, whatsapp: null },
    { id: 'pty', name: 'Pattaya Living', code: 'PL', phone: null, whatsapp: null },
  ],
  staff: [{ agencyId: 'siam', phone: '0899999999' }],
  projects: [{ id: 'p-oly', name: 'Olympus' }, { id: 'p-ann', name: 'Annex' }],
  leads: [
    { id: 'l-somchai', name: 'Somchai', mobile: '0811111111', agencyId: 'siam', ownerIds: ['e-ann'], closerIds: ['e-ben'], interestedProjects: [], createdAt: '2025-03-10T03:00:00Z' },
    { id: 'l-mali', name: 'Mali', mobile: '0822222222', agencyId: 'siam', ownerIds: ['e-cat'], closerIds: [], interestedProjects: ['Annex'], createdAt: '2026-02-01T03:00:00Z' },
    { id: 'l-ann', name: 'Ann Customer', mobile: '0833333333', agencyId: 'bkk', ownerIds: ['e-ann'], closerIds: [], interestedProjects: [], createdAt: '2025-07-01T03:00:00Z' },
    { id: 'l-chai', name: 'Chai', mobile: '0844444444', agencyId: 'pty', ownerIds: [], closerIds: [], ownerName: 'Old Venio Seller', interestedProjects: [], createdAt: '2026-11-01T03:00:00Z', importedAt: '2026-11-01T03:00:00Z', dataSource: 'venio_import' },
  ],
  visits: [
    { id: 'v-kanya', agencyId: 'siam', broughtCustomer: 'yes', visitAt: '2026-05-05T04:00:00Z', customerName: 'Kanya', customerPhone: '0855555555', leadId: null, appointmentId: null, saleId: 'u-cat', saleIds: [], closerId: null, interestedProjects: [], visitProjectIds: ['p-oly'], projectId: null },
  ],
  appointments: [
    { id: 'a-dao', agencyId: 'pty', status: 'completed', bringsCustomer: 'yes', startTime: '2026-04-02T03:00:00Z', apptDate: '2026-04-02', customerName: 'Dao', leadId: null, saleId: 'u-ann', closerId: null, coSaleIds: [], projectId: 'p-oly', projectName: null },
  ],
  arrivals: [],
  deals: [
    { id: 'd-somchai', agencyId: 'siam', status: 'booking', leadId: 'l-somchai', customerName: 'Somchai', customerPhone: '0811111111', agentPhone: '0899999999', unitCount: 2, createdAt: '2025-04-01T03:00:00Z', projectId: 'p-oly', projectName: null, unit: 'A-1201', bookingNo: 'BK-001', dealName: 'Somchai A1201', saleId: 'u-ann', closerId: 'u-ben' },
    { id: 'd-mali', agencyId: 'siam', status: 'cancelled', leadId: 'l-mali', customerName: 'Mali', customerPhone: null, unitCount: 1, createdAt: '2026-03-01T03:00:00Z', projectId: 'p-ann', projectName: null, unit: 'B-5', bookingNo: 'BK-002', saleId: 'u-cat', closerId: null },
    { id: 'd-ann-1', agencyId: 'bkk', status: 'reserve', leadId: 'l-ann', customerName: 'Ann Customer', unitCount: 1, createdAt: '2025-08-01T03:00:00Z', projectId: 'p-oly', saleId: 'u-ann' },
    { id: 'd-ann-2', agencyId: 'bkk', status: 'cancelled', leadId: 'l-ann', customerName: 'Ann Customer', unitCount: 1, createdAt: '2025-09-01T03:00:00Z', projectId: 'p-oly', saleId: 'u-ann' },
    { id: 'd-bob', agencyId: 'bkk', status: 'negotiation', leadId: null, customerName: 'Bob', customerPhone: '0866666666', unitCount: 1, createdAt: '2026-11-01T03:00:00Z', source: 'venio', venioDealNo: 'V1', projectId: null, projectName: 'Olympus', saleId: null, importedSellerName: 'Harry Smith' },
    { id: 'd-chai', agencyId: 'pty', status: 'completed', leadId: 'l-chai', customerName: 'Chai', unitCount: 1, createdAt: '2026-11-01T03:00:00Z', importedAt: '2026-11-01T03:00:00Z', dataSource: 'venio_import', source: 'venio', venioDealNo: 'V2', projectId: 'p-oly', saleId: null },
  ],
  venio: [{ dealNo: 'V1', expectedCloseDate: '2024-06-01T00:00:00Z' }, { dealNo: 'V2', expectedCloseDate: null }],
  employees: [
    { id: 'e-ann', userId: 'u-ann', name: 'Ann Seller', code: 'S1', position: 'sales', isActive: true, team: { name: 'North' } },
    { id: 'e-ben', userId: 'u-ben', name: 'Ben Closer', code: 'S2', position: 'closer', isActive: true, team: null },
    { id: 'e-cat', userId: 'u-cat', name: 'Cat Seller', code: 'S3', position: 'sales', isActive: true, team: { name: 'South' } },
  ],
  users: [{ id: 'u-ann', name: 'Ann Seller' }, { id: 'u-ben', name: 'Ben Closer' }, { id: 'u-cat', name: 'Cat Seller' }],
  assignments: [
    { agencyId: 'siam', employee: { id: 'e-ann', name: 'Ann Seller' } },
    { agencyId: 'bkk', employee: { id: 'e-cat', name: 'Cat Seller' } },
  ],
};
