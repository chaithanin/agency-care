import * as fs from 'fs';
import * as path from 'path';
import { keyedAs, keyedAsWhere } from '../../src/common/activity-label';
import {
  isKeyedCallTextDone, isPhysicalVisitDone, keyedCallTextWhere, physicalVisitWhere,
} from '../../src/common/reporting-metrics';
import { REPORT_ONLY_KEYS } from '../../src/common/report-types';
import { planKinds } from '../../src/work-ledger/work-ledger.rules';
import { sellerPerfWhere } from '../../src/scheduling/seller-performance.rules';

/**
 * One count of visits and calls on every page (owner, 2026-12-27: "Every keyed activity, its topic" -
 * each activity a seller keys in counts once, under the topic chosen when keying it, the same on every
 * page).
 *
 * The Seller Report and the Management Dashboard sort plans in memory with the work ledger's
 * `planKinds`. The Agency Score, the agency page, KPI, the Sale Activity report, My Day, Seller
 * Performance and the daily summary count in SQL. Before, "a visit we made" there was every worked
 * plan that was not a `call_appointment`, so a Matrix C / U / B / O tick's plan (no template, its action
 * says what it was), a Call or LINE Follow-up and a Visit Us plan all read as a visit. These prove the
 * SQL form (`keyedAsWhere`) answers exactly what the ledger answers, for every template and action.
 */

type Row = { workflowTemplate: string | null; actionType: string | null };

/** A Prisma `where` read against one row - only the shapes keyedAsWhere writes. */
function matches(where: unknown, row: Row): boolean {
  const w = where as Record<string, unknown>;
  return Object.entries(w).every(([key, cond]) => {
    if (key === 'OR') return (cond as unknown[]).some((c) => matches(c, row));
    if (key === 'AND') return (cond as unknown[]).every((c) => matches(c, row));
    if (key === 'NOT') {
      // SQL: NOT (col = x) is NULL - not true - when col is NULL
      const [[field]] = Object.entries(cond as object);
      if (row[field as keyof Row] == null) return false;
      return !matches(cond, row);
    }
    if (key === 'id') return !((cond as { in?: unknown[] }).in?.length === 0);
    const value = row[key as keyof Row];
    if (cond === null) return value == null;
    const c = cond as { equals?: string; mode?: string };
    if (c.equals !== undefined) {
      if (value == null) return false;
      return c.mode === 'insensitive' ? value.toLowerCase() === c.equals.toLowerCase() : value === c.equals;
    }
    throw new Error(`unexpected condition on ${key}: ${JSON.stringify(cond)}`);
  });
}

const TEMPLATES: (string | null)[] = [
  null, '', 'call_appointment', 'call_followup', 'line_followup', 'routine_visit', 'visit_agency', 'visit_us',
  'bring_customer', 'event', 'other', 'onboarding', 'training', 'something_new', 'ROUTINE_VISIT', 'Call_Followup',
  ...REPORT_ONLY_KEYS,
];
const ACTIONS: (string | null)[] = [
  null, '', 'call', 'line', 'visit', 'visit_us', 'bring_customer', 'event', 'other', 'orientation_day',
  'Visit', 'CALL', 'Line', 'free text the seller typed',
];
const GRID: Row[] = TEMPLATES.flatMap((workflowTemplate) => ACTIONS.map((actionType) => ({ workflowTemplate, actionType })));

const ledgerVisit = (r: Row) => planKinds({ status: 'done', ...r }).includes('visit_agency');
const ledgerContact = (r: Row) => planKinds({ status: 'done', ...r }).some((k) => k === 'call_agency' || k === 'text_agency' || k === 'call_or_text');
const label = (r: Row) => `template ${JSON.stringify(r.workflowTemplate)}, action ${JSON.stringify(r.actionType)}`;

describe('keyed as: one rule for visits and calls (SQL and memory = the work ledger)', () => {
  it(`a visit we made: keyedAsWhere(['visit']) and keyedAs agree with the ledger on all ${GRID.length} rows`, () => {
    const where = keyedAsWhere(['visit']);
    const wrong = GRID.filter((r) => matches(where, r) !== ledgerVisit(r) || keyedAs(r, ['visit']) !== ledgerVisit(r));
    expect(wrong.map(label)).toEqual([]);
  });

  it('a call or a text we made: keyedAsWhere([call, line]) and keyedAs agree with the ledger on every row', () => {
    const where = keyedAsWhere(['call', 'line']);
    const wrong = GRID.filter((r) => matches(where, r) !== ledgerContact(r) || keyedAs(r, ['call', 'line']) !== ledgerContact(r));
    expect(wrong.map(label)).toEqual([]);
  });

  const cases: [string, Row, 'visit' | 'contact' | 'neither'][] = [
    ['a legacy plan with no template and no action (history kept)', { workflowTemplate: null, actionType: null }, 'visit'],
    ['a Visit Agency plan', { workflowTemplate: 'routine_visit', actionType: 'visit' }, 'visit'],
    ['a Matrix V tick\'s plan', { workflowTemplate: null, actionType: 'visit' }, 'visit'],
    ['a Matrix C tick\'s plan - was counted as a visit before', { workflowTemplate: null, actionType: 'call' }, 'contact'],
    ['a Matrix U tick\'s plan - was counted as a visit before', { workflowTemplate: null, actionType: 'visit_us' }, 'neither'],
    ['a Matrix B tick\'s plan - was counted as a visit before', { workflowTemplate: null, actionType: 'bring_customer' }, 'neither'],
    ['a Matrix O tick\'s plan - was counted as a visit before', { workflowTemplate: null, actionType: 'other' }, 'neither'],
    ['a Call Follow-up - was counted as a visit before', { workflowTemplate: 'call_followup', actionType: null }, 'contact'],
    ['a LINE follow-up - was counted as a visit before', { workflowTemplate: 'line_followup', actionType: null }, 'contact'],
    ['a Call / Text plan made in Activity Plan with a visit action', { workflowTemplate: 'call_appointment', actionType: 'visit' }, 'contact'],
    ['an action typed in capitals', { workflowTemplate: null, actionType: 'CALL' }, 'contact'],
    ['an orientation report (report-only)', { workflowTemplate: 'orientation', actionType: 'visit' }, 'neither'],
    ['an agency that came to us (report-only)', { workflowTemplate: 'agency_visits_us', actionType: null }, 'neither'],
  ];
  for (const [name, row, topic] of cases) {
    it(`${name}: ${topic}`, () => {
      expect(keyedAs(row, ['visit'])).toBe(topic === 'visit');
      expect(keyedAs(row, ['call', 'line'])).toBe(topic === 'contact');
      expect(matches(keyedAsWhere(['visit']), row)).toBe(topic === 'visit');
      expect(matches(keyedAsWhere(['call', 'line']), row)).toBe(topic === 'contact');
    });
  }

  it('NEGATIVE - no topic asked for matches nothing', () => {
    expect(GRID.some((r) => matches(keyedAsWhere([]), r))).toBe(false);
  });
});

describe('the shared counts: worked AND keyed as', () => {
  it('physicalVisitWhere and keyedCallTextWhere are "worked" AND the keyed topic', () => {
    const v = physicalVisitWhere() as { AND: unknown[] };
    const c = keyedCallTextWhere() as { AND: unknown[] };
    expect(v.AND).toHaveLength(2);
    expect(v.AND[1]).toEqual(keyedAsWhere(['visit']));
    expect(c.AND[1]).toEqual(keyedAsWhere(['call', 'line']));
    expect(v.AND[0]).toEqual(c.AND[0]);
  });

  it('in memory: a worked C tick plan is a call, not a visit; a plan not worked is neither', () => {
    const cTick = { status: 'done', workflowTemplate: null, actionType: 'call' };
    expect(isPhysicalVisitDone(cTick)).toBe(false);
    expect(isKeyedCallTextDone(cTick)).toBe(true);
    const pending = { status: 'pending', workflowTemplate: 'routine_visit', actionType: 'visit' };
    expect(isPhysicalVisitDone(pending)).toBe(false);
    expect(isPhysicalVisitDone({ ...pending, status: 'done' })).toBe(true);
  });

  it('Seller Performance "Visits done" (and the records it opens) is the shared visit rule', () => {
    const w = sellerPerfWhere({ gte: new Date('2026-12-01'), lt: new Date('2027-01-01'), instantGte: new Date(), instantLt: new Date() });
    expect(w.visitsDone).toMatchObject(physicalVisitWhere());
    expect(w.visitsDone).not.toHaveProperty('status');
  });
});

describe('every page that counts visits or calls uses the shared rule (source)', () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, '../../src', f), 'utf8');

  it('Agency Score and the agency page: visits and calls / texts', () => {
    expect(src('agency/agency-master.rules.ts')).toMatch(/visits: within<Prisma\.VisitPlanWhereInput>\(physicalVisitWhere\(\)/);
    expect(src('agency/agency-master.rules.ts')).toMatch(/callText: within<Prisma\.VisitPlanWhereInput>\(keyedCallTextWhere\(\)/);
    const agency = src('agency/agency.service.ts');
    expect(agency).toContain("this.prisma.visitPlan.count({ where: { agencyId: id, ...keyedCallTextWhere() } })");
    expect(agency).toContain("(figure === 'visits' ? physicalVisitWhere() : keyedCallTextWhere())");
    expect(agency).not.toMatch(/status: 'done', \.\.\.notReportOnlyWhere\(\)/);
  });

  it('My Day "Visits this month", Home, insights, the planner and the daily summary', () => {
    expect(src('scheduling/scheduling.service.ts')).toContain(
      "this.prisma.visitPlan.count({ where: { employeeId: emp.id, planDate: { gte, lt }, ...physicalVisitWhere() } })");
    for (const f of ['home/home.service.ts', 'notification/notification.service.ts', 'agency/agency-score.service.ts']) {
      expect(src(f)).not.toMatch(/status: 'done',[^}]*notReportOnlyWhere\(\)/);
    }
    expect(src('insights/insights.service.ts')).not.toMatch(/visitPlan\.count\(\{ where: \{ employeeId, status: 'done'/);
    expect(src('assignment/assignment-planner.service.ts')).toContain('...physicalVisitWhere(),');
  });

  it('KPI and the Sale Activity report', () => {
    expect(src('kpi/kpi.service.ts')).toContain("...keyedAsWhere(['visit']),");
    const report = src('report/report.service.ts');
    expect(report).toContain("if (keyedAs(p, ['call', 'line'])) {");
    expect(report).toContain('const callText = isKeyedCallTextDone(p);');
  });
});
