import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ACTIVITY_DAY_KINDS, ACTIVITY_KINDS, activityDayWhere, leftAsReports, meetingTypeLabel,
} from '../../src/dashboard/activity-today.rules';
import { DashboardService } from '../../src/dashboard/dashboard.service';
import { callsBySeller, contactSource, platformKey } from '../../src/manager-report/manager-report.rules';

/**
 * Screenshots from the sales manager, 2026-12-10:
 *
 *   Units sold (Manager Report)        "show the seller and the closer, with their faces, which is which"
 *   Calls, visits, "New agencies"      "show the seller photos everywhere"
 *   Calls (Manager Report)             "seller photos with the summary of the activity under each one"
 *   Calls (Manager Report)             "add the lead source (social media icon), from date to date,
 *                                       search by customer name / salesperson"
 *   Agencies that visited us           "copy this box and add another report ... data information keying"
 *   With Appointment (CRM 360)         "agency names bigger and bold"
 *   TOTAL VISITORS (CRM 360)           "agency + customer, walk-in, old customer, agency alone"
 *   Holding / Reservation (CRM 360)    "a table like this for today's activity, searchable, with a date"
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('Calls: each seller under their face', () => {
  const plan = (people: string[], reported: boolean) => ({ people, reportComplete: reported });

  it('counts every seller of a plan once, the colleagues who went along too, and the phone log by its groups', () => {
    const rows = callsBySeller(
      {
        done: [plan(['e1'], true), plan(['e1', 'e2'], false), plan(['e1', 'e1'], false)],
        texts: [plan(['e2'], false)],
        planned: [plan(['e1'], true), plan(['e1', 'e2'], false), plan(['e1'], false), plan(['e3'], false)],
      },
      [
        { employeeId: 'e1', direction: 'outbound', status: 'completed', count: 7 },
        { employeeId: 'e1', direction: 'inbound', status: 'missed', count: 2 },
        { employeeId: 'e2', direction: null, status: 'rejected', count: 1 },
        { employeeId: null, direction: 'outbound', status: 'completed', count: 40 }, // a phone nobody is linked to
      ],
    );
    expect(rows.map((r) => r.employeeId)).toEqual(['e1', 'e2', 'e3']);
    expect(rows[0]).toEqual({ employeeId: 'e1', calls: 3, callsMissing: 2, texts: 0, textsMissing: 0, planned: 3, log: 9, outbound: 7, missed: 2 });
    expect(rows[1]).toEqual({ employeeId: 'e2', calls: 1, callsMissing: 1, texts: 1, textsMissing: 1, planned: 1, log: 1, outbound: 1, missed: 1 });
    expect(rows[2]).toMatchObject({ planned: 1, calls: 0, log: 0 });
  });

  it('nobody with nothing in the period is listed', () => {
    expect(callsBySeller({ done: [], texts: [], planned: [] }, [])).toEqual([]);
  });

  it('the report sends them, counted from the same plans and groups as the figures', () => {
    const svc = API('manager-report', 'manager-report.service.ts');
    // since 2026-12-15 (#9) wrapped with each seller's other work: test/manager-report/seller-calls-work.spec.ts
    expect(svc).toMatch(/bySeller: withSellerWork\(\s*callsBySeller\(/);
    expect(svc).toMatch(/done: callsDone\.map/);
    expect(svc).toMatch(/planned: plannedIn\('call'\)\.map/);
  });

  it('the page puts the cards in the figures\' grid, right after "Missed / rejected", and each number opens its calls', () => {
    const page = WEB('pages', 'ManagerReportPage.tsx');
    const grid = page.slice(page.indexOf('label="Missed / rejected"'), page.indexOf('</Grid>', page.indexOf('label="Missed / rejected"')));
    expect(grid).toMatch(/<SellerCallCard /);
    expect(page).toMatch(/const openSellerCalls = /);
    const card = WEB('components', 'manager', 'SellerCalls.tsx');
    for (const label of ['Calls made', 'Texts sent', 'Calls planned', 'Phone log']) expect(card).toContain(`'${label}'`);
    expect(card).toMatch(/<StaffName name=\{r\.name\} employeeId=\{r\.employeeId\}/);
  });
});

describe('Calls: where the other end came from, and what it was made on', () => {
  it('an agency is an agency; a customer is the channel they came on, else how they came', () => {
    expect(contactSource({ agencyId: 'a1' }, null)).toBe('agency');
    expect(contactSource({ agencyId: null }, { agencyId: 'a1', onlineChannel: 'facebook' })).toBe('agency');
    expect(contactSource({}, { onlineChannel: ' Facebook ', leadType: 'online' })).toBe('facebook');
    expect(contactSource({}, { onlineChannel: null, leadType: 'walk_in' })).toBe('walk_in');
  });

  it('nothing recorded is null, never a guess', () => {
    expect(contactSource({}, null)).toBeNull();
    expect(contactSource({}, { onlineChannel: '', leadType: null })).toBeNull();
  });

  it('a call or a text is on the platform the seller recorded, "Others" by its own words', () => {
    expect(platformKey('LINE')).toBe('line');
    expect(platformKey('Mobile')).toBe('mobile');
    expect(platformKey('Others', 'KakaoTalk')).toBe('kakaotalk');
    expect(platformKey('Others', '')).toBe('other');
    expect(platformKey(null)).toBeNull();
    expect(platformKey('  ')).toBeNull();
  });

  it('the page shows the icons, and searches customer, salesperson and source', () => {
    const page = WEB('pages', 'ManagerReportPage.tsx');
    expect(page).toMatch(/<LeadSourceIcon source=\{c\.source\}/);
    expect(page).toMatch(/<LeadSourceIcon source=\{r\.via\}/);
    expect(page).toMatch(/placeholder: 'Search customer, agency, salesperson or report'/);
    expect(page).toMatch(/leadSourceLabel\(c\.source\)/);
    const icon = WEB('components', 'LeadSourceIcon.tsx');
    expect(icon).toMatch(/Not recorded/);
    expect(icon).toMatch(/ChannelIcon/); // the Unified Inbox's own icons
  });

  it('the Calls section has its own From and To, which are the dates of the whole report', () => {
    const page = WEB('pages', 'ManagerReportPage.tsx');
    const calls = page.slice(page.indexOf('<Section id="mr-calls"'), page.indexOf('label="Calls made"', page.indexOf('<Section id="mr-calls"')));
    expect(calls).toMatch(/type="date" label="From"/);
    expect(calls).toMatch(/type="date" label="To"/);
    expect(calls).toMatch(/setRange\(/);
  });
});

describe('seller faces everywhere', () => {
  it('a room sold names its closer from our own deal; Booking and Mango name none', () => {
    const rules = API('work-ledger', 'room-sales.rules.ts');
    expect(rules).toMatch(/closerUserId: string \| null; closer: string \| null;/);
    const svc = API('work-ledger', 'room-sales.service.ts');
    expect(svc).toMatch(/closerId: true, dealType: true/);
    expect(svc).toMatch(/closerUserId: deal\?\.closerId \?\? null/);
    expect(svc).toMatch(/closerUserId: null, closer: null/);
  });

  it('Units sold shows the seller and the closer with their faces, each labelled', () => {
    const src = WEB('components', 'manager', 'RoomSales.tsx');
    expect(src).toMatch(/label: 'Seller · closer'/);
    expect(src).toMatch(/who\('Seller', /);
    expect(src).toMatch(/who\('Closer', /);
    expect(src).toMatch(/Not recorded/);
    // right after "What happened", where the manager drew it
    expect(src.indexOf("label: 'Seller · closer'")).toBeGreaterThan(src.indexOf("label: 'What happened'"));
    expect(src.indexOf("label: 'Seller · closer'")).toBeLessThan(src.indexOf("label: 'Project'"));
  });

  it('the plans of the report carry their people with ids, and every seller column shows faces', () => {
    expect(API('manager-report', 'manager-report.service.ts')).toMatch(/faces: reportsFor\(p\.employeeId, p\.attendees \?\? \[\]\)\.map/);
    const page = WEB('pages', 'ManagerReportPage.tsx');
    expect(page).not.toMatch(/label: 'Seller', render: \(r\) => r\.seller \}/);
    expect(page).not.toMatch(/label: 'Seller', render: \(c\) => c\.seller \}/);
    expect(WEB('components', 'ActivityPlanTable.tsx')).toMatch(/<StaffNames people=\{r\.faces\}/);
    expect(WEB('components', 'manager', 'OnlineLeads.tsx')).toMatch(/<StaffNames people=\{l\.faces\}/);
  });

  it('a CRM 360 visit sends the user ids of its PIC in the order of their names', () => {
    const svc = API('crm360', 'crm360.service.ts');
    expect(svc).toMatch(/const picOf = /);
    expect((svc.match(/picIds: ids,/g) ?? []).length).toBe(2);
    const page = WEB('pages', 'Crm360FlowPage.tsx');
    expect(page).toMatch(/<PicFaces pic=\{v\.pic\} picIds=\{v\.picIds\} row \/>/); // "New agencies · First visit" and every drill list
    expect(page).toMatch(/<PicFaces pic=\{r\.pic\} picIds=\{r\.picIds\} \/>/);
  });
});

describe('Agencies we visited, beside Agencies that visited us', () => {
  it('the same box, with the reports keyed, the photos and who keyed them', () => {
    const page = WEB('pages', 'ManagerReportPage.tsx');
    const box = page.slice(page.indexOf('>Agencies we visited<'), page.indexOf('>Projects we showed<'));
    for (const col of ['Agency', 'Visits', 'Report keyed', 'Photos', 'Keyed by', 'Last visit']) expect(box).toContain(`label: '${col}'`);
    expect(box).toMatch(/setSellerList\(\{ kind: 'plans'/);
    expect(API('manager-report', 'manager-report.service.ts')).toMatch(/photos: p\.checkin\?\._count\?\.photos \?\? 0/);
  });
});

describe('CRM 360: the With Appointment lane and TOTAL VISITORS', () => {
  const page = WEB('pages', 'Crm360FlowPage.tsx');

  it('the agency of an agency lane is big, bold and whole', () => {
    expect(page).toMatch(/label: 'AGENCY', w: '1\.4fr', cell: \(r\) => strong\(r\.agency\)/);
    expect(page).toMatch(/fontSize: 14, fontWeight: 800/);
  });

  it('who came: four figures, each opening the visits of the tags the server counted them under', () => {
    const hero = page.slice(page.indexOf('WHO CAME'), page.indexOf('BY MEETING TYPE'));
    expect(hero).toMatch(/\['AGENCY \+ CUSTOMER', vfb\.yes, .*\['ab:with:brought:yes', 'ab:without:brought:yes'\]/);
    expect(hero).toMatch(/\['AGENCY ALONE', vfb\.no, .*\['ab:with:brought:no', 'ab:without:brought:no'\]/);
    expect(hero).toMatch(/\['WALK-IN', vfc\.walkin, .*\['direct:walkin'\]/);
    expect(hero).toMatch(/\['OLD CUSTOMER', vf\.walkinKind\.old, .*\['direct:walkin:kind:existing'\]/);
    expect(hero).toMatch(/setPicModal\(/);
  });
});

// ─── the day's activity table ─────────────────────────────────────────────────────────────────

describe('the activity of one day: rules', () => {
  const day = { key: new Date('2026-12-10T00:00:00.000Z'), start: new Date('2026-12-09T17:00:00.000Z'), endExclusive: new Date('2026-12-10T17:00:00.000Z') };

  it('the Dashboard keeps its four kinds; the table adds meetings and reports', () => {
    expect(ACTIVITY_KINDS).toHaveLength(4);
    expect(ACTIVITY_DAY_KINDS).toEqual([...ACTIVITY_KINDS, 'meeting', 'report']);
  });

  it('a meeting is an appointment of the day not cancelled, of the sellers in scope, held or shared', () => {
    expect(activityDayWhere(day, null).meeting).toEqual({ apptDate: day.key, deletedAt: null, status: { not: 'cancelled' } });
    expect(activityDayWhere(day, { empIds: ['e1'], userIds: ['u1'] }).meeting).toEqual({
      apptDate: day.key, deletedAt: null, status: { not: 'cancelled' }, OR: [{ saleId: { in: ['u1'] } }, { coSaleIds: { hasSome: ['u1'] } }],
    });
  });

  it('a report is a plan of the day that was worked, and only the ones no other row shows', () => {
    const w = activityDayWhere(day, { empIds: ['e1'], userIds: ['u1'] }).report;
    expect(w.planDate).toEqual(day.key);
    expect(w.employeeId).toEqual({ in: ['e1'] });
    expect(JSON.stringify(w.AND)).toContain('"cancelled"');
    expect(leftAsReports([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }], new Set(['p2']))).toEqual([{ id: 'p1' }, { id: 'p3' }]);
  });

  it('a meeting is named as the Appointments calendar names it', () => {
    expect(meetingTypeLabel({ meetingMode: 'online_meeting' })).toBe('Online Meeting');
    expect(meetingTypeLabel({ apptType: 'site_visit' })).toBe('Field Visit');
    expect(meetingTypeLabel({ meetingType: null })).toBe('Showroom');
  });
});

describe('the activity of one day: the service', () => {
  const NOW = new Date('2026-12-10T05:00:00.000Z'); // Thursday noon in Bangkok
  beforeAll(() => { jest.useFakeTimers({ now: NOW }); });
  afterAll(() => { jest.useRealTimers(); });
  const DAY = new Date('2026-12-10T00:00:00.000Z');
  const at = (h: number) => new Date(Date.UTC(2026, 11, 10, h));
  const MANAGER = { id: 'u-m', role: 'manager' } as never;
  let n = 0;
  const plan = (over: Record<string, unknown> = {}) => ({
    id: `p${++n}`, planDate: DAY, planTime: null, status: 'pending', outcome: null, workflowTemplate: 'call_appointment', actionType: null,
    purpose: [], requestDetails: null, communicationType: null, plannedCommunicationType: null, checkin: null, report: null,
    note: null, outcomeNote: null, callNote: null, checkinSkippedReason: null,
    agency: { id: 'ag1', code: 'A001', name: 'Siam Homes' }, employee: { id: 'e1', name: 'Phak' }, ...over,
  });
  const TEXT = plan({ communicationType: 'text', communicationAt: at(2), report: { id: 'r2', summary: 'Sent the brochure' } });
  const VISIT = plan({ workflowTemplate: 'routine_visit', checkin: { id: 'ci1' }, status: 'done' });
  const VISIT_US = plan({ workflowTemplate: 'agency_visit_us', planTime: '15:30', status: 'done', report: { id: 'r3', summary: 'Came with two buyers' } });

  const fakeDb = () => {
    const asked: { model: string; op: string; args: any }[] = [];
    const answer: Record<string, (a: any) => unknown> = {
      'employee.findMany': (a) => [{ id: 'e1', name: 'Phak', code: 'S1', position: 'sale', userId: 'u1', teamId: 't1' }, { id: 'e9', name: 'Anna', code: 'S9', position: 'sale', userId: 'u9', teamId: 't2' }]
        .filter((e) => !a.where?.id?.in || a.where.id.in.includes(e.id)),
      'visitCheckin.findMany': () => [{ id: 'ci1', checkinAt: at(1), employee: { id: 'e1', name: 'Phak' }, visitPlan: VISIT }],
      'callHistory.findMany': () => [],
      'visitPlan.findMany': (a) => (a.where.communicationAt ? [TEXT] : a.where.AND ? [TEXT, VISIT, VISIT_US] : []),
      'officeVisit.findMany': () => [],
      'appointment.findMany': () => [{
        id: 'ap1', startTime: at(6), status: 'confirmed', meetingMode: 'marina_office', apptType: null, meetingType: null, customerName: 'Mr Ivanov',
        contactPerson: null, purpose: null, purposes: [], notes: 'Wants a sea view', agencyId: 'ag1', agency: { code: 'A001', name: 'Siam Homes' },
        saleId: 'u1', coSaleIds: ['u9'],
      }],
      'user.findMany': (a) => [{ id: 'u1', name: 'Phak' }, { id: 'u9', name: 'Anna' }].filter((u) => !a.where?.id?.in || a.where.id.in.includes(u.id)),
    };
    const db: any = new Proxy({}, {
      get: (_t, model: string) => new Proxy({}, {
        get: (_m, op: string) => (args: any) => {
          asked.push({ model, op, args });
          const f = answer[`${model}.${op}`];
          return Promise.resolve(f ? f(args) : op === 'count' ? 0 : op.endsWith('Many') || op === 'groupBy' ? [] : null);
        },
      }),
    });
    return { db, where: (model: string, op: string) => asked.filter((x) => x.model === model && x.op === op).map((x) => x.args.where) };
  };

  it('every kind of the day, newest first, each plan once, with the faces of who did it', async () => {
    const rows: any[] = await new DashboardService(fakeDb().db).activityDay(MANAGER);
    expect(rows.map((r) => r.kind)).toEqual(['report', 'meeting', 'text', 'visit']);
    const report = rows[0];
    expect(report).toMatchObject({ planId: VISIT_US.id, time: '15:30', faces: [{ employeeId: 'e1', name: 'Phak' }] });
    expect(rows.filter((r) => r.kind === 'report').map((r) => r.planId)).toEqual([VISIT_US.id]); // the text and the check-in are their own rows
    expect(rows[1]).toMatchObject({
      appointmentId: 'ap1', type: 'Visit Marina Office', recipient: 'Mr Ivanov', written: 'Wants a sea view', agency: 'A001 Siam Homes',
      faces: [{ userId: 'u1', name: 'Phak' }, { userId: 'u9', name: 'Anna' }],
    });
    expect(rows[3].faces).toEqual([{ employeeId: 'e1', name: 'Phak' }]);
  });

  it('a chosen day is read by its own Bangkok bounds, and a day that does not exist is refused', async () => {
    const { db, where } = fakeDb();
    await new DashboardService(db).activityDay(MANAGER, '2026-12-07');
    expect(where('visitCheckin', 'findMany')[0].checkinAt).toEqual({ gte: new Date('2026-12-06T17:00:00.000Z'), lt: new Date('2026-12-07T17:00:00.000Z') });
    expect(where('appointment', 'findMany')[0].apptDate).toEqual(new Date('2026-12-07T00:00:00.000Z'));
    await expect(new DashboardService(fakeDb().db).activityDay(MANAGER, '2026-02-30')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a team narrows every kind to its sellers', async () => {
    const { db, where } = fakeDb();
    await new DashboardService(db).activityDay(MANAGER, undefined, 't1');
    expect(where('visitCheckin', 'findMany')[0].employeeId).toEqual({ in: ['e1'] });
    expect(where('appointment', 'findMany')[0].OR).toEqual([{ saleId: { in: ['u1'] } }, { coSaleIds: { hasSome: ['u1'] } }]);
    expect(where('visitPlan', 'findMany').find((w) => w.AND)?.employeeId).toEqual({ in: ['e1'] });
  });

  it('CRM 360 shows it under Holding / Reservation, with a day of its own, a search and the types', () => {
    const page = WEB('pages', 'Crm360FlowPage.tsx');
    expect(page).toMatch(/api\.get<DayRow\[\]>\('\/dashboard\/activity-day'/);
    expect(page).toMatch(/usePageState\('crm360\.day', \(\) => businessToday\(\)\)/);
    expect(page).toMatch(/placeholder="Search any word: seller, agency, customer, report"/);
    expect(page).toMatch(/DAY_KINDS\.map\(\(k\) =>/);
    expect(page.indexOf('<ActivityDayTable ')).toBeGreaterThan(page.indexOf('<HoldingTable rows={hrRows}'));
    expect(API('dashboard', 'dashboard.controller.ts')).toMatch(/@Get\('activity-day'\)/);
  });
});
