import { Crm360Service } from '../../src/crm360/crm360.service';
import { DrillTags, TAG } from '../../src/crm360/drill.rules';
import {
  HOLDING_STAGE_KEYS, holdingRow, holdingSideOf, holdingSourceOf, holdingSummary,
} from '../../src/deals/holding-bucket.rules';

/**
 * CRM 360° figures open the records behind them (owner, 2026-11-26).
 *
 * The promise is that a number and its list cannot disagree. The tags are written at the line that
 * counts each figure, so these tests feed the real service a mixed day and check, figure by figure,
 * that the list behind a number has exactly that many visits.
 */
const ADMIN = { id: 'u1', role: 'admin', activeRole: 'admin' } as never;
const at = (h: number) => new Date(Date.UTC(2026, 10, 26, h));

const VISITS = [
  // agency, with appointment, brought a NEW customer, Marina Office
  { id: 'v1', agencyId: 'ag1', saleId: 'u9', saleIds: [], purpose: 'agency_appointment,meet_management', customerName: 'A', customerKind: 'new', broughtCustomer: 'yes', visitAt: at(2), status: 'completed', interestedProjects: ['Marina', 'Marina '], interestedQuota: null, onlineChannel: null, newAgencyName: null, appointmentId: null, meetingMode: 'marina_office', location: null, leadId: 'l1' },
  // agency, without appointment, no customer
  { id: 'v2', agencyId: 'ag1', saleId: 'u9', saleIds: [], purpose: 'agency_no_appointment,orientation', customerName: 'B', customerKind: null, broughtCustomer: 'no', visitAt: at(3), status: 'pending', interestedProjects: ['Marina', 'Love It'], interestedQuota: null, onlineChannel: null, newAgencyName: null, appointmentId: null, meetingMode: 'marina_office', location: null, leadId: null },
  // agency, without appointment, answer not recorded
  { id: 'v3', agencyId: 'ag2', saleId: 'u9', saleIds: [], purpose: 'agency_no_appointment', customerName: 'C', customerKind: null, broughtCustomer: null, visitAt: at(4), status: 'completed', interestedProjects: [], interestedQuota: null, onlineChannel: null, newAgencyName: null, appointmentId: null, meetingMode: 'online_meeting', location: null, leadId: null },
  // walk-in, existing customer
  { id: 'v4', agencyId: null, saleId: 'u9', saleIds: [], purpose: 'old_customer,payment_condo', customerName: 'D', customerKind: 'existing', broughtCustomer: null, visitAt: at(5), status: 'completed', interestedProjects: ['Love It'], interestedQuota: null, onlineChannel: null, newAgencyName: null, appointmentId: null, meetingMode: 'marina_office', location: null, leadId: 'l4' },
  // online, facebook, new
  { id: 'v5', agencyId: null, saleId: 'u9', saleIds: [], purpose: 'online,buy_condo', customerName: 'E', customerKind: 'new', broughtCustomer: null, visitAt: at(6), status: 'completed', interestedProjects: [], interestedQuota: null, onlineChannel: 'facebook', newAgencyName: null, appointmentId: null, meetingMode: 'online_meeting', location: null, leadId: null },
  // a new agency — kept out of every flow figure, in its own table
  { id: 'v6', agencyId: null, saleId: 'u9', saleIds: [], purpose: 'new_agency,orientation', customerName: 'F', customerKind: null, broughtCustomer: null, visitAt: at(7), status: 'pending', interestedProjects: [], interestedQuota: null, onlineChannel: null, newAgencyName: 'Fresh Realty', appointmentId: null, meetingMode: null, location: null, leadId: null },
];

function db() {
  return {
    officeVisit: { findMany: jest.fn().mockResolvedValue(VISITS) },
    customerLead: { findMany: jest.fn().mockResolvedValue([]) },
    booking: { findMany: jest.fn().mockResolvedValue([]) },
    dealStage: { findMany: jest.fn().mockResolvedValue([{ key: 'completed', isWon: true, isLost: false }]) },
    agency: { findMany: jest.fn().mockResolvedValue([{ id: 'ag1', name: 'ABC Realty' }, { id: 'ag2', name: 'Sea Homes' }]) },
    employee: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
    team: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u9', name: 'Taisa' }]) },
  } as never;
}

describe('every figure opens exactly the visits it counted', () => {
  let out: any;
  const n = (tag: string) => (out.drill.tags[tag] ?? []).length;
  beforeAll(async () => { out = await new Crm360Service(db()).daily(ADMIN, { dateFrom: '2026-11-26', dateTo: '2026-11-26' } as never); });

  it('the hero: total, agency, direct — and the new agency is in none of them', () => {
    expect(n(TAG.all)).toBe(out.kpis.totalVisitors);
    expect(n(TAG.agency)).toBe(out.agencyBranch.appt.with + out.agencyBranch.appt.without);
    expect(n(TAG.direct)).toBe(out.visitorFlow.customers.walkin + out.visitorFlow.customers.online + out.visitorFlow.customers.call);
    const all = out.drill.tags[TAG.all].map((i: number) => out.drill.visits[i].id);
    expect(all).not.toContain('v6');
    expect(n(TAG.newAgency)).toBe(1);
  });

  it('agency branch: appointment lanes, brought / not / not recorded, and the brought customer kind', () => {
    for (const lane of ['with', 'without'] as const) {
      expect(n(TAG.apptLane(lane))).toBe(out.agencyBranch.appt[lane]);
      expect(n(TAG.brought(lane, 'yes'))).toBe(out.agencyBranch.brought[lane].yes);
      expect(n(TAG.brought(lane, 'no'))).toBe(out.agencyBranch.brought[lane].no);
      expect(n(TAG.brought(lane, 'blank'))).toBe(out.agencyBranch.brought[lane].blank);
      for (const k of ['new', 'existing', 'blank'] as const) {
        expect(n(TAG.broughtKind(lane, k))).toBe(out.agencyBranch.broughtKind[lane][k]);
      }
    }
    // the fixture really exercises them — not 0 === 0 everywhere
    expect(out.agencyBranch.brought.without.blank).toBe(1);
    expect(out.agencyBranch.broughtKind.with.new).toBe(1);
  });

  it('agency visits by name, all three columns', () => {
    for (const a of out.agencyVisits) {
      expect(n(TAG.agencyName(a.name, 'with'))).toBe(a.withCustomer);
      expect(n(TAG.agencyName(a.name, 'without'))).toBe(a.withoutCustomer);
    }
    expect(n(TAG.agencyName('ABC Realty'))).toBe(2);
  });

  it('direct lanes, walk-in kinds and meeting types', () => {
    expect(n(TAG.directLane('walkin'))).toBe(out.visitorFlow.customers.walkin);
    expect(n(TAG.directLane('online'))).toBe(out.visitorFlow.customers.online);
    expect(n(TAG.walkinKind('existing'))).toBe(out.visitorFlow.walkinKind.old);
    expect(n(TAG.walkinKind('new'))).toBe(out.visitorFlow.walkinKind.new);
    for (const side of ['with', 'without'] as const) {
      expect(n(TAG.directSide('online', side))).toBe(out.directBranch.online.appt[side]);
    }
    for (const m of ['marina_office', 'online_meeting', 'project_visit']) {
      expect(n(TAG.mode('all', m))).toBe(out.meetingModes.all[m]);
      expect(n(TAG.mode('agency', m))).toBe(out.meetingModes.agency[m]);
    }
    expect(out.meetingModes.all.marina_office).toBe(3);
  });

  it('purpose chips and online channels', () => {
    for (const [label, count] of out.discussion) expect(n(TAG.purpose(label))).toBe(count);
    for (const c of out.onlineChannels.items) expect(n(TAG.channel(c.key))).toBe(c.count);
    expect(n(TAG.channel('facebook'))).toBe(1);
  });

  it('each project shown opens the visits that named it', () => {
    // 'Marina' written twice on one visit is one visit
    expect(out.demand.projects.map((p: any) => [p.name, p.total])).toEqual([['Marina', 2], ['Love It', 2]]);
    for (const p of out.demand.projects) expect([p.name, n(TAG.project(p.name))]).toEqual([p.name, p.total]);
  });

  it('each listed visit carries what the list shows and what its buttons need', () => {
    const v1 = out.drill.visits.find((v: any) => v.id === 'v1');
    expect(v1).toMatchObject({ agencyId: 'ag1', agency: 'ABC Realty', leadId: 'l1', pic: 'Taisa', customer: 'A' });
  });

  it('each listed visit says whether its report is written, so the list can mark the missing ones', () => {
    const state = (id: string) => { const v = out.drill.visits.find((x: any) => x.id === id); return [v.reportState, v.unfinished]; };
    expect(state('v1')).toEqual(['written', false]); // completed
    expect(state('v2')).toEqual(['missing', false]); // pending, and nobody wrote a word
  });
});

describe('the page opens what the server tagged, and only that', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const fs = require('fs') as typeof import('fs');
  const web = (f: string) => fs.readFileSync(require('path').join(__dirname, '..', '..', '..', 'web', 'src', f), 'utf8');
  const PAGE = web('pages/Crm360FlowPage.tsx');

  it('lists come from data.drill, never from re-filtering visits on the page', () => {
    expect(PAGE).toMatch(/const drillOf = \(tag: string\): PicVisitRef\[\] =>/);
    // the list is the server's index set, mapped — positive control first
    expect(PAGE).toMatch(/\(d\.tags\[tag\] \?\? \[\]\)\.map\(\(i\) => d\.visits\[i\]\)/);
    // and the page never picks visits out of that list by a rule of its own, which would be a
    // second copy of the counting rule able to drift from the server's
    expect(PAGE).not.toMatch(/d\.visits\.filter\(/);
    expect(PAGE).not.toMatch(/drill\.visits\.filter\(/);
  });

  it('the holding table has the columns asked for, and the agency name opens the agency', () => {
    for (const c of ['Agent', 'Sales', 'Closer', 'Type', 'On hold since']) expect(PAGE).toContain(`'${c}'`);
    expect(PAGE).toMatch(/navigate\(`\/agencies\/\$\{r\.agencyId\}`\)/);
  });

  it('a listed record can be opened, its agency visited, and a task raised on it', () => {
    const actions = web('components/RecordActions.tsx');
    expect(actions).toContain('Agency profile');
    expect(actions).toContain('Task on the agency');
    expect(actions).toContain('CRM task on the customer');
    expect(PAGE).toMatch(/link: `\/office-visits\?open=\$\{v\.id\}`, openLabel: 'Open visit'/);
  });

  it('the report strip opens its figures through its own component, keeping one fetch of its own', () => {
    const strip = web('components/PeriodSnapshot.tsx');
    expect(strip).toMatch(/<PeriodSnapshotDrill /);
    expect(web('components/PeriodSnapshotDrill.tsx')).toMatch(/\/reports\/period-snapshot\/rows/);
  });
});

describe('DrillTags', () => {
  it('sends each visit once, however many tags it carries', () => {
    const d = new DrillTags();
    const v = { id: 'x', date: '', customer: null, status: 's', agencyId: null, agency: null, leadId: null, pic: '—', purpose: '—' };
    d.tag(v, 'a', 'b'); d.tag(v, 'a');
    const j = d.toJSON();
    expect(j.visits).toHaveLength(1);
    expect(j.tags).toEqual({ a: [0], b: [0] });
  });
});

describe('the Holding / Reservation bucket rule', () => {
  it('the merged stage and both legacy keys are in it; nothing else is', () => {
    expect(HOLDING_STAGE_KEYS.sort()).toEqual(['holding', 'holding_reservation', 'reserve']);
    expect(holdingSideOf('holding_reservation', 'reservation')).toBe('reservation');
    expect(holdingSideOf('holding_reservation', null)).toBe('unsorted');
    expect(holdingSideOf('reserve', null)).toBe('reservation');
    expect(holdingSideOf('completed', 'holding')).toBeNull();
  });

  it('source: the deal\'s own source first, then its agency, then the lead type', () => {
    expect(holdingSourceOf({ id: '1', status: 'x', customerSource: 'online', agencyId: 'a' })).toBe('online');
    expect(holdingSourceOf({ id: '1', status: 'x', agencyId: 'a' })).toBe('agency');
    expect(holdingSourceOf({ id: '1', status: 'x' }, 'call')).toBe('call');
    expect(holdingSourceOf({ id: '1', status: 'x' })).toBe('walkin');
  });

  it('a lease counts 0 value, and "entered in period" is a half-open instant range', () => {
    const names = { user: new Map(), agency: new Map() };
    const rows = [
      holdingRow({ id: 'a', status: 'holding_reservation', subStatus: 'holding', sellingPrice: 100, discount: 10, stageChangedAt: new Date('2026-11-19T17:00:00Z') }, names)!,
      holdingRow({ id: 'b', status: 'holding_reservation', subStatus: 'reservation', dealType: 'rental', sellingPrice: 999, stageChangedAt: new Date('2026-11-26T17:00:00Z') }, names)!,
    ];
    const s = holdingSummary(rows, new Date('2026-11-19T17:00:00Z'), new Date('2026-11-26T17:00:00Z'));
    expect(s).toMatchObject({ total: 2, holding: 1, reservation: 1, value: 90, enteredInPeriod: 1 });
  });
});
