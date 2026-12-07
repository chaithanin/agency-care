import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  TARGET_KEYS, achievement, cleanTarget, daysInMonth, dealMoveOf, eachDay, latestMovePerDeal, monthElapsedShare,
  monthEndOf, monthOf, monthStartOf, targetAsOf, targetPace,
} from '../../src/manager-report/manager-report.rules';

/**
 * Owner, 2026-12-05, with screenshots of CRM 360°, Reports and Daily Planning Compliance:
 *   "make this new page as ... manager report ... big and clear letters describing the day full
 *    reporting from each department, sales, agency, marketing ... if we click we can see the data"
 *   "option to add target for sales target, agency visit target, call target, and the performance of
 *    sellers once we set up the target it can calculate for the summary reports"
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const SCHEMA = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');

describe('which month a target belongs to', () => {
  it('a range is measured against the month it ends in', () => {
    expect(monthOf('2026-12-06')).toBe('2026-12');
    expect(monthStartOf('2026-12-06')).toBe('2026-12-01');
    expect(monthEndOf('2026-12-06')).toBe('2026-12-31');
    expect(monthEndOf('2028-02-10')).toBe('2028-02-29'); // a leap year
    expect(daysInMonth('2026-11-15')).toBe(30);
  });

  it('the share of the month gone by counts the day itself', () => {
    expect(monthElapsedShare('2026-11-15')).toBe(0.5);
    expect(monthElapsedShare('2026-11-30')).toBe(1);
  });

  it('"This Month" is judged as of today, not as of the 31st that has not come', () => {
    expect(targetAsOf('2026-12-31', '2026-12-06')).toBe('2026-12-06');
    expect(targetAsOf('2026-12-06', '2026-12-06')).toBe('2026-12-06');
    expect(targetAsOf('2026-11-30', '2026-12-06')).toBe('2026-11-30'); // last month: the whole month
    expect(targetAsOf('2027-01-31', '2026-12-06')).toBe('2027-01-31'); // a month still ahead keeps its day
  });
});

describe('how far a seller is against a target', () => {
  it('no target is no percentage, not 0%', () => {
    expect(achievement(5, null)).toBeNull();
    expect(achievement(5, 0)).toBeNull();
    expect(achievement(5, 20)).toBe(25);
  });

  it('on track means at or above the share of the month gone by', () => {
    // 15 November = half the month: 10 of 20 is on track, 9 is behind
    expect(targetPace(10, 20, '2026-11-15')).toBe('on_track');
    expect(targetPace(9, 20, '2026-11-15')).toBe('behind');
    expect(targetPace(20, 20, '2026-11-15')).toBe('met');
    expect(targetPace(3, null, '2026-11-15')).toBe('no_target');
    // the month is over: anything short of the target is behind
    expect(targetPace(19, 20, '2026-11-30')).toBe('behind');
  });
});

describe('what a deal stage change means on the report', () => {
  const won = new Set(['completed']);
  const lost = new Set(['cancelled']);

  it('won and lost come from the deal stage table', () => {
    expect(dealMoveOf('completed', null, won, lost)).toBe('closed');
    expect(dealMoveOf('cancelled', null, won, lost)).toBe('cancelled');
  });

  it('booked and holding come from the shared Holding rule, legacy stages included', () => {
    expect(dealMoveOf('holding_reservation', 'reservation', won, lost)).toBe('reservation');
    expect(dealMoveOf('holding_reservation', 'holding', won, lost)).toBe('holding');
    expect(dealMoveOf('holding_reservation', null, won, lost)).toBe('holding'); // unsorted sits with holding
    expect(dealMoveOf('reserve', null, won, lost)).toBe('reservation');
    expect(dealMoveOf('holding', null, won, lost)).toBe('holding');
  });

  it('any other stage is not one of the four moves', () => {
    expect(dealMoveOf('lead', null, won, lost)).toBeNull();
    expect(dealMoveOf(null, null, won, lost)).toBeNull();
  });

  it('a deal that moved twice the same way is one deal, shown at its latest change', () => {
    const rows = latestMovePerDeal([
      { bookingId: 'a', move: 'holding' as const, changedAt: new Date('2026-12-01T03:00:00Z') },
      { bookingId: 'a', move: 'holding' as const, changedAt: new Date('2026-12-03T03:00:00Z') },
      { bookingId: 'a', move: 'closed' as const, changedAt: new Date('2026-12-04T03:00:00Z') },
      { bookingId: 'b', move: 'holding' as const, changedAt: new Date('2026-12-02T03:00:00Z') },
    ]);
    expect(rows.map((r) => `${r.bookingId}:${r.move}:${r.changedAt.toISOString().slice(0, 10)}`))
      .toEqual(['a:closed:2026-12-04', 'a:holding:2026-12-03', 'b:holding:2026-12-02']);
  });
});

describe('a target typed into the form', () => {
  it('the three the owner named are saved beside the two KPI already had', () => {
    expect([...TARGET_KEYS]).toEqual(['salesTarget', 'visitTarget', 'callTarget', 'newAgencyTarget', 'followupTarget']);
  });

  it('a number is kept; sales keeps satang, counts are whole', () => {
    expect(cleanTarget('salesTarget', '1500000.456')).toBe(1500000.46);
    expect(cleanTarget('visitTarget', 20.6)).toBe(21);
    expect(cleanTarget('callTarget', '0')).toBe(0);
  });

  it('empty clears it, missing leaves it, nonsense is refused instead of saved as NaN', () => {
    expect(cleanTarget('callTarget', '')).toBeNull();
    expect(cleanTarget('callTarget', null)).toBeNull();
    expect(cleanTarget('callTarget', undefined)).toBeUndefined();
    expect(cleanTarget('callTarget', 'twenty')).toBeUndefined();
    expect(cleanTarget('callTarget', -3)).toBeUndefined();
  });

  it('every day of a range, oldest first, so a day with no spend reads as zero', () => {
    expect(eachDay('2026-11-29', '2026-12-02')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
    expect(eachDay('2026-12-02', '2026-12-01')).toEqual([]);
  });
});

describe('the call target is stored', () => {
  it('a nullable column, added at start-up, so existing rows simply have none yet', () => {
    expect(API('prisma', 'prisma.service.ts')).toContain('ALTER TABLE "kpi_targets" ADD COLUMN IF NOT EXISTS "call_target" INTEGER');
    expect(SCHEMA).toMatch(/callTarget\s+Int\?\s+@map\("call_target"\)/);
  });

  it('the KPI target route saves it, through the same cleaning rule', () => {
    const kpi = API('kpi', 'kpi.service.ts');
    expect(kpi).toContain('for (const k of TARGET_KEYS)');
    expect(kpi).toContain('cleanTarget(k, dto?.[k])');
    expect(kpi).not.toMatch(/data\[k\] = dto\[k\] === null \? null : Number\(dto\[k\]\)/);
  });
});

describe('the Manager Report route', () => {
  const ctrl = API('manager-report', 'manager-report.controller.ts');

  it('is internal only, fenced at the class, for the roles that manage', () => {
    expect(ctrl).toMatch(/@UseGuards\(InternalOnlyGuard\)\s*\n@InternalSection\('Manager Report'\)\s*\n@Roles\('admin', 'super_admin', 'manager', 'closer'\)\s*\nexport class/);
  });

  it('is registered, and reads the CRM 360 and Management services rather than copying them', () => {
    expect(API('app.module.ts')).toMatch(/ManagerReportModule/);
    expect(API('crm360', 'crm360.module.ts')).toMatch(/exports: \[Crm360Service\]/);
    expect(API('management', 'management.module.ts')).toMatch(/exports: \[ManagementService\]/);
  });

  it('counts by the rules the other pages already use', () => {
    const svc = API('manager-report', 'manager-report.service.ts');
    expect(svc).toContain('this.crm360.daily(');
    expect(svc).toContain("from '../dashboard/seller-activity-split'");
    expect(svc).toContain('overdueTaskWhere(today)');
    // the visit target is measured as the KPI page measures it - both read the one saved target
    expect(svc).toContain('isPhysicalVisitDone(p)');
    // orientations from the drill tags, not from the top-ten purpose list
    expect(svc).toContain("tagged('purpose:Project Orientation')");
    expect(svc).toContain('const asOf = targetAsOf(to, today)');
    // the phone log by start time on Bangkok days, as the Calls page counts it
    expect(svc).toContain('where: { startedAt: instants');
    expect(svc).not.toMatch(/callHistory\.findMany\(\{\s*where: \{ createdAt/);
  });

  it('photo reports include the ones added to customers, not only visit check-in photos', () => {
    const svc = API('manager-report', 'manager-report.service.ts');
    expect(svc).toContain("kind: 'photo', createdAt: instants");
    expect(svc).toContain('bangkokToday(r.createdAt)');
  });
});

describe('the page', () => {
  const page = WEB('pages', 'ManagerReportPage.tsx');
  const hub = WEB('pages', 'ReportsHub.tsx');
  const dialog = WEB('components', 'SellerTargetsDialog.tsx');

  it('is the first Reports tab for the roles its route allows, and nobody else sees a refusal', () => {
    expect(hub).toMatch(/\['super_admin', 'admin', 'manager', 'closer'\]\.includes\(user\.role\)/);
    expect(hub).toMatch(/tabs\.unshift\(\{ key: 'manager', label: 'Manager Report'/);
  });

  it('every figure opens its records', () => {
    expect(page).toContain("api.get<Report>('/manager-report'");
    expect(page).toContain('<PicVisitModal'); // office visits: the visits CRM 360 tagged while counting
    expect(page).toContain('nav(`/visits/${r.id}`)'); // agency visits and calls: the plan, to edit and discuss
    expect(page).toContain('nav(`/deals?open=${r.bookingId}`)');
    expect(page).toContain('nav(`/customers/${l.id}`)');
    expect(page).toContain('nav(`/management/meetings/${m.id}`)');
    expect(page).toContain('/management/tasks?filter=overdue');
    // a customer photo report opens on the customer's Photo report tab; private pictures load by id
    expect(page).toContain("nav(`/customers/${c.leadId}?tab=${encodeURIComponent('Photo report')}`)");
    expect(page).toContain('<AuthPhoto recordId={id} />');
  });

  it('keeps the range and the person in the URL, so Back from a record returns to the same report', () => {
    expect(page).toContain("sp.get('mrFrom')");
    expect(page).toContain("sp.get('mrPerson')");
  });

  it('the targets dialog saves each changed seller on its own and says which did not save', () => {
    expect(dialog).toContain("'/manager-report/targets'");
    expect(dialog).toContain('api.post(`/kpi/target/${s.employeeId}`');
    expect(dialog).toContain("key: 'callTarget'");
    expect(dialog).toContain('Promise.allSettled');
  });
});
