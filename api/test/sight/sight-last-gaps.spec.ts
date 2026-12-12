import 'reflect-metadata';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { matches, table, type Row } from '../management/where';
import { Crm360Service } from '../../src/crm360/crm360.service';
import { AcquisitionService, NOT_YOUR_ACQUISITION_LEAD } from '../../src/acquisition/acquisition.service';
import { AcquisitionController } from '../../src/acquisition/acquisition.controller';
import { assertCanSeeDeal, seesEveryDeal, visibleDealIds, visibleDealWhere } from '../../src/common/deal-visibility';
import { PaymentsService } from '../../src/payments/payments.service';
import { sightService } from '../../src/common/sight-ids';
import { dealSightWhere } from '../../src/deals/deal-sight';

/**
 * The last places the owner's rule of 2026-12-10 had not reached: "every seller can only see this
 * customer and agency list, only if we add him to deals he can see and join activities".
 *
 *   manager, admin, super_admin   everything
 *   the leader set on a team      their own, and the team's (Team.leaderId), whatever their role
 *   everybody else                their own customers and agencies, and those of the deals they are on
 *                                 - a teammate, the closer role and Online Sale included
 *
 * One small company, read through each service's REAL filters (test/management/where.ts runs a
 * Prisma `where` against rows), so each test says what a person FINDS.
 *
 *   Lee    sales, leader of team T1 (Team.leaderId)      Tom   sales, member of T1, not its leader
 *   Sam    sales, no team; closer on Xavier's deal B-sam2  Cleo  closer role, leads no team
 *   Olive  sales by role, Online Sale by position         Boss  manager
 *   Xavier everybody else's seller (nobody under test)
 */

const day = new Date('2026-12-08T03:00:00Z'); // 10:00 in Bangkok
const dateKey = new Date('2026-12-08T00:00:00Z');

const BOSS = { id: 'u-boss', role: 'manager', activeRole: 'manager', name: 'Boss' } as any;
const LEE = { id: 'u-lee', role: 'sales', activeRole: 'sales', employeeId: 'e-lee', name: 'Lee' } as any;
const TOM = { id: 'u-tom', role: 'sales', activeRole: 'sales', employeeId: 'e-tom', name: 'Tom' } as any;
const SAM = { id: 'u-sam', role: 'sales', activeRole: 'sales', employeeId: 'e-sam', name: 'Sam' } as any;
const CLEO = { id: 'u-cleo', role: 'closer', activeRole: 'closer', employeeId: 'e-cleo', name: 'Cleo' } as any;
const OLIVE = { id: 'u-olive', role: 'sales', activeRole: 'sales', employeeId: 'e-olive', name: 'Olive' } as any;
const AGENCY_LOGIN = { id: 'u-ag', role: 'agency_user', activeRole: 'agency_user', name: 'Agency' } as any;

const emp = (id: string, userId: string, name: string, teamId: string | null, position = 'sales') =>
  ({ id, userId, name, teamId, position, isActive: true, photoUrl: null });
const lead = (id: string, p: Row) => ({
  id, ownerIds: [], closerIds: [], teamId: null, name: id, agencyId: null, agencyName: null, leadType: 'walk_in',
  reportStatus: null, dealStages: [], dealValue: 0, status: 'active', dataScope: 'live', createdAt: day, ...p,
});
const deal = (id: string, p: Row) => ({
  id, bookingNo: id, saleId: 'u-xav', closerId: null, createdById: 'u-xav', leadId: null, agencyId: null,
  status: 'first_follow_up', subStatus: null, deletedAt: null, dataScope: 'live', bookingDate: dateKey,
  stageChangedAt: day, createdAt: day, customerName: id, projectName: 'Sea', interestedProjects: [], unit: null,
  sellingPrice: 100, discount: 0, dealName: null, projectId: null, unitIds: [], unitId: null, ...p,
});
const visit = (id: string, p: Row) => ({
  id, visitAt: day, deletedAt: null, saleId: 'u-xav', saleIds: ['u-xav'], createdById: 'u-xav', leadId: null,
  agencyId: null, purpose: 'walk_in,buy_condo', customerName: id, status: 'completed', ...p,
});
const agency = (id: string, employeeId: string) => ({ id, name: id, assignments: [{ isActive: true, employeeId }] });
const prospect = (id: string, p: Row) => ({
  id, agencyName: id, status: 'new_lead', assignedToId: null, recordedById: 'u-boss', createdAt: day, ...p,
});

function world() {
  const rows: Record<string, Row[]> = {
    employee: [
      emp('e-lee', 'u-lee', 'Lee', 'T1'), emp('e-tom', 'u-tom', 'Tom', 'T1'), emp('e-sam', 'u-sam', 'Sam', null),
      emp('e-cleo', 'u-cleo', 'Cleo', 'T2', 'closer'), emp('e-olive', 'u-olive', 'Olive', null, 'online_sale'),
      emp('e-xav', 'u-xav', 'Xavier', 'T2'),
    ],
    team: [
      { id: 'T1', name: 'Team One', leaderId: 'e-lee', isActive: true },
      // Cleo is FILED under T2 and has the closer role, but nobody set them as its leader
      { id: 'T2', name: 'Team Two', leaderId: 'e-xav', isActive: true },
    ],
    user: ['lee', 'tom', 'sam', 'cleo', 'olive', 'xav', 'boss'].map((n) => ({ id: `u-${n}`, name: n, photoUrl: null })),
    customerLead: [
      lead('L-lee', { ownerIds: ['e-lee'], teamId: 'T1' }),
      lead('L-tom', { ownerIds: ['e-tom'], teamId: 'T1' }),
      lead('L-sam', { ownerIds: ['e-sam'] }),
      lead('L-sam2', { ownerIds: ['e-xav'], teamId: 'T2' }), // Xavier's customer; Sam closes its deal
      lead('L-cleo', { ownerIds: ['e-xav'], closerIds: ['e-cleo'], teamId: 'T2' }),
      lead('L-olive', { ownerIds: ['e-olive'], leadType: 'online' }),
      // an online lead that is not Olive's, held for a customer (its report status gives the side)
      lead('L-xav', { ownerIds: ['e-xav'], teamId: 'T2', leadType: 'online', reportStatus: 'holding' }),
    ],
    booking: [
      deal('B-lee', { saleId: 'u-lee', createdById: 'u-lee', leadId: 'L-lee' }),
      deal('B-tom', { saleId: 'u-tom', createdById: 'u-tom', leadId: 'L-tom', agencyId: 'A-tom' }),
      deal('B-sam', { saleId: 'u-sam', createdById: 'u-sam', leadId: 'L-sam' }),
      deal('B-sam2', { closerId: 'u-sam', leadId: 'L-sam2', agencyId: 'A-xav' }),
      deal('B-cleo', { leadId: 'L-cleo', status: 'holding_reservation', subStatus: 'holding' }),
      deal('B-olive', { saleId: 'u-olive', createdById: 'u-olive', leadId: 'L-olive' }),
      deal('B-xav', { leadId: 'L-xav', status: 'holding_reservation', subStatus: 'holding' }),
    ],
    agency: [agency('A-lee', 'e-lee'), agency('A-tom', 'e-tom'), agency('A-sam', 'e-sam'), agency('A-xav', 'e-xav')],
    officeVisit: [
      visit('V-lee', { saleId: 'u-lee', saleIds: ['u-lee'], createdById: 'u-lee' }),
      visit('V-tom', { saleId: 'u-tom', saleIds: ['u-tom'], createdById: 'u-tom' }),
      visit('V-sam', { saleId: 'u-sam', saleIds: ['u-sam'], createdById: 'u-sam' }),
      visit('V-on-sam', { leadId: 'L-sam' }), // Xavier saw Sam's customer
      visit('V-cleo', { leadId: 'L-cleo' }),
      visit('V-olive', { saleId: 'u-olive', saleIds: ['u-olive'], createdById: 'u-olive', purpose: 'online,buy_condo' }),
      visit('V-xav', { leadId: 'L-xav', purpose: 'online,buy_condo' }),
    ],
    dealStage: [
      { key: 'first_follow_up', isWon: false, isLost: false },
      { key: 'holding_reservation', isWon: false, isLost: false },
      { key: 'closed_won', isWon: true, isLost: false },
    ],
    agencyLead: [
      prospect('Q-lee', { assignedToId: 'e-lee' }),
      prospect('Q-tom', { assignedToId: 'e-tom' }),
      prospect('Q-sam', { recordedById: 'u-sam' }),
      prospect('Q-cleo', { assignedToId: 'e-cleo' }),
      prospect('Q-olive', { recordedById: 'u-olive', status: 'contacted' }),
      prospect('Q-xav', { assignedToId: 'e-xav', status: 'contacted' }),
      prospect('Q-unassigned', {}), // recorded by a manager, given to nobody yet
    ],
    dealPaymentSchedule: ['B-lee', 'B-tom', 'B-sam', 'B-xav'].map((b) => ({
      id: `S-${b}`, bookingId: b, seq: 1, label: 'Down Payment', kind: 'down_payment', dueDate: dateKey, amount: 1000,
      cancelledAt: null, transactions: [],
    })),
  };
  const db: Record<string, any> = {};
  for (const [name, list] of Object.entries(rows)) {
    const t = table(list);
    db[name] = {
      ...t, all: list,
      findUnique: t.findFirst,
      update: jest.fn(async (a: Row) => ({ ...list.find((r) => matches(r, a.where)), ...a.data })),
    };
  }
  return new Proxy(db, {
    get: (target, name: string) => target[name] ?? { ...table([]), findUnique: async () => null },
  }) as any;
}

const ids = (xs: { id: string }[]) => xs.map((x) => x.id).sort();

// ── the shared sight these rest on ────────────────────────────────────────────

describe('the sight each person has (common/customer-sight.ts)', () => {
  const dealsOf = async (u: any) => {
    const db = world();
    const where = dealSightWhere(db, await sightService(db).sightFor(u));
    const w = await where;
    return db.booking.all.filter((b: Row) => !w || matches(b, w)).map((b: Row) => b.id).sort();
  };
  it('the leader set on a team sees the team\'s deals; the teammate only their own', async () => {
    expect(await dealsOf(LEE)).toEqual(['B-lee', 'B-tom']);
    expect(await dealsOf(TOM)).toEqual(['B-tom']);
  });
  it('a seller sees their own and the deals they were added to; the closer role and Online Sale their own', async () => {
    expect(await dealsOf(SAM)).toEqual(['B-sam', 'B-sam2']);
    expect(await dealsOf(CLEO)).toEqual(['B-cleo']);
    expect(await dealsOf(OLIVE)).toEqual(['B-olive']);
  });
  it('a manager every one', async () => {
    expect(await dealsOf(BOSS)).toHaveLength(7);
  });
});

// ── gap 1: GET /crm360 ────────────────────────────────────────────────────────

describe('GET /crm360 - every figure and list is the reader\'s sight', () => {
  const run = async (u: any) => {
    const r: any = await new Crm360Service(world()).daily(u, { dateFrom: '2026-12-08', dateTo: '2026-12-08' });
    // a read that failed would read as a zero here: every one must have run
    expect(r.incomplete).toBe(false);
    return r;
  };
  const shown = (r: any) => ({
    visitors: r.kpis.totalVisitors,
    opportunities: r.kpis.opportunities,
    onlineLeads: r.onlineLeads.map((l: Row) => l.id).sort(),
    holding: r.roomStatus.hrRows.map((h: Row) => h.id).sort(),
  });

  it('a manager: the whole company', async () => {
    expect(shown(await run(BOSS))).toEqual({
      visitors: 7, opportunities: 7, onlineLeads: ['L-olive', 'L-xav'], holding: ['B-cleo', 'B-xav'],
    });
  });
  it('the team leader: their own and their team\'s', async () => {
    expect(shown(await run(LEE))).toEqual({ visitors: 2, opportunities: 2, onlineLeads: [], holding: [] });
  });
  it('NEGATIVE - a teammate: their own only, not the leader\'s', async () => {
    expect(shown(await run(TOM))).toEqual({ visitors: 1, opportunities: 1, onlineLeads: [], holding: [] });
  });
  it('a seller: their own, the visit about their customer, and the deal they were added to', async () => {
    expect(shown(await run(SAM))).toEqual({ visitors: 2, opportunities: 2, onlineLeads: [], holding: [] });
  });
  it('NEGATIVE - the closer role is not company-wide: what Cleo closes, nothing else', async () => {
    expect(shown(await run(CLEO))).toEqual({ visitors: 1, opportunities: 1, onlineLeads: [], holding: ['B-cleo'] });
  });
  it('NEGATIVE - Online Sale sees every online lead on Online Leads only; here, their own', async () => {
    expect(shown(await run(OLIVE))).toEqual({ visitors: 1, opportunities: 1, onlineLeads: ['L-olive'], holding: [] });
  });
});

// ── gap 2: acquisition (prospective agencies) ────────────────────────────────

describe('acquisition leads - list, dashboard and every :id route', () => {
  const setup = () => {
    const db = world();
    const svc = new AcquisitionService(db);
    return { db, svc, ctl: new AcquisitionController(svc) };
  };

  it.each([
    ['a manager', BOSS, ['Q-cleo', 'Q-lee', 'Q-olive', 'Q-sam', 'Q-tom', 'Q-unassigned', 'Q-xav']],
    ['the team leader', LEE, ['Q-lee', 'Q-tom']],
    ['a teammate', TOM, ['Q-tom']],
    ['a seller', SAM, ['Q-sam']],
    ['the closer role', CLEO, ['Q-cleo']],
    ['Online Sale', OLIVE, ['Q-olive']],
  ])('%s: the list and the dashboard count the same leads', async (_who, u, want) => {
    const { ctl } = setup();
    expect(ids(await ctl.list(u, {}))).toEqual(want);
    const dash = await ctl.dashboard(u);
    expect(dash.total).toBe(want.length);
  });

  it('NEGATIVE - the dashboard was the company\'s for everybody: a seller no longer reads other sellers\' counts', async () => {
    const { ctl } = setup();
    expect((await ctl.dashboard(SAM)).byStatus.contacted).toBe(0);
    expect((await ctl.dashboard(BOSS)).byStatus.contacted).toBe(2);
  });

  it('NEGATIVE - another seller\'s lead: every write is refused before anything is written', async () => {
    const { db, ctl } = setup();
    const writes: [string, () => Promise<unknown>][] = [
      ['update', () => ctl.update(TOM, 'Q-lee', { notes: 'x' })],
      ['assign', () => ctl.assign(TOM, 'Q-lee', { employeeId: 'e-tom' })],
      ['status', () => ctl.updateStatus(TOM, 'Q-lee', { newStatus: 'contacted' })],
      ['qualify', () => ctl.qualify(TOM, 'Q-lee', { result: 'qualified' })],
      ['contacts', () => ctl.addContact(TOM, 'Q-lee', { contactDate: '2026-12-08' })],
      ['appointments', () => ctl.addAppointment(TOM, 'Q-lee', { apptDate: '2026-12-08' })],
      ['site-visits', () => ctl.addSiteVisit(TOM, 'Q-lee', {})],
      ['evaluation', () => ctl.saveEvaluation(TOM, 'Q-lee', {})],
      ['approval', () => ctl.saveApproval('Q-lee', TOM, { decision: 'approved' })],
      ['agreement', () => ctl.saveAgreement(TOM, 'Q-lee', {})],
      ['onboarding', () => ctl.saveOnboarding(TOM, 'Q-lee', { checklist: {} })],
      ['training', () => ctl.saveTraining(TOM, 'Q-lee', {})],
      ['marketing', () => ctl.addMarketing(TOM, 'Q-lee', {})],
      ['first-sale', () => ctl.firstSale(TOM, 'Q-lee', {})],
      ['open', () => ctl.findOne(TOM, 'Q-lee')],
    ];
    for (const [name, write] of writes) {
      await expect(write().catch((e: Error) => Promise.reject(new Error(`${name}: ${e.message}`))))
        .rejects.toThrow(`${name}: ${NOT_YOUR_ACQUISITION_LEAD}`);
    }
    expect(db.agencyLead.update).not.toHaveBeenCalled();
    // the closer role and Online Sale get no further
    await expect(ctl.assign(CLEO, 'Q-xav', { employeeId: 'e-cleo' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctl.updateStatus(OLIVE, 'Q-xav', { newStatus: 'rejected' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.agencyLead.update).not.toHaveBeenCalled();
  });

  it('their own lead, and the team leader\'s team lead, are worked as before; a manager any', async () => {
    const { db, ctl } = setup();
    await ctl.update(TOM, 'Q-tom', { notes: 'Called back' });
    await ctl.updateStatus(LEE, 'Q-tom', { newStatus: 'contacted' });
    await ctl.assign(BOSS, 'Q-unassigned', { employeeId: 'e-sam' });
    expect(db.agencyLead.update.mock.calls.map((c: Row[]) => c[0].where.id)).toEqual(['Q-tom', 'Q-tom', 'Q-unassigned']);
  });

  it('a lead that does not exist is still "not found", not "not yours"', async () => {
    await expect(setup().ctl.update(TOM, 'Q-gone', {})).rejects.toBeInstanceOf(NotFoundException);
  });
});

// ── gap 3: common/deal-visibility.ts asks the board's rule ─────────────────────

describe('deal-visibility (Payments, Commission, Visits, hold follow-ups) agrees with the deals board', () => {
  it('the same deals as the board, for every person', async () => {
    for (const u of [LEE, TOM, SAM, CLEO, OLIVE]) {
      const db = world();
      const board = await dealSightWhere(db, await sightService(db).sightFor(u));
      const mine = await visibleDealWhere(db, u);
      expect([u.name, mine]).toEqual([u.name, board]);
      expect((await visibleDealIds(db, u)).sort()).toEqual(db.booking.all.filter((b: Row) => matches(b, board!)).map((b: Row) => b.id).sort());
    }
  });

  it('the team leader opens a teammate\'s deal (refused before 2026-12-10\'s board rule reached here)', async () => {
    await expect(assertCanSeeDeal(world(), LEE, 'B-tom')).resolves.toBeUndefined();
  });

  it('NEGATIVE - the teammate does not open the leader\'s deal; the closer role and Online Sale only theirs', async () => {
    await expect(assertCanSeeDeal(world(), TOM, 'B-lee')).rejects.toThrow(/not one of your deals/);
    await expect(assertCanSeeDeal(world(), CLEO, 'B-xav')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(assertCanSeeDeal(world(), OLIVE, 'B-xav')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(assertCanSeeDeal(world(), CLEO, 'B-cleo')).resolves.toBeUndefined();
  });

  it('a seller opens the deal they were added to; a deal that is gone is "no longer exists"', async () => {
    await expect(assertCanSeeDeal(world(), SAM, 'B-sam2')).resolves.toBeUndefined();
    await expect(assertCanSeeDeal(world(), SAM, 'B-gone')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a manager every deal, on either of their roles; an agency login none', async () => {
    expect(seesEveryDeal(BOSS)).toBe(true);
    expect(seesEveryDeal({ ...BOSS, activeRole: 'sales' })).toBe(true); // the role switcher does not shrink it
    expect(seesEveryDeal(CLEO)).toBe(false);
    expect(await visibleDealWhere(world(), BOSS)).toBeNull();
    await expect(assertCanSeeDeal(world(), BOSS, 'B-xav')).resolves.toBeUndefined();
    await expect(assertCanSeeDeal(world(), AGENCY_LOGIN, 'B-xav')).rejects.toThrow(/agency accounts/);
  });

  it('the Payments list: the team leader has the team\'s deals, a teammate their own, a manager all', async () => {
    const list = async (u: any) => (await new PaymentsService(world(), {} as never, {} as never).outstanding(u)).map((r: Row) => r.dealId).sort();
    expect(await list(LEE)).toEqual(['B-lee', 'B-tom']);
    expect(await list(TOM)).toEqual(['B-tom']);
    expect(await list(SAM)).toEqual(['B-sam']);
    expect(await list(BOSS)).toEqual(['B-lee', 'B-sam', 'B-tom', 'B-xav']);
  });
});
