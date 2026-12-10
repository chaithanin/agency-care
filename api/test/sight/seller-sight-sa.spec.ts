import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { matches, table, type Row } from '../management/where';
import { SearchService } from '../../src/search/search.service';
import { SaleAssessmentService } from '../../src/sale-assessment/sale-assessment.service';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';
import { ConversationLogService } from '../../src/conversation-log/conversation-log.service';
import { LineContactService } from '../../src/line-contact/line-contact.service';
import { WorkflowService } from '../../src/automation/automation.service';
import { OfficeVisitService } from '../../src/office-visit/office-visit.service';
import { VenioService } from '../../src/venio/venio.service';
import { MeetingsService } from '../../src/meetings/meetings.service';
import { HomeService } from '../../src/home/home.service';
import { Crm360Service } from '../../src/crm360/crm360.service';
import { dealSightWhere, officeVisitSightWhere, sightIds } from '../../src/common/sight-ids';
import type { Sight } from '../../src/common/customer-sight';

/**
 * Owner, 2026-12-10: "every seller can only see this customer and agency list, only if we add him to
 * deals he can see and join activities". Managers see everything; anyone else their own customers
 * and agencies, the team's only if they lead it, and those of the deals they are on.
 *
 * Each route below handed a seller other sellers' customers or agencies (names, phones, notes,
 * visits). The same small company is read through the REAL filters each service writes, so these say
 * what a seller FINDS, not which query was written.
 */

const BOSS = { id: 'u-boss', role: 'manager', name: 'Boss' } as never;
const ME = { id: 'u-me', role: 'sales', employeeId: 'e-me', name: 'Me' } as never;

const day = new Date('2026-12-08T03:00:00Z');
const lastWeek = new Date('2026-12-02T00:00:00Z');
const lead = (id: string, owner: string, name: string, phone: string): Row =>
  ({ id, ownerIds: [owner], closerIds: [], teamId: null, name, firstName: null, lastName: null, companyName: null, email: `${id}@x.th`, phone, mobile: null, primaryType: 'lead', agencyName: null, createdAt: day });
const agency = (id: string, owner: string, name: string, code: string): Row =>
  ({ id, name, code, phone: '076000000', email: `${id}@agency.th`, contactName: 'Khun A', managerName: 'Manager', ownerName: null, lineId: null, status: 'active', province: 'Phuket', updatedAt: day, assignments: [{ isActive: true, employeeId: owner }] });

function world(extra: Record<string, Row[]> = {}) {
  const rows: Record<string, Row[]> = {
    employee: [
      { id: 'e-me', userId: 'u-me', name: 'Me', isActive: true, teamId: null, position: null, photoUrl: null },
      { id: 'e-other', userId: 'u-other', name: 'Other', isActive: true, teamId: null, position: null, photoUrl: null },
    ],
    team: [],
    customerLead: [
      lead('L-mine', 'e-me', 'Mine Customer', '0811111111'),
      lead('L-other', 'e-other', 'Other Customer', '0822222222'),
      lead('L-deal', 'e-other', 'Deal Customer', '0833333333'),
    ],
    agency: [agency('A-mine', 'e-me', 'Mine Realty', 'AM'), agency('A-other', 'e-other', 'Other Realty', 'AO')],
    booking: [
      // the seller was added to this deal; its customer is another seller's
      { id: 'B-deal', saleId: 'u-me', closerId: null, createdById: 'u-boss', leadId: 'L-deal', agencyId: null, deletedAt: null, dataScope: 'live', bookingNo: 'BK1', dealName: null, customerName: 'Deal Customer', bookingDate: lastWeek, createdAt: day, status: 'booked', projectName: 'Sea', sellingPrice: 100 },
      { id: 'B-other', saleId: 'u-other', closerId: null, createdById: 'u-other', leadId: 'L-other', agencyId: 'A-other', deletedAt: null, dataScope: 'live', bookingNo: 'BK2', dealName: null, customerName: 'Other Customer', bookingDate: lastWeek, createdAt: day, status: 'booked', projectName: 'Sea', sellingPrice: 200 },
    ],
    project: [], user: [{ id: 'u-me', name: 'Me', photoUrl: null }, { id: 'u-other', name: 'Other', photoUrl: null }], saleAssessment: [],
    ...extra,
  };
  const db: Record<string, any> = {};
  for (const [name, list] of Object.entries(rows)) {
    const t = table(list);
    db[name] = { ...t, findUnique: t.findFirst, all: list };
  }
  return new Proxy(db, {
    get: (target, name: string) => target[name] ?? { ...table([]), findUnique: async () => null },
  }) as any;
}

const SELLER: Sight = { all: false, employeeIds: ['e-me'], userIds: ['u-me'], teamIds: [], dealLeadIds: ['L-deal'], dealAgencyIds: [] };

describe('the ids behind a sight', () => {
  it('are the customers and agencies the shared rule finds, and a deal or a visit is in sight through them', async () => {
    const ids = await sightIds(world(), SELLER);
    expect(ids).toMatchObject({ all: false, leadIds: ['L-mine', 'L-deal'], agencyIds: ['A-mine'] });
    const deals = world().booking.all.filter((b: Row) => matches(b, dealSightWhere(ids)!));
    expect(deals.map((b: Row) => b.id)).toEqual(['B-deal']);
  });
  it('NEGATIVE - an agency visit about another seller\'s customer is not opened by the agency', async () => {
    const ids = await sightIds(world(), SELLER);
    const w = officeVisitSightWhere(ids)!;
    expect(matches({ saleId: 'u-x', saleIds: [], createdById: 'u-x', leadId: null, agencyId: 'A-mine' }, w)).toBe(true);
    expect(matches({ saleId: 'u-x', saleIds: [], createdById: 'u-x', leadId: 'L-other', agencyId: 'A-mine' }, w)).toBe(false);
    expect(matches({ saleId: 'u-x', saleIds: ['u-me'], createdById: 'u-x', leadId: 'L-other', agencyId: null }, w)).toBe(true);
  });
  it('a manager has no limit', async () => {
    expect(await sightIds(world(), { all: true })).toEqual({ all: true });
  });
});

describe('GET /search', () => {
  it('a seller finds their own customers, their deal\'s, and their agencies — nobody else\'s', async () => {
    const svc = new SearchService(world());
    const hits = await svc.search('Customer', ME);
    expect(hits.filter((h) => h.type === 'customer').map((h) => h.title)).toEqual(['Mine Customer', 'Deal Customer']);
    expect((await svc.search('BK', ME)).filter((h) => h.type === 'deal').map((h) => h.id)).toEqual(['B-deal']);
    expect((await svc.search('Realty', ME)).filter((h) => h.type === 'agency').map((h) => h.title)).toEqual(['Mine Realty']);
    // a phone number is no way round it
    expect(await svc.search('0822222222', ME)).toEqual([]);
  });
  it('a manager finds every one', async () => {
    const hits = await new SearchService(world()).search('Customer', BOSS);
    expect(hits.filter((h) => h.type === 'customer')).toHaveLength(3);
  });
});

describe('GET /sale-assessments/lookup', () => {
  it('a seller rates their own customers and agencies only', async () => {
    const svc = new SaleAssessmentService(world(), {} as never);
    expect((await svc.lookup(ME, 'customer', 'Customer')).map((r: Row) => r.id).sort()).toEqual(['L-deal', 'L-mine']);
    expect((await svc.lookup(ME, 'agency', 'Realty')).map((r: Row) => r.id)).toEqual(['A-mine']);
    expect(await svc.lookup(ME, 'customer', '0822')).toEqual([]);
    expect(await svc.lookup(BOSS, 'agency', 'Realty')).toHaveLength(2);
  });
});

describe('POST /customer-leads/check-duplicate and GET /customer-leads/all-contacts', () => {
  const svc = (db = world()) => new CustomerLeadService(db as never, undefined as never, undefined as never);
  it('still says the number is taken, and by whom — but not another seller\'s customer\'s number', async () => {
    const other = await svc().checkDuplicate({ firstName: 'Somchai', phone: '0822222222' }, SELLER);
    expect(other.phoneDuplicates).toEqual([{ id: 'L-other', name: 'Other Customer', phone: '' }]);
    const mine = await svc().checkDuplicate({ firstName: 'Somchai', phone: '0811111111' }, SELLER);
    expect(mine.phoneDuplicates).toEqual([{ id: 'L-mine', name: 'Mine Customer', phone: '0811111111' }]);
    const boss = await svc().checkDuplicate({ firstName: 'Somchai', phone: '0822222222' }, { all: true });
    expect(boss.phoneDuplicates[0].phone).toBe('0822222222');
  });
  it('the Contacts page lists the contact people of customers in sight and the agencies in sight', async () => {
    const contact = (id: string, leadId: string) => ({ id, customerLeadId: leadId, kind: 'contact', data: { name: `Contact of ${leadId}`, phone: '09' }, updatedAt: day });
    const db = world({ customerRecord: [contact('c1', 'L-mine'), contact('c2', 'L-other'), contact('c3', 'L-deal')] });
    const rows = await svc(db).allContacts({ sight: SELLER });
    expect(rows.map((r: Row) => r.id).sort()).toEqual(['ag-A-mine', 'c1', 'c3']);
    expect(await svc(world({ customerRecord: [contact('c1', 'L-mine'), contact('c2', 'L-other')] })).allContacts({})).toHaveLength(4);
  });
});

describe('GET /conversation-logs', () => {
  const log = (id: string, p: Row) => ({ id, visitPlanId: null, agencyId: null, customerLeadId: null, authorId: 'u-other', createdAt: day, ...p });
  const db = () => world({
    conversationLog: [log('n1', { customerLeadId: 'L-mine' }), log('n2', { customerLeadId: 'L-other' }), log('n3', { agencyId: 'A-mine' }), log('n4', { agencyId: 'A-other', authorId: 'u-me' })],
  });
  const svc = (d = db()) => new ConversationLogService(d as never, {} as never, {} as never);
  it('NEGATIVE - another seller\'s customer or agency is refused', async () => {
    await expect(svc().list(ME, { customerLeadId: 'L-other' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().list(ME, { agencyId: 'A-other' })).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('their own customer\'s notes, and with no filter only notes they wrote or about their own', async () => {
    expect((await svc().list(ME, { customerLeadId: 'L-mine' })).map((l: Row) => l.id)).toEqual(['n1']);
    expect((await svc().list(ME, {})).map((l: Row) => l.id).sort()).toEqual(['n1', 'n3', 'n4']);
    expect(await svc().list(BOSS, {})).toHaveLength(4);
  });
  it('NEGATIVE - a note\'s history is refused with the note', async () => {
    await expect(svc().versions(ME, 'n2')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().versions(ME, 'n4')).resolves.toEqual([]);
  });
});

describe('GET /line-contacts', () => {
  const contact = (id: string, roles: Row[]) => ({ id, lineUserId: `U${id}`, displayName: id, pictureUrl: null, phone: null, email: null, status: 'active', tags: [], followedAt: day, lastInteractionAt: null, roles });
  const db = () => world({
    lineContact: [
      contact('lc-mine', [{ contactType: 'customer', customerLeadId: 'L-mine', agencyId: null }]),
      contact('lc-other', [{ contactType: 'customer', customerLeadId: 'L-other', agencyId: null }]),
      contact('lc-agency', [{ contactType: 'agency', customerLeadId: null, agencyId: 'A-mine' }]),
      contact('lc-none', []),
    ],
  });
  const svc = () => new LineContactService(db(), {} as never);
  it('a seller lists the contacts linked to their customers and agencies; Unclassified is the managers\'', async () => {
    expect((await svc().list(ME, {})).map((c) => c.id).sort()).toEqual(['lc-agency', 'lc-mine']);
    expect(await svc().list(BOSS, {})).toHaveLength(4);
  });
  it('NEGATIVE - another seller\'s customer\'s contact, and its possible customers, are refused', async () => {
    await expect(svc().detail('lc-other', ME)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().possibleLeads('lc-other', ME)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().detail('lc-mine', ME)).resolves.toMatchObject({ id: 'lc-mine' });
  });
});

describe('GET /automation/timeline', () => {
  const svc = () => new WorkflowService(world({ dealTimeline: [] }), {} as never);
  it('a lead or deal in sight opens; another seller\'s is refused', async () => {
    await expect(svc().listTimeline('lead', 'L-mine', ME)).resolves.toEqual([]);
    await expect(svc().listTimeline('deal', 'B-deal', ME)).resolves.toEqual([]);
    await expect(svc().listTimeline('lead', 'L-other', ME)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().listTimeline('deal', 'B-other', ME)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().listTimeline('lead', 'L-other', BOSS)).resolves.toEqual([]);
  });
});

describe('GET /office-visits?leadId= and /office-visits/:id/history', () => {
  const visit = (id: string, p: Row) => ({ id, saleId: 'u-other', saleIds: ['u-other'], createdById: 'u-other', leadId: null, agencyId: null, ...p });
  const svc = () => new OfficeVisitService(
    world({ officeVisit: [visit('v-other', { leadId: 'L-other' }), visit('v-mine', { leadId: 'L-mine' })], auditLog: [] }),
    {} as never, {} as never, {} as never, {} as never,
  );
  it('NEGATIVE - another seller\'s customer\'s visit reports are refused', async () => {
    await expect(svc().list('u-me', 'sales', { leadId: 'L-other' }, ME)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().history('v-other', ME)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('the history of a visit about their own customer opens', async () => {
    await expect(svc().history('v-mine', ME)).resolves.toEqual([]);
  });
});

describe('GET /venio/deals', () => {
  it('a seller reads the Venio deals of their own agencies; a manager all of them', async () => {
    const svc = new VenioService(world());
    jest.spyOn(svc, 'fetchDeals').mockResolvedValue({
      scopeReady: true,
      deals: [{ no: 'V1', customerCode: 'AM' }, { no: 'V2', customerCode: 'AO' }, { no: 'V3', customerCode: '' }] as never,
    });
    expect((await svc.dealsFor(ME)).deals.map((d) => d.no)).toEqual(['V1']);
    expect((await svc.dealsFor(BOSS)).deals).toHaveLength(3);
  });
});

describe('GET /meetings/:id/briefing', () => {
  const plan = (id: string, employeeId: string, ag: Row) => ({
    id, planDate: new Date('2026-12-08T00:00:00Z'), status: 'pending', actionType: 'visit', note: null, employeeId,
    employee: { name: employeeId, photoUrl: null }, agencyId: ag.id, agency: ag,
  });
  const db = () => {
    const [mine, other] = world().agency.all;
    return world({
      meeting: [{ id: 'm1', meetingDate: new Date('2026-12-07T00:00:00Z'), deletedAt: null }],
      visitPlan: [plan('p-mine', 'e-me', other), plan('p-at-mine', 'e-other', mine), plan('p-other', 'e-other', other)],
    });
  };
  it('a seller sees their own plans and plans at their agencies, and only the bookings in sight', async () => {
    const b = await new MeetingsService(db(), {} as never).briefing(ME, 'm1');
    expect(b.thisWeek.sellers.flatMap((s) => s.plans.map((p) => p.id)).sort()).toEqual(['p-at-mine', 'p-mine']);
    expect(b.lastWeek.bookings.rows.map((r) => r.customerName)).toEqual(['Deal Customer']);
  });
  it('a manager, everybody\'s', async () => {
    const b = await new MeetingsService(db(), {} as never).briefing(BOSS, 'm1');
    expect(b.thisWeek.planned).toBe(3);
    expect(b.lastWeek.bookings.count).toBe(2);
  });
});

describe('GET /home/feed and /home/feed/:id', () => {
  const svc = () => new HomeService(world(), {} as never, {} as never);
  it('a seller\'s feed has the deals in their sight, not the company\'s', async () => {
    const feed = await svc().feed(ME, { type: 'booking' });
    expect(feed.map((p: Row) => p.id)).toEqual(['bk-B-deal']);
    expect(await svc().feed(BOSS, { type: 'booking' })).toHaveLength(2);
  });
  it('NEGATIVE - an item off their feed does not open, nor do its comments', async () => {
    await expect(svc().feedDetail('bk-B-other', ME)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().feedComments('bk-B-other', ME)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().feedDetail('bk-B-deal', ME)).resolves.toMatchObject({ kind: 'booking' });
  });
});

describe('GET /crm360', () => {
  const visit = (id: string, p: Row) => ({
    id, visitAt: day, deletedAt: null, saleId: 'u-other', saleIds: ['u-other'], createdById: 'u-other', leadId: null, agencyId: null,
    purpose: 'walk_in,buy_condo', customerName: id, status: 'completed', ...p,
  });
  const db = () => world({
    officeVisit: [visit('v-mine', { saleId: 'u-me', saleIds: ['u-me'] }), visit('v-other', { leadId: 'L-other' }), visit('v-my-customer', { leadId: 'L-mine' })],
  });
  it('a seller counts the visits in their sight; a manager the company\'s', async () => {
    const f = { dateFrom: '2026-12-08', dateTo: '2026-12-08' };
    expect((await new Crm360Service(db()).daily(ME, f)).kpis.totalVisitors).toBe(2);
    expect((await new Crm360Service(db()).daily(BOSS, f)).kpis.totalVisitors).toBe(3);
  });
});
