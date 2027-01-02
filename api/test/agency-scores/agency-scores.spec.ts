import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AgencyService } from '../../src/agency/agency.service';
import { AgencyScoresService } from '../../src/agency-scores/agency-scores.service';
import { AgencyScoresController } from '../../src/agency-scores/agency-scores.controller';
import { ROLES_KEY } from '../../src/auth/guards';
import { keyedCallTextWhere, physicalVisitWhere } from '../../src/common/reporting-metrics';
import { officeVisitsOfAgencyWhere, phoneCallsWeMadeWhere } from '../../src/agency/relationship.rules';
import { lastContactOf, masterWhere } from '../../src/agency/agency-master.rules';
import {
  asOfDay, dayInPeriod, periodDays, periodEnd, previousPeriod, rangePeriod, readMasterPeriod, upToEndOf, wholeMonths, yearsPeriod,
} from '../../src/agency/master-period.rules';
import {
  ACTIVITY_TAGS, DAYS_PER_MONTH, GRADE_BANDS, SCORE_WEIGHTS, activityPoints, activityTagsOf, gradeOf, growthOf, riskOf, scoreAgency,
  scoreExplained, scoringMonths, targetFor, type PeriodActivity,
} from '../../src/agency-scores/agency-score.rules';
import { sellerPerformance, smartFindings, type ScoredAgency } from '../../src/agency-scores/agency-score-insights.rules';
import {
  PERIOD_PARAMS, filterRows, periodFromSearch, periodParams, periodSearch, rangeIsValid, rankBy, recordLink, scoreSheet, toggleYear,
  type Overview, type ScoreRow,
} from '../../../web/src/utils/agencyScores';
import {
  dayWithin, entryLink, filterHistory, historyParams, readDates, type HistoryEntry as PageEntry, type RecordHistory,
} from '../../../web/src/utils/recordHistory';
import { historyPeople, rolesOf, withRoles } from '../../src/agency-scores/record-history.rules';

/**
 * Agencies → Scores (owner, 2026-12-10).
 *
 *  - 87 Score List: "No scores for this month yet"; a search box, activity tags from the sellers'
 *    records, every number opening its records, a from–to date search.
 *  - 88 Score Ranking: only VISITS had values - SALES, GROWTH, RISK were "—"; most visited first,
 *    who did each thing with faces, seller performance, "smart functions".
 *  - 89 Agency Report: "They visited" and "Customers brought" were "—" for almost everyone; units
 *    sold, calls, top performers first, all years / one year / several years, correct live data.
 *
 * What this proves: the figures are the Master Agency figures over a period (so the Scores page,
 * the agency page and the All Agencies list say the same number), the list behind a number holds
 * exactly that many rows, the score is the documented rule, the findings name their numbers, and
 * the page is management's.
 */

type Row = Record<string, any>;

/** Applies a Prisma `where` to plain rows - the subset these queries use, ranges included. */
function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (cond as Row[]).every((w) => matches(row, w));
    // SQL NOT: never true on a NULL column (common/activity-label keyedAsWhere, 2026-12-27)
    if (k === 'NOT' && cond && !Array.isArray(cond) && Object.keys(cond as Row).length === 1 && !['OR', 'AND', 'NOT'].includes(Object.keys(cond as Row)[0])) {
      const [f] = Object.keys(cond as Row);
      return row[f] !== null && row[f] !== undefined && !matches(row, cond as Row);
    }
    if (k === 'NOT') return Array.isArray(cond) ? !cond.some((w) => matches(row, w)) : !matches(row, cond);
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
    if (typeof cond === 'object' && !Array.isArray(cond)) {
      // `equals`, case-insensitive when asked (keyedAsWhere, 2026-12-27)
      if ('equals' in (cond as Row)) { const c = cond as Row; return v !== null && v !== undefined && (c.mode === 'insensitive' ? String(v).toLowerCase() === String(c.equals).toLowerCase() : v === c.equals); }
      const ops = Object.keys(cond);
      const OPS = ['in', 'notIn', 'not', 'gte', 'gt', 'lt', 'lte', 'is', 'isNot'];
      if (ops.length && ops.every((o) => OPS.includes(o))) {
        return ops.every((o) => {
          const c = (cond as Row)[o];
          switch (o) {
            case 'in': return (c as unknown[]).includes(v);
            case 'notIn': return v !== null && v !== undefined && !(c as unknown[]).includes(v);
            case 'not': return c === null ? v !== null && v !== undefined : v !== null && v !== undefined && v !== c;
            case 'gte': return v != null && +v >= +c;
            case 'gt': return v != null && +v > +c;
            case 'lt': return v != null && +v < +c;
            case 'lte': return v != null && +v <= +c;
            case 'is': return c === null ? v == null : v != null && matches(v, c);
            case 'isNot': return c === null ? v != null : v == null || !matches(v, c);
            default: return false;
          }
        });
      }
      return matches(v ?? {}, cond);
    }
    return v === cond;
  });
}

function fakeDb(tables: Record<string, Row[]>) {
  const writes: Row[] = [];
  const model = (name: string) => {
    const rows = () => tables[name] ?? [];
    const agg = (q: Row, list: Row[]) => {
      const out: Row = { _count: { _all: list.length }, _max: {}, _min: {}, _sum: {} };
      for (const k of Object.keys(q._max ?? {})) for (const r of list) if (r[k] != null && (out._max[k] == null || r[k] > out._max[k])) out._max[k] = r[k];
      for (const k of Object.keys(q._min ?? {})) for (const r of list) if (r[k] != null && (out._min[k] == null || r[k] < out._min[k])) out._min[k] = r[k];
      for (const k of Object.keys(q._sum ?? {})) out._sum[k] = list.reduce((n, r) => n + Number(r[k] ?? 0), 0);
      return out;
    };
    return {
      findMany: jest.fn(async (q: Row = {}) => rows().filter((r) => matches(r, q.where))),
      findFirst: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      findUnique: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      count: jest.fn(async (q: Row = {}) => rows().filter((r) => matches(r, q.where)).length),
      aggregate: jest.fn(async (q: Row = {}) => agg(q, rows().filter((r) => matches(r, q.where)))),
      groupBy: jest.fn(async (q: Row) => {
        const groups = new Map<string, Row[]>();
        for (const r of rows().filter((x) => matches(x, q.where))) {
          const key = (q.by as string[]).map((k) => String(r[k])).join('|');
          groups.set(key, [...(groups.get(key) ?? []), r]);
        }
        return [...groups.values()].map((list) => ({ ...Object.fromEntries((q.by as string[]).map((k) => [k, list[0][k] ?? null])), ...agg(q, list) }));
      }),
      upsert: jest.fn(async (q: Row) => { writes.push({ model: name, ...q }); return { id: `${name}-${writes.length}` }; }),
      create: jest.fn(async (q: Row) => { writes.push({ model: name, op: 'create', ...q }); return { id: 'x' }; }),
      update: jest.fn(async (q: Row) => { writes.push({ model: name, op: 'update', ...q }); return { id: 'x' }; }),
    };
  };
  const cache = new Map<string, ReturnType<typeof model>>();
  const db: any = new Proxy({}, {
    get: (_t, name: string) => {
      if (name === '$transaction') return async (ops: Promise<unknown>[]) => Promise.all(ops);
      if (name === 'writes') return writes;
      if (!cache.has(name)) cache.set(name, model(name));
      return cache.get(name);
    },
  });
  return db;
}

const agencyService = (db: unknown) =>
  new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);

const STAGES = [
  { key: 'completed', isWon: true, isLost: false },
  { key: 'cancelled', isWon: false, isLost: true },
  { key: 'booking', isWon: false, isLost: false },
];
const D = (s: string) => new Date(s);
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const emp = (id: string, name: string) => ({ id, name, userId: `u-${id}` });
const NOK = emp('e-nok', 'Nok');
const TOM = emp('e-tom', 'Tom');

const deal = (id: string, agencyId: string, over: Row = {}): Row => ({
  id, bookingNo: `BK-${id}`, agencyId, deletedAt: null, status: 'completed', unitCount: 1, sellingPrice: 1_000_000, discount: 0,
  projectName: null, projectId: null, unit: null, soldAt: null, contractDate: null, bookingDate: null, saleId: 'u-sale',
  customerName: 'Buyer', agentName: null, dealType: 'sale', rentMonthly: null, rentMonths: null, ...over,
});
const plan = (id: string, agencyId: string, status: string, workflowTemplate: string | null, planDate: string, over: Row = {}): Row => ({
  id, agencyId, status, workflowTemplate, planDate: day(planDate), report: null, checkin: null, communicationType: null,
  planTime: null, actionType: null, purpose: [], outcome: null, communicationPlatform: null, createdAt: day(planDate),
  employeeId: NOK.id, employee: NOK, attendees: [], ...over,
});

/**
 * One agency with something of everything, on both sides of every boundary of November 2026
 * (Bangkok days), and the controls. ag2 has old sales and has gone quiet; ag3 has nothing.
 */
function world() {
  return fakeDb({
    dealStage: STAGES,
    agency: [
      { id: 'ag1', code: 'A1', name: 'Bayside', status: 'active', level: 'B', tier: 'gold', agencyType: 'company', mainProjects: [], tags: null },
      { id: 'ag2', code: 'A2', name: 'Quiet Homes', status: 'active', level: 'C', tier: 'gold', agencyType: 'freelance', mainProjects: [], tags: null },
      { id: 'ag3', code: 'A3', name: 'Nothing Yet', status: 'active', level: 'D', tier: 'new', agencyType: null, mainProjects: [], tags: null },
      { id: 'ag9', code: 'A9', name: 'Closed', status: 'inactive', level: 'D', tier: 'new', agencyType: null, mainProjects: [], tags: null },
    ],
    project: [{ id: 'pj-sky', name: 'Sky Tower' }],
    employee: [NOK, TOM],
    user: [{ id: 'u-sale', name: 'Sale Person' }, { id: 'u-e-nok', name: 'Nok' }],
    agencyAssignment: [{ agencyId: 'ag1', isActive: true, assignedAt: D('2026-01-01'), employee: NOK }],
    booking: [
      deal('w-dec', 'ag1', { soldAt: D('2026-11-30T18:00:00Z'), projectId: 'pj-sky', unit: 'A-1' }),  // 1 Dec in Bangkok: not November
      deal('w-nov', 'ag1', { contractDate: day('2026-11-15'), unitCount: 2 }),                     // November, 2 units
      deal('w-undated', 'ag1', {}),                                                                 // won, no date: all time only
      deal('o-open', 'ag1', { status: 'booking', soldAt: D('2026-11-10T03:00:00Z') }),              // control: open
      deal('w-old', 'ag2', { contractDate: day('2025-06-01') }),                                    // ag2 sold before
    ],
    visitPlan: [
      plan('v-nov', 'ag1', 'done', 'routine_visit', '2026-11-20', { attendees: [{ employee: TOM }], report: { summary: 'Met the owner' } }),
      plan('v-oct', 'ag1', 'done', null, '2026-10-25'),                                            // October
      plan('ct-nov', 'ag1', 'done', 'call_appointment', '2026-11-02', { communicationType: 'text', communicationPlatform: 'LINE' }),
      plan('open-nov', 'ag1', 'pending', 'routine_visit', '2026-11-28'),                           // a plan, not done
      plan('cx-nov', 'ag1', 'cancelled', 'routine_visit', '2026-11-12'),                           // control: cancelled
      plan('rep-nov', 'ag1', 'done', 'old_customer', '2026-11-03'),                                // control: report-only
      plan('v-ag2', 'ag2', 'done', 'routine_visit', '2026-08-01', { employeeId: TOM.id, employee: TOM }),
    ],
    callHistory: [
      { id: 'k-dec', agencyId: 'ag1', employeeId: NOK.id, direction: 'outbound', status: 'completed', durationSec: 40, startedAt: D('2026-11-30T18:00:00Z'), createdAt: D('2026-11-30T18:05:00Z'), contactName: 'Owner' },
      { id: 'k-upload', agencyId: 'ag1', employeeId: TOM.id, direction: 'outbound', status: 'completed', durationSec: 95, startedAt: null, createdAt: D('2026-11-10T03:00:00Z'), contactName: null },
      { id: 'k-1st', agencyId: 'ag1', employeeId: null, direction: 'outbound', status: 'completed', durationSec: null, startedAt: D('2026-10-31T17:30:00Z'), createdAt: D('2026-10-31T17:31:00Z'), contactName: null },
      { id: 'k-in', agencyId: 'ag1', employeeId: NOK.id, direction: 'inbound', status: 'completed', durationSec: 40, startedAt: D('2026-11-05T03:00:00Z'), createdAt: D('2026-11-05T03:00:00Z') }, // control
    ],
    officeVisit: [
      { id: 'ov-nov', agencyId: 'ag1', deletedAt: null, appointmentId: 'a-gallery', visitAt: D('2026-11-05T03:00:00Z'), customerName: 'Walk-in Ann', purpose: 'appointment', saleId: 'u-e-nok', saleIds: ['u-e-nok'] },
      { id: 'ov-dec', agencyId: 'ag1', deletedAt: null, appointmentId: null, visitAt: D('2026-12-02T03:00:00Z'), customerName: 'Later', purpose: 'walk_in', saleId: null, saleIds: [] },
    ],
    appointment: [
      { id: 'a-gallery', agencyId: 'ag1', deletedAt: null, status: 'checked_in', apptDate: day('2026-11-05'), customerName: 'Walk-in Ann', saleId: 'u-e-nok' },
      { id: 'a-legacy', agencyId: 'ag1', deletedAt: null, status: 'completed', apptDate: day('2026-11-07'), customerName: 'Old form', saleId: 'u-sale' },
      { id: 'a-pending', agencyId: 'ag1', deletedAt: null, status: 'pending', apptDate: day('2026-11-08'), customerName: 'Not yet', saleId: null }, // control
    ],
    customerLead: [
      { id: 'c-nov', agencyId: 'ag1', name: 'Customer One', createdAt: D('2026-11-30T16:59:59Z'), ownerIds: [NOK.id], ownerName: null, primaryType: 'lead', status: 'active', leadType: 'agency' },
      { id: 'c-dec', agencyId: 'ag1', name: 'Customer Two', createdAt: D('2026-11-30T17:00:00Z'), ownerIds: [], ownerName: 'Imported Seller', primaryType: 'lead', status: 'active', leadType: 'agency' },
    ],
    agencyCommission: [{ agencyId: 'ag1', type: 'commission', amount: 5000, periodDate: day('2026-11-20') }],
    visitReport: [{ summary: 'Met the owner', createdAt: D('2026-11-20T09:00:00Z'), visitPlan: { agencyId: 'ag1', employee: NOK } }],
  });
}

const NOV = rangePeriod('2026-11-01', '2026-11-30');
const NOW = D('2026-12-10T05:00:00Z');

// ─────────────────────────────────────────────────────────────────────────────
describe('the period the figures are counted over', () => {
  it('reads years, joining years that touch, or a From–To range, or nothing for all time', () => {
    expect(readMasterPeriod({})).toBeNull();
    expect(readMasterPeriod({ years: '2026, 2024,2025' })?.windows).toEqual([{ from: '2024-01-01', to: '2026-12-31' }]);
    expect(readMasterPeriod({ years: '2024,2026' })).toEqual({
      kind: 'years', label: '2024, 2026', windows: [{ from: '2024-01-01', to: '2024-12-31' }, { from: '2026-01-01', to: '2026-12-31' }],
    });
    expect(readMasterPeriod({ from: '2026-11-01', to: '2026-11-30' })).toEqual(NOV);
  });

  it('refuses what it cannot read, never guesses', () => {
    expect(() => readMasterPeriod({ years: '20x6' })).toThrow(BadRequestException);
    expect(() => readMasterPeriod({ years: '1999' })).toThrow(BadRequestException);
    expect(() => readMasterPeriod({ from: '2026-11-01' })).toThrow('both a From and a To');
    expect(() => readMasterPeriod({ from: '2026-02-30', to: '2026-03-01' })).toThrow(BadRequestException);
    expect(() => readMasterPeriod({ from: '2026-12-01', to: '2026-11-01' })).toThrow('starts after it ends');
    expect(() => readMasterPeriod({ years: '2026', from: '2026-01-01', to: '2026-01-31' })).toThrow('not both');
  });

  it('the period before is the same length and never overlaps', () => {
    expect(previousPeriod(NOV)?.windows).toEqual([{ from: '2026-10-01', to: '2026-10-31' }]);            // a month: the month before
    expect(previousPeriod(rangePeriod('2026-01-01', '2026-03-31'))?.windows).toEqual([{ from: '2025-10-01', to: '2025-12-31' }]);
    expect(previousPeriod(rangePeriod('2026-11-10', '2026-11-16'))?.windows).toEqual([{ from: '2026-11-03', to: '2026-11-09' }]);
    expect(previousPeriod(yearsPeriod([2026]))?.label).toBe('2025');
    expect(previousPeriod(yearsPeriod([2025, 2026]))?.label).toBe('2023, 2024');
    expect(previousPeriod(yearsPeriod([2024, 2026]))?.label).toBe('2021, 2023');
    expect(previousPeriod(null)).toBeNull();
    expect(previousPeriod(upToEndOf(NOV))).toBeNull();
    expect(wholeMonths('2026-11-01', '2026-11-30')).toBe(1);
    expect(wholeMonths('2026-11-02', '2026-11-30')).toBe(0);
  });

  it('days, ends, "as of" and membership', () => {
    expect(periodDays(NOV)).toBe(30);
    expect(periodDays(yearsPeriod([2024, 2026]))).toBe(366 + 365);
    expect(periodDays(null)).toBeNull();
    expect(periodEnd(yearsPeriod([2024, 2026]))).toBe('2026-12-31');
    expect(upToEndOf(NOV)?.windows).toEqual([{ from: null, to: '2026-11-30' }]);
    expect(asOfDay(NOV, NOW)).toBe('2026-11-30');               // a past period: its last day
    expect(asOfDay(yearsPeriod([2026]), NOW)).toBe('2026-12-10'); // not over yet: today in Bangkok
    expect(dayInPeriod('2026-11-30', NOV)).toBe(true);
    expect(dayInPeriod('2026-12-01', NOV)).toBe(false);
    expect(dayInPeriod(null, NOV)).toBe(false);
    expect(dayInPeriod(null, null)).toBe(true);
  });
});

describe('the master figures over a period are the same conditions plus dates', () => {
  it('with no period the conditions are exactly the ones the list always counted with', () => {
    const w = masterWhere({ not: null });
    expect(w.visits).toEqual(physicalVisitWhere());
    expect(w.callText).toEqual(keyedCallTextWhere()); // keyed as a call or a text (2026-12-27)
    expect(w.phone).toEqual(phoneCallsWeMadeWhere({ not: null }));
    expect(w.office).toEqual(officeVisitsOfAgencyWhere({ not: null }));
    expect(w.leads).toEqual({ agencyId: { not: null } });
  });

  it('counts November by Bangkok days, and a won deal by the day it was sold', async () => {
    const db = world();
    const r: any = await agencyService(db).masterStats(NOV);
    const f = r.agencies.ag1;
    expect(f.visitsWeMade).toBe(1);        // 20 Nov; October, cancelled, open and report-only are not
    expect(f.callTextActivities).toBe(1);
    expect(f.phoneCalls).toBe(2);          // uploaded 10 Nov with no start; 1 Nov 00:30 Bangkok. 1 Dec and inbound are not
    expect(f.callsWeMade).toBe(3);
    expect(f.theyVisitedUs).toBe(2);       // the office visit (its appointment once) + the old-form appointment
    expect(f.customersBrought).toBe(1);    // 30 Nov 23:59 Bangkok; 1 Dec 00:00 is December
    expect(f.unitsSold).toBe(2);           // the November contract; the 1 Dec sale and the undated one are not
    expect(r.undatedWonLeftOut).toBe(1);
    expect(f.lastContact).toEqual({ date: '2026-11-30', kind: 'customer' });
    expect(r.agencies.ag2).toBeUndefined(); // nothing in November
    expect(r.period).toEqual({ label: NOV.label, windows: NOV.windows });
  });

  it('all time is unchanged: every won deal, every visit', async () => {
    const r: any = await agencyService(world()).masterStats();
    expect(r.agencies.ag1.unitsSold).toBe(4);
    expect(r.agencies.ag1.visitsWeMade).toBe(2);
    expect(r.agencies.ag1.lastContact).toEqual({ date: '2026-12-02', kind: 'visited_us' });
    expect(r.agencies.ag2.lastContact).toEqual({ date: '2026-08-01', kind: 'visit' });
    expect(r.undatedWonLeftOut).toBe(0);
  });

  it('a period costs no more queries than all time', async () => {
    const count = (db: any) => ['booking', 'visitPlan', 'callHistory', 'officeVisit', 'appointment', 'customerLead', 'dealStage', 'agency', 'project', 'agencyActivityMark']
      .reduce((n, m) => n + Object.values(db[m]).reduce((k: number, fn: any) => k + (fn.mock?.calls.length ?? 0), 0), 0);
    const a = world();
    await agencyService(a).masterStats();
    const b = world();
    await agencyService(b).masterStats(NOV);
    // (November names no project, so it skips the one lookup that names them)
    expect(count(b)).toBeLessThanOrEqual(count(a));
    // ten until 2026-12-12; the last visit / call / text read the worked plans by kind and the Matrix ticks
    expect(count(a)).toBe(12);
  });

  it('the last contact is the newest day; a tie is named by the first kind', () => {
    expect(lastContactOf([{ kind: 'visit', date: '2026-11-02' }, { kind: 'customer', date: '2026-11-02' }, { kind: 'sale', date: null }]))
      .toEqual({ date: '2026-11-02', kind: 'visit' });
    expect(lastContactOf([])).toBeNull();
  });
});

describe('every number opens the records behind it, with who did each', () => {
  it.each([
    ['visits', 'visitsWeMade'], ['calls', 'callsWeMade'], ['customers', 'customersBrought'], ['units', 'dealsWon'], ['visitedUs', 'theyVisitedUs'],
  ] as const)('%s: as many rows as the figure, for November', async (kind, figure) => {
    const db = world();
    const svc = agencyService(db);
    const stats: any = await svc.masterStats(NOV);
    const recs = await svc.masterRecords('ag1', kind, NOV);
    expect(recs.rows).toHaveLength(stats.agencies.ag1[figure]);
    expect(recs.truncated).toBe(false);
  });

  it('names the people on each record by the id it holds, for their faces', async () => {
    const svc = agencyService(world());
    const visits = await svc.masterRecords('ag1', 'visits', NOV);
    expect(visits.rows[0]).toMatchObject({ source: 'plan', date: '2026-11-20', type: 'Visit', detail: 'Met the owner' });
    expect(visits.rows[0].who).toEqual([
      { name: 'Nok', employeeId: 'e-nok', userId: 'u-e-nok' }, { name: 'Tom', employeeId: 'e-tom', userId: 'u-e-tom' },
    ]);
    const calls = await svc.masterRecords('ag1', 'calls', NOV);
    expect(calls.rows.map((r) => [r.type, r.who.map((p) => p.name)])).toEqual([
      ['Phone call', ['Tom']], ['Text', ['Nok']], ['Phone call', []], // nobody recorded on that call: nobody named
    ]);
    expect(calls.rows[0].detail).toBe('1 min 35 s');
    const customers = await svc.masterRecords('ag1', 'customers', null);
    expect(customers.rows.map((r) => r.who.map((p) => p.name))).toEqual([['Imported Seller'], ['Nok']]);
    const units = await svc.masterRecords('ag1', 'units', NOV);
    expect(units.rows[0]).toMatchObject({ source: 'deal', date: '2026-11-15', units: 2, who: [{ name: 'Sale Person', userId: 'u-sale' }] });
    const visitedUs = await svc.masterRecords('ag1', 'visitedUs', NOV);
    expect(visitedUs.rows.map((r) => r.source)).toEqual(['appointment', 'office_visit']); // the gallery appointment is its office visit, once
  });

  it('all time lists the undated sale too, and says it has no date', async () => {
    const units = await agencyService(world()).masterRecords('ag1', 'units', null);
    expect(units.rows).toHaveLength(3);
    expect(units.rows.find((r) => r.id === 'w-undated')?.detail).toContain('no sale date recorded');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('the score rule', () => {
  const none: PeriodActivity = { visits: 0, calls: 0, customers: 0, units: 0 };

  it('weighs visits, calls, customers, units, growth and risk to 100', () => {
    expect(Object.values(SCORE_WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100);
    expect(GRADE_BANDS.map((b) => `${b.grade}${b.min}`)).toEqual(['A75', 'B50', 'C25', 'D0']);
  });

  it('an activity earns its share of the monthly target, capped, scaled to the period', () => {
    expect(targetFor('visits', 1)).toBe(2);
    expect(activityPoints('visits', 1, 1)).toBe(10);
    expect(activityPoints('visits', 8, 1)).toBe(20);              // capped
    expect(activityPoints('units', 6, 12)).toBe(15);              // a year asks for 12
    expect(targetFor('units', 7 / DAYS_PER_MONTH)).toBe(1);       // a week asks for at least one
  });

  it('a month counts as one and a year as twelve, so targets are whole numbers to check by hand', () => {
    const today = '2026-12-11';
    expect(scoringMonths(NOV, null, today)).toBe(1);                                         // 30 days, still 1
    expect(scoringMonths(rangePeriod('2026-02-01', '2026-02-28'), null, today)).toBe(1);
    expect(scoringMonths(rangePeriod('2026-10-01', '2026-12-31'), null, today)).toBe(3);    // a quarter
    expect(scoringMonths(yearsPeriod([2026]), null, today)).toBe(12);
    expect(scoringMonths(yearsPeriod([2024, 2026]), null, today)).toBe(24);
    expect(scoringMonths(yearsPeriod([2025, 2026]), null, today)).toBe(24);                 // one window of two years
    expect(scoringMonths(rangePeriod('2026-11-10', '2026-11-16'), null, today)).toBeCloseTo(7 / DAYS_PER_MONTH, 10);
    expect(scoringMonths(null, '2025-03-14', today)).toBe(22);                              // March 2025 to December 2026
    expect(scoringMonths(null, null, today)).toBe(1);
    expect(targetFor('visits', scoringMonths(yearsPeriod([2026]), null, today))).toBe(24);
  });

  it('growth: steady half, +50% all, -50% none, new all, nothing none, no period before not measured', () => {
    const a = (n: number): PeriodActivity => ({ visits: n, calls: 0, customers: 0, units: 0 });
    expect(growthOf(a(4), a(4))).toMatchObject({ status: 'steady', points: 5 });
    expect(growthOf(a(6), a(4))).toMatchObject({ status: 'up', points: 10, change: 0.5 });
    expect(growthOf(a(2), a(4))).toMatchObject({ status: 'down', points: 0, change: -0.5 });
    expect(growthOf(a(3), none)).toMatchObject({ status: 'new', points: 10 });
    expect(growthOf(none, none)).toMatchObject({ status: 'none', points: 0 });
    expect(growthOf(a(3), null)).toMatchObject({ status: 'not_measured', points: null });
  });

  it('risk: no contact, a falling trend, stopping selling - each with its reason', () => {
    const g = growthOf({ ...none, visits: 1 }, { ...none, visits: 4 });
    const r = riskOf({ current: { ...none, visits: 1 }, daysSinceContact: 45, soldBefore: true }, g);
    expect(r.reasons.map((x) => [x.key, x.points])).toEqual([['no_contact', 50], ['falling', 30], ['stopped_selling', 20]]);
    expect(r).toMatchObject({ level: 100, label: 'High' });
    expect(riskOf({ current: none, daysSinceContact: null, soldBefore: false }, growthOf(none, none)).reasons[0].text).toBe('No contact recorded');
    expect(riskOf({ current: none, daysSinceContact: 61, soldBefore: false }, growthOf(none, null)).level).toBe(65);
    expect(riskOf({ current: none, daysSinceContact: 3, soldBefore: false }, growthOf(none, null))).toMatchObject({ level: 0, label: 'Low', reasons: [] });
  });

  it('a month of results grades A; visits alone grade C; nothing grades D', () => {
    const month = 1;
    const star = scoreAgency({ current: { visits: 2, calls: 4, customers: 2, units: 1 }, previous: { visits: 2, calls: 4, customers: 2, units: 1 }, periodMonths: month, daysSinceContact: 2, soldBefore: true });
    expect(star).toMatchObject({ total: 95, grade: 'A' });
    const visitsOnly = scoreAgency({ current: { ...none, visits: 8 }, previous: { ...none, visits: 8 }, periodMonths: month, daysSinceContact: 1, soldBefore: false });
    expect(visitsOnly.parts).toEqual({ visits: 20, calls: 0, customers: 0, units: 0, growth: 5, risk: 10 });
    expect(visitsOnly).toMatchObject({ total: 35, grade: 'C' });
    expect(scoreAgency({ current: none, previous: none, periodMonths: month, daysSinceContact: null, soldBefore: false }).grade).toBe('D');
    expect(gradeOf(75)).toBe('A');
    expect(gradeOf(74)).toBe('B');
  });

  it('with no period before, growth is left out and the rest scaled to 100 - never guessed', () => {
    const s = scoreAgency({ current: { visits: 2, calls: 4, customers: 2, units: 1 }, previous: null, periodMonths: 1, daysSinceContact: 0, soldBefore: true });
    expect(s.parts.growth).toBeNull();
    expect(s.total).toBe(100);
  });

  it('the page explains the rule from the same numbers', () => {
    const e = scoreExplained();
    expect(e.weights).toBe(SCORE_WEIGHTS);
    expect(e.lines.join(' ')).toContain('up to 30 points - full at 1 unit a month');
    expect(e.lines.join(' ')).toContain('Grade: A 75+, B 50+, C 25+, D below 25');
  });

  it('activity tags come from the figures shown beside them', () => {
    const f = { visitsWeMade: 1, callTextActivities: 1, phoneCalls: 0, customersBrought: 0, unitsSold: 2, theyVisitedUs: 0 };
    expect(activityTagsOf(f, 1, 1)).toEqual(['visit', 'message', 'plan', 'sold']);    // the only Call / Text was a text
    expect(activityTagsOf({ ...f, phoneCalls: 1 }, 1, 0)).toEqual(['visit', 'call', 'message', 'sold']);
    expect(ACTIVITY_TAGS).toEqual(['visit', 'call', 'message', 'plan', 'brought_customer', 'sold', 'visited_us']);
  });
});

describe('the smart findings and seller performance', () => {
  const base = (id: string, over: Partial<ScoredAgency>): ScoredAgency => {
    const current = { visits: 0, calls: 0, customers: 0, units: 0, visitedUs: 0, salesValue: 0, ...(over.current ?? {}) };
    const previous = over.previous === undefined ? { visits: 0, calls: 0, customers: 0, units: 0 } : over.previous;
    return {
      id, name: id.toUpperCase(), code: id, sellers: [], lastContact: null, daysSinceContact: null, unitsUpToEnd: 0, ...over, current, previous,
      score: over.score ?? scoreAgency({ current, previous, periodMonths: 1, daysSinceContact: over.daysSinceContact ?? null, soldBefore: (over.unitsUpToEnd ?? 0) > 0 }),
    };
  };

  it('each finding names the numbers it was found from', () => {
    const rows = [
      base('fall', { current: { visits: 1, calls: 0, customers: 0, units: 0 } as never, previous: { visits: 4, calls: 2, customers: 0, units: 0 }, daysSinceContact: 3, sellers: [{ employeeId: 'e1', userId: null, name: 'Nok' }] }),
      base('quiet', { unitsUpToEnd: 5, daysSinceContact: 70, lastContact: { date: '2026-10-01', kind: 'visit' }, sellers: [{ employeeId: 'e1', userId: null, name: 'Nok' }] }),
      base('star', { current: { visits: 2, calls: 4, customers: 2, units: 1 } as never, daysSinceContact: 1, unitsUpToEnd: 1 }),
    ];
    const f = smartFindings(rows);
    const by = Object.fromEntries(f.map((x) => [x.key, x]));
    expect(by.falling.items[0]).toEqual({ agencyId: 'fall', name: 'FALL', code: 'fall', detail: 'Activity 6 → 1 (visits 4 → 1, calls 2 → 0, customers 0 → 0, units 0 → 0)' });
    expect(by.quiet_sellers.items.map((i) => i.detail)).toEqual(['Sold 5 units with us; last contact 2026-10-01, 70 days ago (a visit)']);
    expect(by.top_no_seller.items[0].agencyId).toBe('star');
    expect(by.top_no_seller.items[0].detail).toMatch(/^Score \d+ \([AB]\) · 1 unit · 2 customers · no seller assigned$/);
    expect(by.rising.items.map((i) => i.agencyId)).toEqual(['star']);
    expect(by.customers_not_visited).toBeUndefined(); // star was visited
    expect(f.every((x) => x.rule.length > 20)).toBe(true);
  });

  it('a seller\'s row is the sum of the agencies they look after', () => {
    const nok = { employeeId: 'e1', userId: 'u1', name: 'Nok' };
    const tom = { employeeId: 'e2', userId: null, name: 'Tom' };
    const rows = [
      base('a', { sellers: [nok], current: { visits: 2, calls: 1, customers: 1, units: 1, salesValue: 100 } as never, daysSinceContact: 1 }),
      base('b', { sellers: [nok, tom], current: { visits: 1, calls: 0, customers: 0, units: 0 } as never, daysSinceContact: 40 }),
    ];
    const s = sellerPerformance(rows);
    expect(s.map((x) => [x.name, x.agencies, x.visits, x.calls, x.customers, x.units, x.salesValue, x.quiet])).toEqual([
      ['Nok', 2, 3, 1, 1, 1, 100, 1], ['Tom', 1, 1, 0, 0, 0, 0, 1],
    ]);
    expect(s[0].agencyIds).toEqual(['a', 'b']);
    expect(s[0].avgScore).toBe(Math.round((rows[0].score.total + rows[1].score.total) / 2));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('the Scores page answer', () => {
  const scores = (db: any) => new AgencyScoresService(db, agencyService(db));

  it('shows each agency the Master figures for the period, its score, and writes nothing', async () => {
    const db = world();
    const svc = scores(db);
    const r = await svc.overview(NOV, NOW);
    const stats: any = await agencyService(world()).masterStats(NOV);
    const ag1 = r.agencies.find((a) => a.id === 'ag1')!;
    expect(ag1.figures).toMatchObject({
      units: stats.agencies.ag1.unitsSold, visits: stats.agencies.ag1.visitsWeMade, calls: stats.agencies.ag1.callsWeMade,
      customers: stats.agencies.ag1.customersBrought, visitedUs: stats.agencies.ag1.theyVisitedUs, texts: 1, openPlans: 1,
    });
    expect(ag1.previous).toEqual({ visits: 1, calls: 0, customers: 0, units: 0 }); // October: the null-template visit
    expect(ag1.tags).toEqual(['visit', 'call', 'message', 'plan', 'brought_customer', 'sold', 'visited_us']);
    expect(ag1.sellers).toEqual([{ employeeId: 'e-nok', userId: 'u-e-nok', name: 'Nok' }]);
    expect(ag1.commission).toEqual({ commission: 5000, bonus: 0 });
    expect(ag1.lastReport).toMatchObject({ summary: 'Met the owner', date: '2026-11-20', by: { name: 'Nok' } });
    expect(ag1.score.parts.units).toBe(30);
    expect(ag1.isFocus).toBe(false);
    expect(r.previousPeriod?.label).toBe('2026-10-01 – 2026-10-31');
    // November is one month: the targets beside the figures are the monthly ones, whole numbers
    expect([r.periodDays, r.periodMonths]).toEqual([30, 1]);
    expect(r.periodTargets).toEqual({ visits: 2, calls: 4, customers: 2, units: 1 });
    // one visit of a target of two is half the visit points, as the page shows it
    expect([ag1.figures.visits, ag1.score.parts.visits]).toEqual([1, 10]);
    // ag2 sold in 2025 and was last seen in August: "used to sell, no contact"
    const ag2 = r.agencies.find((a) => a.id === 'ag2')!;
    expect(ag2.daysSinceContact).toBe(121);
    expect(ag2.score.risk.reasons.map((x) => x.key)).toEqual(['no_contact', 'stopped_selling']);
    expect(r.findings.find((f) => f.key === 'quiet_sellers')?.items.map((i) => i.agencyId)).toEqual(['ag2']);
    // the inactive agency with nothing in the period is not listed; the active one with nothing is
    expect(r.agencies.map((a) => a.id).sort()).toEqual(['ag1', 'ag2', 'ag3']);
    expect(r.sellers.map((s) => [s.name, s.units])).toEqual([['Nok', 2]]);
    expect(r.unassignedAgencies).toBe(2);
    expect(r.years).toEqual([2025, 2026]);
    expect(db.writes).toEqual([]);
  });

  it('all years: figures for all time, growth not measured', async () => {
    const r = await scores(world()).overview(null, NOW);
    // the first record is the 2025-06-01 sale: June 2025 to December 2026
    expect(r.periodMonths).toBe(19);
    expect(r.periodTargets.visits).toBe(38);
    const ag1 = r.agencies.find((a) => a.id === 'ag1')!;
    expect(ag1.figures.units).toBe(4);
    expect(ag1.previous).toBeNull();
    expect(ag1.score.growth.status).toBe('not_measured');
    expect(r.period).toBeNull();
  });

  it('lists only the agencies in the caller\'s sight, and makes the totals from those', async () => {
    const r = await scores(world()).overview(NOV, NOW, { id: { in: ['ag2'] } });
    expect(r.agencies.map((a) => a.id)).toEqual(['ag2']);
    expect(r.totals.agencies).toBe(1);
    expect(r.totals.units).toBe(0);
    expect(r.sellers).toEqual([]);
  });

  it('saving a month writes that month\'s scores with the same rule, active agencies only', async () => {
    const db = world();
    const res = await scores(db).saveMonth(11, 2026, 'u-mgr');
    expect(res).toEqual({ calculated: 3, period: '2026-11-01 – 2026-11-30' });
    const ag1 = db.writes.find((w: Row) => w.where.agencyId_year_month.agencyId === 'ag1');
    const shown = (await scores(world()).overview(NOV)).agencies.find((a) => a.id === 'ag1')!.score;
    expect(ag1.update).toMatchObject({ overallScore: shown.total, grade: shown.grade, riskScore: shown.risk.level });
    expect(ag1.create).toMatchObject({ agencyId: 'ag1', month: 11, year: 2026, createdById: 'u-mgr' });
    expect(db.writes.some((w: Row) => w.where.agencyId_year_month.agencyId === 'ag9')).toBe(false);
  });
});

describe('the page\'s own rules (web/src/utils/agencyScores.ts)', () => {
  const sp = (q: string) => new URLSearchParams(q);

  it('opens on this year; reads All years, picked years or a From–To from its own keys', () => {
    const read = (q: string) => periodFromSearch((k) => sp(q).get(k), 2026);
    expect(read('section=scores')).toEqual({ kind: 'years', years: [2026] });
    expect(read('scoreYears=2026,2024,2026,abc')).toEqual({ kind: 'years', years: [2024, 2026] });
    expect(read('scoreAll=1&scoreYears=2025')).toEqual({ kind: 'all' });
    expect(read('scoreFrom=2026-11-01&scoreTo=2026-11-30')).toEqual({ kind: 'range', from: '2026-11-01', to: '2026-11-30' });
    // the Agencies hub's other filters are never read as a period
    expect(read('from=2026-01-01&to=2026-01-31&years=2020')).toEqual({ kind: 'years', years: [2026] });
  });

  it('writes the period back over its own keys only, and asks the server the same', () => {
    const next = periodSearch({ kind: 'range', from: '2026-11-01', to: '2026-11-30' }, sp('section=scores&scoreView=list&scoreYears=2025'));
    expect(Object.fromEntries(next)).toEqual({ section: 'scores', scoreView: 'list', [PERIOD_PARAMS.from]: '2026-11-01', [PERIOD_PARAMS.to]: '2026-11-30' });
    expect(periodParams({ kind: 'years', years: [2024, 2026] })).toEqual({ years: '2024,2026' });
    expect(periodParams({ kind: 'range', from: '2026-11-01', to: '2026-11-30' })).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(periodParams({ kind: 'all' })).toEqual({});
    // and whatever it asks for, the server reads as the same period
    expect(readMasterPeriod(periodParams({ kind: 'years', years: [2024, 2026] }))?.label).toBe('2024, 2026');
    expect(readMasterPeriod(periodParams({ kind: 'all' }))).toBeNull();
    expect([rangeIsValid('2026-11-01', '2026-11-30'), rangeIsValid('2026-11-30', '2026-11-01'), rangeIsValid('2026-11-01', '')]).toEqual([true, false, false]);
  });

  it('picking years: one, several, never none', () => {
    expect(toggleYear([2026], 2025)).toEqual([2025, 2026]);
    expect(toggleYear([2025, 2026], 2025)).toEqual([2026]);
    expect(toggleYear([2026], 2026)).toEqual([2026]);
  });

  it('every record opens where it lives; a phone call, which has no page, opens its customer or its agency', () => {
    expect(recordLink({ source: 'plan', id: 'p1' })).toBe('/visits/p1');
    expect(recordLink({ source: 'customer', id: 'c1' })).toBe('/customers/c1');
    expect(recordLink({ source: 'deal', id: 'd1' })).toBe('/deals?open=d1');
    expect(recordLink({ source: 'office_visit', id: 'o1' })).toBe('/office-visits?open=o1');
    expect(recordLink({ source: 'appointment', id: 'a1' })).toBe('/appointments?appointment=a1');
    expect(recordLink({ source: 'phone_call', id: 'k1', customerId: 'c1' }, 'ag1')).toBe('/customers/c1');
    expect(recordLink({ source: 'phone_call', id: 'k1' }, 'ag1')).toBe('/agencies/ag1?tab=Activity');
    expect(recordLink({ source: 'phone_call', id: 'k1', agency: { id: 'ag2', name: 'B' } })).toBe('/agencies/ag2?tab=Activity');
    expect(recordLink({ source: 'phone_call', id: 'k1' })).toBeNull();
  });

  const answer = async () => (await new AgencyScoresService(world() as never, agencyService(world())).overview(NOV, NOW)) as unknown as Overview;

  it('ranks most visited first, ties broken by the next figure, then the name', async () => {
    const o = await answer();
    const row = (id: string, visits: number, customers: number, name = id) =>
      ({ ...o.agencies[0], id, name, figures: { ...o.agencies[0].figures, visits, customers } }) as ScoreRow;
    const ranked = rankBy([row('a', 1, 0, 'Zed'), row('b', 3, 0), row('c', 1, 2), row('d', 1, 0, 'Able')], 'visits', ['customers']);
    expect(ranked.map((r) => r.id)).toEqual(['b', 'c', 'd', 'a']);
  });

  it('searches the agency, its sellers and its tags; a tag filter needs every tag picked', async () => {
    const o = await answer();
    expect(filterRows(o.agencies, { query: 'nok' }, o.tagLabels).map((r) => r.id)).toEqual(['ag1']);
    expect(filterRows(o.agencies, { query: 'brought a customer' }, o.tagLabels).map((r) => r.id)).toEqual(['ag1']);
    expect(filterRows(o.agencies, { query: 'no seller' }, o.tagLabels).map((r) => r.id).sort()).toEqual(['ag2', 'ag3']);
    expect(filterRows(o.agencies, { query: '', tags: ['sold', 'message'] }).map((r) => r.id)).toEqual(['ag1']);
    expect(filterRows(o.agencies, { query: '', agencyType: 'freelance' }).map((r) => r.id)).toEqual(['ag2']);
    expect(filterRows(o.agencies, { query: '', activeOnly: true }).map((r) => r.id)).toEqual(['ag1']);
  });

  it('the score sheet adds up to the server\'s score, with every part beside its figure', async () => {
    const o = await answer();
    for (const r of o.agencies) {
      const sheet = scoreSheet(r, o);
      expect(sheet.lines.map((l) => l.points)).toEqual(['visits', 'calls', 'customers', 'units', 'growth', 'risk'].map((p) => r.score.parts[p as never]));
      expect(Math.round((sheet.earned * 100) / sheet.outOf)).toBe(r.score.total);
      expect(sheet.grade).toBe(r.score.grade);
    }
    const ag1 = scoreSheet(o.agencies.find((a) => a.id === 'ag1')!, o);
    expect(ag1.lines[0]).toMatchObject({ figure: '1 of a target of 2', working: '20 × 1 ÷ 2 = 10', points: 10, kind: 'visits' });
    expect(ag1.lines[3]).toMatchObject({ figure: '2 of a target of 1', working: '2 reaches the target: all 30', points: 30 });
    const all = (await new AgencyScoresService(world() as never, agencyService(world())).overview(null, NOW)) as unknown as Overview;
    const allAg1 = scoreSheet(all.agencies.find((a) => a.id === 'ag1')!, all);
    expect(allAg1.outOf).toBe(90);
    expect(allAg1.lines[4]).toMatchObject({ points: null, working: 'Left out; the other parts are scaled to 100' });
  });
});

describe('the Scores page is management\'s', () => {
  it('the whole controller answers managers and admins only', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AgencyScoresController)).toEqual(['manager', 'super_admin', 'admin']);
  });

  it('a records request must name an agency and a figure', async () => {
    const ctl = new AgencyScoresController({} as never, { records: jest.fn() } as never);
    await expect(ctl.records(undefined as never, undefined, 'visits')).rejects.toThrow('Which agency?');
    await expect(ctl.records(undefined as never, 'ag1', 'everything')).rejects.toThrow(BadRequestException);
  });

  const web = (p: string) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', p), 'utf8');

  it('the hub shows the Scores tab to management only', () => {
    expect(web('pages/AgencyHub.tsx')).toMatch(/\.\.\.\(can\(user, SCORES_ROLES\) \? \[\{ key: 'scores', label: 'Scores', render: \(\) => <AgencyScorePage \/> \}\] : \[\]\)/);
    expect(web('pages/AgencyHub.tsx')).toContain('const SCORES_ROLES = ADMIN_ROLES;');
  });

  it('the old visit-plan count is gone from the page and the button', () => {
    const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'agency-scores', 'agency-scores.controller.ts'), 'utf8');
    expect(ctl).not.toMatch(/visitCount \* 10/);
    expect(web('pages/AgencyScorePage.tsx')).not.toContain('AI Calculate');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Owner, 2026-12-15: "all this should be interactive if we click on this it need to show us the date
// activities"; the history by seller and closer of the customer or deal behind a record; From–To.

const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager', name: 'Max' } as never;
const SELLER = { id: 'u-sale', role: 'sales', activeRole: 'sales', employeeId: 'e-sale', name: 'Sale Person' } as never;

describe('the totals at the top open what they counted', () => {
  const services = (db: any) => new AgencyScoresService(db as never, agencyService(db));

  it.each([['November', NOV], ['all years', null]] as const)('%s: each list adds up to its total', async (_name, period) => {
    const svc = services(world());
    const { totals } = (await svc.overview(period, NOW)) as unknown as Overview;
    for (const kind of ['visits', 'calls', 'customers', 'visitedUs'] as const) {
      const { rows } = await svc.allRecords(kind, period);
      expect([kind, rows.length]).toEqual([kind, totals[kind]]);
    }
    const sales = (await svc.allRecords('units', period)).rows;
    expect(sales.reduce((n, r) => n + (r.units ?? 0), 0)).toBe(totals.units);
    expect(sales.reduce((n, r) => n + (r.value ?? 0), 0)).toBe(totals.salesValue);
    expect(totals.units).toBeGreaterThan(0);
  });

  it('every row names its agency, newest first, with the customer and the deal it is about', async () => {
    const svc = services(world());
    const visits = await svc.allRecords('visits', null);
    expect(visits.agencyId).toBeNull();
    expect(visits.rows.map((r) => [r.id, r.agency?.name])).toEqual([['v-nov', 'Bayside'], ['v-oct', 'Bayside'], ['v-ag2', 'Quiet Homes']]);
    expect((await svc.allRecords('customers', NOV)).rows[0]).toMatchObject({ id: 'c-nov', customerId: 'c-nov', agency: { id: 'ag1', name: 'Bayside' } });
    expect((await svc.allRecords('units', NOV)).rows[0]).toMatchObject({ id: 'w-nov', dealId: 'w-nov', value: 1_000_000 });
    // one agency's list is as it was: it does not repeat the agency on each row
    const one = await svc.records('ag1', 'visits', null);
    expect([one.agencyId, one.rows[0].agency]).toEqual(['ag1', undefined]);
  });

  it('a rental adds its unit and no sales value, as in the total', async () => {
    const db = fakeDb({
      dealStage: STAGES, agency: [{ id: 'ag1', name: 'Bayside', status: 'active' }],
      booking: [deal('rent', 'ag1', { dealType: 'rental', rentMonthly: 20_000, rentMonths: 12, soldAt: D('2026-11-10T03:00:00Z') })],
    });
    expect((await services(db).allRecords('units', NOV)).rows).toEqual([expect.objectContaining({ id: 'rent', units: 1, value: 0 })]);
  });

  it('leaves out a record whose agency is gone, and the agencies outside the sight', async () => {
    const db = world();
    db.agency.findMany.mockImplementation(async (q: Row) => [{ id: 'ag2', name: 'Quiet Homes' }].filter((r) => matches(r, q.where)));
    expect((await services(db).allRecords('visits', null)).rows.map((r) => r.id)).toEqual(['v-ag2']);
    const mine = await services(world()).allRecords('visits', null, { id: { in: ['ag2'] } });
    expect(mine.rows.map((r) => r.agency?.id)).toEqual(['ag2']);
  });

  it('a list too long to carry says so', async () => {
    const db = fakeDb({
      agency: [{ id: 'ag1', name: 'Bayside', status: 'active' }], employee: [NOK],
      visitPlan: Array.from({ length: 501 }, (_, i) => plan(`v${i}`, 'ag1', 'done', 'routine_visit', '2026-11-20')),
    });
    const { rows, truncated } = await services(db).allRecords('visits', NOV);
    expect([rows.length, truncated]).toEqual([500, true]);
  });

  it('the controller asks for every agency only when told to, within the caller\'s sight', async () => {
    const allRecords = jest.fn(async () => ({ rows: [] }));
    const records = jest.fn();
    const ctl = new AgencyScoresController(world() as never, { allRecords, records } as never);
    await ctl.records(MGR, 'all', 'visits', '2026-11-01', '2026-11-30');
    expect(allRecords).toHaveBeenLastCalledWith('visits', NOV, null);
    await ctl.records(SELLER, 'all', 'visits');
    expect((allRecords.mock.calls as unknown[][])[1][2]).not.toBeNull();
    expect(records).not.toHaveBeenCalled();
    await expect(ctl.records(MGR, 'all', 'everything')).rejects.toThrow(BadRequestException);
  });
});

describe('the history behind a record, by seller and closer', () => {
  const t = (n: number) => D(`2026-11-${String(n).padStart(2, '0')}T03:00:00Z`);
  const visit = (id: string, over: Row): Row => ({
    id, deletedAt: null, bookingId: null, leadId: null, visitNo: null, visitAt: t(1), note: null, result: null, feedback: null, problemHelp: null, nextAction: null,
    nextVisitDate: null, discussionTopics: [], createdById: null, saleId: null, photos: null, ...over,
  });
  // `more` adds rows to the tables, for the tests that need them
  const history = (more: Record<string, Row[]> = {}) => fakeDb(Object.entries(more).reduce((all, [k, rows]) => ({ ...all, [k]: [...(all[k] ?? []), ...rows] }), {
    dealStage: [{ key: 'negotiation', label: 'Negotiation' }, { key: 'booking', label: 'Booking' }],
    agency: [{ id: 'ag1', name: 'Bayside' }],
    project: [{ id: 'pj-sky', name: 'Sky Tower' }],
    customerLead: [
      { id: 'c1', name: 'Customer One', agencyId: 'ag1', ownerIds: ['e-nok', 'e-nologin'], closerIds: ['e-tom'] },
      { id: 'c2', name: 'Somebody Else', agencyId: 'ag1', ownerIds: [], closerIds: [] },
    ],
    employee: [{ ...NOK, photoUrl: null }, { ...TOM, photoUrl: 'tom.jpg' }, { id: 'e-nologin', name: 'Gone Seller', userId: null, photoUrl: null }],
    user: [
      { id: 'u-e-nok', name: 'Nok', role: 'sales', photoUrl: null }, { id: 'u-e-tom', name: 'Tom', role: 'closer', photoUrl: 'tom.jpg' },
      { id: 'u-old', name: 'Old Seller', role: 'sales', photoUrl: null }, { id: 'u-admin', name: 'Admin', role: 'admin', photoUrl: null },
    ],
    booking: [
      { ...deal('d1', 'ag1'), leadId: 'c1', saleId: 'u-e-nok', closerId: 'u-e-tom', status: 'negotiation', projectId: 'pj-sky', unit: 'A-1', unitIds: [], holdNote: 'Waiting for the bank', holdNoteAt: t(9), holdNoteById: 'u-e-nok' },
      { ...deal('d2', 'ag1'), leadId: 'c1', saleId: 'u-e-nok', closerId: null, status: 'booking', unitIds: [], holdNote: 'Wants a higher floor', holdNoteAt: t(8), holdNoteById: 'u-e-tom' },
      { ...deal('d-nobody', null as never), leadId: null, saleId: null, closerId: null, unitIds: [], holdNote: null, holdNoteAt: null, holdNoteById: null },
    ],
    officeVisit: [
      visit('ov-deal', { bookingId: 'd1', leadId: 'c1', visitAt: t(7), note: 'Saw the show unit', saleId: 'u-e-tom' }),
      visit('ov-lead', { leadId: 'c1', visitAt: t(2), note: 'First meeting', saleId: 'u-old' }),
      visit('ov-other', { leadId: 'c2', visitAt: t(3), note: 'Not this customer' }),
    ],
    auditLog: [
      { id: 'log1', entity: 'deal', entityId: 'd1', action: 'update', userId: 'u-admin', createdAt: t(6), metadata: { before: { stage: 'booking' }, after: { stage: 'negotiation' } } },
    ],
    dealFollowUp: [{ id: 'f1', bookingId: 'd2', withWhom: 'customer', channel: 'call', note: 'Asked for the price list', byId: 'u-e-nok', createdAt: t(5) }],
    conversationLog: [{ id: 'talk1', customerLeadId: 'c1', topic: 'Price', details: 'Too high', customerNeeds: null, result: null, nextAction: null, authorId: 'u-e-nok', createdAt: t(4) }],
  } as Record<string, Row[]>));
  const load = async (of: Row, more: Record<string, Row[]> = {}) =>
    JSON.parse(JSON.stringify(await new AgencyScoresService(history(more) as never, {} as never).history(MGR, of))) as RecordHistory;

  it('a customer: every deal of theirs and what is kept on the customer, told once, newest first', async () => {
    const h = await load({ customerId: 'c1' });
    expect(h.customer).toEqual({ id: 'c1', name: 'Customer One' });
    expect(h.deals.map((d) => [d.id, d.title, d.stage])).toEqual([['d1', 'Sky Tower · unit A-1', 'Negotiation'], ['d2', 'Buyer', 'Booking']]);
    expect(h.entries.map((e) => [e.id, e.dealId])).toEqual([
      ['hold-note-d1', 'd1'], ['hold-note-d2', 'd2'], ['visit-ov-deal', 'd1'], ['log1', 'd1'], ['follow-f1', 'd2'], ['talk-talk1', null], ['visit-ov-lead', null],
    ]);
    expect([h.cut, h.missing]).toEqual([false, []]);
  });

  it('a deal: that deal and its customer, not the customer\'s other deals', async () => {
    const h = await load({ customerId: 'c1', dealId: 'd1' });
    expect(h.deals.map((d) => d.id)).toEqual(['d1']);
    expect(h.entries.map((e) => e.id)).toEqual(['hold-note-d1', 'visit-ov-deal', 'log1', 'talk-talk1', 'visit-ov-lead']);
  });

  it('says who was the seller and who the closer, the one before a reassignment too', async () => {
    const h = await load({ customerId: 'c1' });
    const role = Object.fromEntries(h.entries.map((e) => [e.id, e.roles]));
    expect(role['talk-talk1']).toEqual(['seller']);
    expect(role['visit-ov-deal']).toEqual(['closer']);
    expect(role['visit-ov-lead']).toEqual(['seller']);   // no longer named: by the role of the account
    expect(role.log1).toEqual([]);                        // an administrator is neither
    expect(h.people.map((p) => [p.name, p.roles, p.count])).toEqual([
      ['Nok', ['seller'], 3], ['Old Seller', ['seller'], 1], ['Gone Seller', ['seller'], 0], ['Tom', ['closer'], 2], ['Admin', [], 1],
    ]);
    expect(h.people.find((p) => p.name === 'Tom')?.photoUrl).toBe('tom.jpg');
  });

  it('a person named as both is both; nobody is guessed', () => {
    const r = { sellers: [{ userId: 'a', name: 'A' }], closers: [{ userId: 'a', name: 'A' }], accountRole: new Map([['x', 'admin'], ['c', 'closer']]) };
    expect([rolesOf('a', r), rolesOf('c', r), rolesOf('x', r), rolesOf('who', r), rolesOf(null, r)]).toEqual([['seller', 'closer'], ['closer'], [], [], []]);
    expect(historyPeople(withRoles([], r), r)).toEqual([expect.objectContaining({ name: 'A', roles: ['seller', 'closer'], count: 0, last: null })]);
  });

  it('refuses a customer or a deal that is gone, and never answers for "no customer"', async () => {
    const svc = new AgencyScoresService(history() as never, {} as never);
    await expect(svc.history(MGR, { customerId: 'nobody' })).rejects.toThrow('This customer is no longer in the system.');
    await expect(svc.history(MGR, { dealId: 'nothing' })).rejects.toThrow('This deal is no longer in the system.');
    await expect(svc.history(MGR, {})).rejects.toThrow('Which customer or deal?');
  });

  it('the controller gives it within the caller\'s sight', async () => {
    const db = history();
    const ctl = new AgencyScoresController(db as never, new AgencyScoresService(db as never, {} as never));
    await expect(ctl.history(MGR)).rejects.toThrow('Which customer or deal?');
    await expect(ctl.history(MGR, 'c1')).resolves.toMatchObject({ customer: { id: 'c1' } });
    await expect(ctl.history(MGR, undefined, 'd-nobody')).resolves.toMatchObject({ customer: null, agencyId: null });
    // the roles guard keeps a seller out; if it were ever opened to one, this still holds
    await expect(ctl.history(SELLER, 'c2')).rejects.toThrow(ForbiddenException);
    await expect(ctl.history(SELLER, undefined, 'd-nobody')).rejects.toThrow(ForbiddenException);
  });

  it('a unit sold with no customer shows what its seller wrote: the deal\'s note and its task reports (owner, 2026-12-30)', async () => {
    const sold = { ...deal('d-sold', 'ag1'), leadId: null, saleId: 'u-e-nok', closerId: null, status: 'booking', unitIds: [], holdNote: null, holdNoteAt: null,
      holdNoteById: null, note: 'Irina paid the deposit in cash; she chooses the unit with the agent next week', createdAt: t(10), createdById: 'u-e-nok' };
    const task = (id: string, over: Row): Row => ({
      id, title: 'Send the contract', dealId: 'd-sold', customerLeadId: null, privateOwnerId: null, assignedToId: 'e-nok', assigneeIds: [], createdById: 'u-e-nok',
      submittedAt: t(12), doneAt: t(13), updatedAt: t(13), assignedTo: { userId: 'u-e-nok', name: 'Nok' }, ...over,
    });
    const h = await load({ dealId: 'd-sold' }, {
      booking: [sold],
      task: [
        task('tk1', { report: { completion: { text: 'Contract signed', at: t(13).toISOString(), byUserId: 'u-e-nok', byName: 'Nok' }, photos: [{ url: 'https://x.test/c.jpg' }] } }),
        // NEGATIVE: another seller's private task on the same deal
        task('tk-private', { privateOwnerId: 'e-someone', report: { completion: { text: 'Private words', at: t(14).toISOString(), byUserId: 'u-old', byName: 'Old Seller' } } }),
      ],
    });
    expect(h.entries.map((e) => [e.id, e.title, e.dealId])).toEqual([
      ['task-done-tk1', 'Task done: Send the contract', 'd-sold'],
      ['task-report-tk1', 'Task report: Send the contract: photos', 'd-sold'],
      ['deal-note-d-sold', 'Note on the deal', 'd-sold'],
    ]);
    expect(h.entries.find((e) => e.id === 'task-report-tk1')?.photos).toEqual(['https://x.test/c.jpg']);
    expect(h.entries.every((e) => !/Private words/.test(String(e.text)))).toBe(true);
    // the seller is no longer "nothing recorded"
    expect(h.people.map((p) => [p.name, p.roles, p.count])).toEqual([['Nok', ['seller'], 3]]);
    expect(h.entries.map((e) => e.roles)).toEqual([['seller'], ['seller'], ['seller']]);
    expect(h.missing).toEqual([]);
  });

  it('reads only', async () => {
    const db = history();
    await new AgencyScoresService(db as never, {} as never).history(MGR, { customerId: 'c1' });
    expect(db.writes).toEqual([]);
  });

  it('on the page: by words, by role, by person, by days; and each entry opens where it is updated', async () => {
    const h = await load({ customerId: 'c1' });
    const all = { query: '', role: null, person: null, dates: null };
    const ids = (f: Row) => filterHistory(h.entries as PageEntry[], { ...all, ...f }).map((e) => e.id);
    expect(ids({})).toHaveLength(7);
    expect(ids({ role: 'closer' })).toEqual(['hold-note-d2', 'visit-ov-deal']);
    expect(ids({ person: 'u-e-nok' })).toEqual(['hold-note-d1', 'follow-f1', 'talk-talk1']);
    expect(ids({ query: 'price' })).toEqual(['follow-f1', 'talk-talk1']);
    expect(ids({ dates: { from: '2026-11-05', to: '2026-11-07' } })).toEqual(['visit-ov-deal', 'log1', 'follow-f1']);
    expect(ids({ dates: 'backwards' })).toEqual([]);
    expect(entryLink({ id: 'visit-ov-deal', dealId: 'd1' }, 'c1')).toBe('/office-visits?open=ov-deal');
    expect(entryLink({ id: 'log1', dealId: 'd1' }, 'c1')).toBe('/deals?open=d1');
    expect(entryLink({ id: 'talk-talk1', dealId: null }, 'c1')).toBe('/customers/c1');
    expect(entryLink({ id: 'talk-talk1', dealId: null }, null)).toBeNull();
    expect(historyParams({ customerId: 'c1', dealId: null })).toEqual({ customerId: 'c1' });
    expect(historyParams({})).toBeNull();
  });
});

describe('From and To beside a search box', () => {
  const today = '2026-12-15';
  it('reads both days, or one of them, and waits for a year being typed', () => {
    expect(readDates({ from: '', to: '' }, today)).toBeNull();
    expect(readDates({ from: '2026-11-01', to: '2026-11-30' }, today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(readDates({ from: '2026-11-01', to: '' }, today)).toEqual({ from: '2026-11-01', to: today });
    expect(readDates({ from: '', to: '2026-11-30' }, today)).toEqual({ from: '2000-01-01', to: '2026-11-30' });
    expect(readDates({ from: '0202-11-01', to: '' }, today)).toBeNull();
    expect(readDates({ from: '2026-11-30', to: '2026-11-01' }, today)).toBe('backwards');
    expect(readDates({ from: '2027-01-05', to: '' }, today)).toEqual({ from: '2027-01-05', to: '2027-01-05' }); // a day ahead is that day
  });

  it('what it reads is a period the server takes', () => {
    const r = readDates({ from: '', to: '2026-11-30' }, today) as { from: string; to: string };
    expect(readMasterPeriod(r)?.windows).toEqual([r]);
  });

  it('a record with no day is in no range', () => {
    const r = { from: '2026-11-01', to: '2026-11-30' };
    expect([dayWithin('2026-11-30', r), dayWithin('2026-12-01', r), dayWithin(null, r), dayWithin(null, null)]).toEqual([true, false, false, true]);
  });
});
