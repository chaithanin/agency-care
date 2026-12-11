import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';
import { BadRequestException } from '@nestjs/common';
import { businessDayStart, businessInstants, dayRangeFilter } from '../../src/common/day-range';
import { AcquisitionService } from '../../src/acquisition/acquisition.service';
import { VisitRecordsService } from '../../src/office-visit/visit-records.service';
import { EmployeeService } from '../../src/employee/employee.service';
import { VisitWorkflowService } from '../../src/visit/visit-workflow.service';
import { SmartNotificationService } from '../../src/notification/smart-notification.service';
import { DashboardService } from '../../src/dashboard/dashboard.service';
import { PosmService } from '../../src/posm/posm.service';
import { complaintCreateError } from '../../src/help-request/complaint.rules';

/**
 * Every day the system uses is a BANGKOK day (owner, 2026-11-19).
 *
 * Most list and report endpoints turned a `yyyy-mm-dd` into a range bounded at UTC midnight. That is
 * right for a `@db.Date` column, which stores the calendar day itself at UTC midnight, and seven hours
 * wrong for a TIMESTAMP column: Bangkok is UTC+7, so anything recorded between 00:00 and 06:59 Thai
 * time carries a UTC instant on the PREVIOUS day and was counted against the day before. Silently -
 * the row exists, it is in the wrong bucket, and no total ever looked short.
 *
 * The rule now, one site at a time:
 *   - a range on a timestamp column = `businessInstants(dayRangeFilter(...))` (or businessDayStart /
 *     businessInstantRange on keys the code already has);
 *   - a range on a `@db.Date` column keeps the UTC-midnight keys - wrapping it would widen it by a
 *     whole day, because Prisma sends a Date to a date column as its UTC calendar day;
 *   - `dayRangeFilter` stays the one reader of a From-To pair, so a bad or backwards range is still a
 *     400 before any query.
 *
 * Asked for 19 November, a timestamp column must be queried from 18 Nov 17:00Z to 19 Nov 17:00Z.
 */

const DAY_GTE = '2026-11-18T17:00:00.000Z';
const DAY_LT = '2026-11-19T17:00:00.000Z';
const KEY_GTE = '2026-11-19T00:00:00.000Z';
const KEY_LT = '2026-11-20T00:00:00.000Z';

/** Records every call so the built `where` can be inspected. Same shape as day-range-query.spec. */
function spyDb(returns: Record<string, unknown> = {}) {
  const calls: { model: string; args: any }[] = [];
  const model = (name: string) =>
    new Proxy({}, {
      get: (_t, op: string) => (args: any) => {
        calls.push({ model: `${name}.${op}`, args });
        const key = `${name}.${op}`;
        if (key in returns) return Promise.resolve(returns[key]);
        if (op.includes('Many') || op === 'groupBy') return Promise.resolve([]);
        if (op === 'count') return Promise.resolve(0);
        return Promise.resolve(null);
      },
    });
  const db: any = new Proxy({}, { get: (_t, name: string) => model(name) });
  const whereOf = (m: string) => calls.find((c) => c.model === m)?.args?.where;
  return { db, calls, whereOf };
}

const iso = (r: { gte?: Date; lt?: Date } | undefined) =>
  r ? { gte: r.gte?.toISOString(), lt: r.lt?.toISOString() } : r;

const manager = { id: 'u1', role: 'manager', employeeId: 'e1' } as any;

describe('the helper: a dayRangeFilter result as Bangkok instants', () => {
  it('moves each bound to the instant that day begins in Bangkok', () => {
    expect(iso(businessInstants(dayRangeFilter('2026-11-19', '2026-11-19')))).toEqual({ gte: DAY_GTE, lt: DAY_LT });
  });

  it('keeps a one-sided range one-sided, and no range no range', () => {
    expect(Object.keys(businessInstants(dayRangeFilter('2026-11-19', undefined))!)).toEqual(['gte']);
    expect(Object.keys(businessInstants(dayRangeFilter(undefined, '2026-11-19'))!)).toEqual(['lt']);
    expect(businessInstants(dayRangeFilter(undefined, undefined))).toBeUndefined();
  });

  it('leaves the validation where it was: a bad or backwards range is still a 400', () => {
    expect(() => businessInstants(dayRangeFilter('2026-11-19', 'garbage'))).toThrow(BadRequestException);
    expect(() => businessInstants(dayRangeFilter('2026-12-01', '2026-11-01'))).toThrow(BadRequestException);
  });

  it('a date KEY sits inside its own Bangkok day, so an in-memory list mixing both kinds is safe', () => {
    const r = businessInstants(dayRangeFilter('2026-11-19', '2026-11-19'))!;
    const key = new Date(KEY_GTE);
    expect(key >= r.gte! && key < r.lt!).toBe(true);
  });

  it('passes an Invalid Date through, so it still reaches Prisma and the 400 filter, not a RangeError', () => {
    // Before: `toISOString()` on an Invalid Date threw a RangeError here - a bare 500.
    expect(Number.isNaN(businessDayStart(new Date('garbage')).getTime())).toBe(true);
  });
});

describe('converted services query the Bangkok day on timestamp columns', () => {
  it('acquisition leads: createdAt', async () => {
    const { db, whereOf } = spyDb();
    await new AcquisitionService(db).list({ from: '2026-11-19', to: '2026-11-19' });
    expect(iso(whereOf('agencyLead.findMany').createdAt)).toEqual({ gte: DAY_GTE, lt: DAY_LT });
  });

  it('notification logs: createdAt', async () => {
    const { db, whereOf } = spyDb();
    const svc = new SmartNotificationService(db, { get: () => undefined } as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    await (svc as any).getLogs({ from: '2026-11-19', to: '2026-11-19' });
    expect(iso(whereOf('notificationLog.findMany').createdAt)).toEqual({ gte: DAY_GTE, lt: DAY_LT });
  });

  it('POSM distribution log: createdAt, half-open (the old end was 23:59:59 server time)', async () => {
    const { db, whereOf } = spyDb();
    await new PosmService(db, {} as any).distributionLog({ from: '2026-11-19', to: '2026-11-19' });
    const w = whereOf('posmTransaction.findMany');
    expect(iso(w.createdAt)).toEqual({ gte: DAY_GTE, lt: DAY_LT });
    expect(w.createdAt).not.toHaveProperty('lte');
  });

  it('visit records: visitAt is a timestamp and moves; planDate is @db.Date and does NOT', async () => {
    const { db, whereOf } = spyDb();
    await new VisitRecordsService(db).list(manager, { from: '2026-11-19', to: '2026-11-19' });
    expect(iso(whereOf('officeVisit.findMany').visitAt)).toEqual({ gte: DAY_GTE, lt: DAY_LT });
    expect(iso(whereOf('visitPlan.findMany').planDate)).toEqual({ gte: KEY_GTE, lt: KEY_LT });
  });

  it('employee activity: office visits by instant, plans and tasks by date key', async () => {
    const { db, calls } = spyDb({ 'employee.findUnique': { id: 'e1', userId: 'u1' } });
    await new EmployeeService(db, {} as any).activity('e1', { from: '2026-11-19', to: '2026-11-19' });
    const where = (m: string) => calls.find((c) => c.model === m)!.args.where;
    expect(iso(where('officeVisit.findMany').visitAt)).toEqual({ gte: DAY_GTE, lt: DAY_LT });
    expect(iso(where('visitPlan.findMany').planDate)).toEqual({ gte: KEY_GTE, lt: KEY_LT });
    expect(iso(where('task.findMany').dueDate)).toEqual({ gte: KEY_GTE, lt: KEY_LT });
  });

  describe('visit workflow KPI', () => {
    const wf = (db: any) => new VisitWorkflowService(db, {} as any, {} as any, {} as any, {} as any);

    it('createdAt counts move, planDate stays a key', async () => {
      const { db, whereOf } = spyDb();
      await wf(db).kpi('2026-11-19', '2026-11-19');
      expect(iso(whereOf('visitPlan.findMany').planDate)).toEqual({ gte: KEY_GTE, lt: KEY_LT });
      expect(iso(whereOf('helpRequest.count').createdAt)).toEqual({ gte: DAY_GTE, lt: DAY_LT });
      expect(iso(whereOf('booking.count').createdAt)).toEqual({ gte: DAY_GTE, lt: DAY_LT });
      expect(iso(whereOf('followUpTask.findMany').createdAt)).toEqual({ gte: DAY_GTE, lt: DAY_LT });
    });

    it('a 06:30 Bangkok check-in on the planned day is on time', async () => {
      // 2026-11-18T23:30Z is 06:30 on the 19th in Bangkok. The UTC day of that instant is the 18th,
      // which is why it used to count as a check-in on the wrong day.
      const plan = { id: 'p1', planDate: new Date(KEY_GTE), checkin: { checkinAt: new Date('2026-11-18T23:30:00.000Z') }, report: null };
      const { db } = spyDb({ 'visitPlan.findMany': [plan] });
      const out: any = await wf(db).kpi('2026-11-19', '2026-11-19');
      expect(out.onTimeCheckinPct).toBe(100);
    });
  });

  describe('dashboard overview', () => {
    it('a range: New Lead createdAt by instant, the seller table planDate by key, half-open both', async () => {
      const { db, calls } = spyDb();
      await new DashboardService(db).overview('2026-11-19', '2026-11-19').catch(() => undefined);
      const leads = calls.find((c) => c.model === 'customerLead.findMany')!.args.where;
      expect(iso(leads.createdAt)).toEqual({ gte: DAY_GTE, lt: DAY_LT });
      const ranged = calls.filter((c) => c.model === 'visitPlan.findMany').map((c) => c.args.where.planDate);
      expect(ranged.map((p) => iso(p))).toContainEqual({ gte: KEY_GTE, lt: KEY_LT });
    });

    it('a malformed or backwards range is refused before any query, where it used to be a 500 or empty', async () => {
      for (const [f, t] of [['2026-11-19', 'garbage'], ['2026-12-01', '2026-11-01']]) {
        const { db, calls } = spyDb();
        await expect(new DashboardService(db).overview(f, t)).rejects.toThrow(BadRequestException);
        expect(calls).toHaveLength(0);
      }
    });
  });

  it('validation is unchanged on a converted service: a backwards range never reaches the database', async () => {
    const { db, calls } = spyDb();
    await expect(new AcquisitionService(db).list({ from: '2026-11-20', to: '2026-11-19' })).rejects.toThrow(BadRequestException);
    expect(calls).toHaveLength(0);
  });
});

describe('a complaint about something that happened today, reported before 07:00 Bangkok', () => {
  const base = { category: 'complaint', complaintSubject: 'agency', agencyId: 'ag-1' };
  afterEach(() => jest.useRealTimers());

  it('is accepted: today is the Thai date, not the UTC one', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-18T18:00:00.000Z')); // 01:00 on the 19th in Bangkok
    // CONTROL: the UTC date at this instant is still the 18th - the old rule's "today".
    expect(new Date().toISOString().slice(0, 10)).toBe('2026-11-18');
    expect(complaintCreateError({ ...base, incidentDate: '2026-11-19' })).toBeNull();
  });

  it('and tomorrow is still refused', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-18T18:00:00.000Z'));
    expect(complaintCreateError({ ...base, incidentDate: '2026-11-20' })).toBe('The incident date cannot be in the future');
  });
});

// ── the tripwire ─────────────────────────────────────────────────────────────────────────────────

/**
 * A converted site must not go back to a raw UTC-midnight range on a timestamp column.
 *
 * Read with the TypeScript parser rather than a regex over text, so a comment that quotes the old
 * code is not code, and a match cannot reach into a neighbouring statement. The column kinds come
 * from schema.prisma itself, so a new column needs no edit here: a name is a TIMESTAMP name when
 * every model that has it stores it as `DateTime` without `@db.Date`. Names that are a date in one
 * model and a timestamp in another (`apptDate`, `dueDate`, ...) are left out rather than guessed.
 */
const API = join(__dirname, '..', '..');
const SCHEMA = readFileSync(join(API, 'prisma', 'schema.prisma'), 'utf8');

function timestampOnlyNames(schema: string): Set<string> {
  const kinds = new Map<string, Set<string>>();
  let inModel = false;
  for (const line of schema.split('\n')) {
    const t = line.trim();
    if (/^model \w+ \{/.test(t)) { inModel = true; continue; }
    if (t === '}') { inModel = false; continue; }
    const m = inModel ? /^(\w+)\s+DateTime\??(\s|$)/.exec(t) : null;
    if (!m) continue;
    const set = kinds.get(m[1]) ?? new Set<string>();
    set.add(/@db\.Date\b/.test(t) ? 'date' : 'timestamp');
    kinds.set(m[1], set);
  }
  return new Set([...kinds].filter(([, s]) => s.size === 1 && s.has('timestamp')).map(([n]) => n));
}
const TIMESTAMP = timestampOnlyNames(SCHEMA);

/** Calls whose result is a UTC-midnight key, or built from one. */
const RAW_SOURCES = new Set(['dayRangeFilter', 'parseDayUTC', 'endOfDayExclusive', 'monthRangeUTC', 'monthRange', 'requireDayUTC']);
/** Calls that turn keys into Bangkok instants. Anything under one of these is converted. */
const CONVERTERS = new Set(['businessInstants', 'businessDayStart', 'businessInstantRange']);

const calleeName = (c: ts.CallExpression) =>
  ts.isIdentifier(c.expression) ? c.expression.text
    : ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : '';

/** Is `node` inside a converter call, looking no further up than `stop`? */
function converted(node: ts.Node, stop: ts.Node): boolean {
  for (let n: ts.Node | undefined = node.parent; n && n !== stop.parent; n = n.parent) {
    if (ts.isCallExpression(n) && CONVERTERS.has(calleeName(n))) return true;
  }
  return false;
}

/** Every place in `source` where a timestamp column is given a raw key range or a server-clock midnight. */
export function rawTimestampBounds(source: string, file = 'x.ts'): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const raw = new Set<string>();

  // Pass 1 - which names hold a raw key: `const r = dayRangeFilter(...)` (not wrapped), destructured
  // from one, or a Date that a statement then sets to a server-clock midnight with setHours(0...).
  const markRaw = (init: ts.Node, name: ts.BindingName) => {
    let isRaw = false;
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && RAW_SOURCES.has(calleeName(n)) && !converted(n, init)) isRaw = true;
      if (ts.isCallExpression(n) && /^set(UTC)?Hours$/.test(calleeName(n))) isRaw = true;
      ts.forEachChild(n, visit);
    };
    visit(init);
    if (!isRaw) return;
    if (ts.isIdentifier(name)) raw.add(name.text);
    else name.elements.forEach((e) => { if (!ts.isOmittedExpression(e) && ts.isIdentifier(e.name)) raw.add(e.name.text); });
  };
  const pass1 = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && n.initializer) markRaw(n.initializer, n.name);
    if (ts.isExpressionStatement(n) && ts.isCallExpression(n.expression)) {
      const c = n.expression;
      if (/^set(UTC)?Hours$/.test(calleeName(c)) && ts.isPropertyAccessExpression(c.expression)
        && ts.isIdentifier(c.expression.expression) && c.arguments[0]?.getText(sf) === '0') {
        raw.add(c.expression.expression.text);
      }
    }
    ts.forEachChild(n, pass1);
  };
  pass1(sf);

  // Pass 2 - a timestamp column whose value reaches a raw name or a raw call without a converter.
  const found: string[] = [];
  /** A name only TESTED (`from ? ... : ...`, `from && ...`, `!from`) is not a value the column gets. */
  const onlyTested = (n: ts.Node) => {
    const p = n.parent;
    return (ts.isConditionalExpression(p) && p.condition === n)
      || (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && p.left === n)
      || ts.isPrefixUnaryExpression(p);
  };
  const check = (col: string, value: ts.Node) => {
    const visit = (n: ts.Node) => {
      const hit = (ts.isIdentifier(n) && raw.has(n.text) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)
          && !(ts.isPropertyAssignment(n.parent) && n.parent.name === n) && !onlyTested(n))
        || (ts.isCallExpression(n) && RAW_SOURCES.has(calleeName(n)));
      if (hit && !converted(n, value)) {
        const { line } = sf.getLineAndCharacterOfPosition(n.getStart(sf));
        found.push(`${file}:${line + 1} ${col} <- ${n.getText(sf).slice(0, 60)}`);
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(value);
  };
  const pass2 = (n: ts.Node) => {
    if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && TIMESTAMP.has(n.name.text)) check(n.name.text, n.initializer);
    if (ts.isShorthandPropertyAssignment(n) && TIMESTAMP.has(n.name.text) && raw.has(n.name.text)) check(n.name.text, n.name);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isPropertyAccessExpression(n.left) && TIMESTAMP.has(n.left.name.text)) check(n.left.name.text, n.right);
    ts.forEachChild(n, pass2);
  };
  pass2(sf);
  return found;
}

const CONVERTED = [
  'src/acquisition/acquisition.service.ts',
  'src/advertising/advertising.service.ts',
  'src/agency/agency.service.ts',
  'src/agency-onboarding/agency-onboarding.service.ts',
  'src/announcement/announcement.service.ts',
  'src/appointment/appointment.controller.ts',
  'src/audit-logs/audit-logs.controller.ts',
  'src/automation/automation.scheduler.ts',
  'src/automation/automation.service.ts',
  // the booking list's start-date floor moved into its rules file, shared with the stage counts (2026-12-09)
  'src/booking/booking-list.rules.ts',
  'src/commission/commission.service.ts',
  'src/crm360/crm360.service.ts',
  'src/customer-lead/customer-lead.service.ts',
  'src/dashboard/dashboard.service.ts',
  'src/deals/deals.service.ts',
  'src/deals/departed-deals.service.ts',
  'src/employee/employee.service.ts',
  'src/help-request/complaint.rules.ts',
  'src/home/home.service.ts',
  'src/insights/insights.service.ts',
  'src/kpi/kpi.service.ts',
  'src/notification/line-webhook.controller.ts',
  'src/notification/notification.service.ts',
  'src/notification/plan-escalation.service.ts',
  'src/notification/smart-notification.service.ts',
  'src/notification/telegram-webhook.controller.ts',
  'src/notification/whatsapp-webhook.controller.ts',
  'src/office-visit/visit-records.service.ts',
  'src/omnichannel/omnichannel.service.ts',
  'src/posm/posm.service.ts',
  'src/pr/pr.service.ts',
  'src/sale-assessment/sale-assessment.service.ts',
  'src/visit/visit.service.ts',
  'src/visit/visit-workflow.service.ts',
];

describe('tripwire: no converted file bounds a timestamp column by a UTC day again', () => {
  it('the schema reading is sane - the columns this sweep is about are where they should be', () => {
    for (const c of ['createdAt', 'visitAt', 'checkinAt', 'nextFollowUpAt', 'stageChangedAt', 'assessedAt', 'publishedAt', 'calculatedAt', 'doneAt']) {
      expect(TIMESTAMP.has(c)).toBe(true);
    }
    for (const c of ['planDate', 'bookingDate', 'expireDate', 'startDate', 'date']) expect(TIMESTAMP.has(c)).toBe(false);
  });

  for (const rel of CONVERTED) {
    it(`${rel.replace('src/', '')}`, () => {
      const src = readFileSync(join(API, rel), 'utf8');
      expect(rawTimestampBounds(src, rel)).toEqual([]);
      // and it really is converted, not merely free of the patterns above
      expect(src).toMatch(/\bbusiness(Instants|DayStart|InstantRange|Day)\(/);
    });
  }

  describe('reverting a REAL converted site trips it', () => {
    // The controls below are samples; these take the actual files and undo one conversion each, so
    // the guard is proven against the code it is guarding and not only against strings written for it.
    const undo: [string, string, string][] = [
      ['src/acquisition/acquisition.service.ts',
        'businessInstants(dayRangeFilter(query.from, query.to))', 'dayRangeFilter(query.from, query.to)'],
      ['src/office-visit/visit-records.service.ts',
        'where.visitAt = businessInstants(visitRange)', 'where.visitAt = visitRange'],
      // the date filter's own lookup; its conditions moved to board-dates.rules.ts (2026-12-10)
      ['src/deals/deals.service.ts',
        '{ where: { createdAt: instants }, select: { id: true } }', '{ where: { createdAt: range }, select: { id: true } }'],
      ['src/notification/line-webhook.controller.ts',
        'const { start, endExclusive } = businessDay();',
        'const today = new Date(); const start = new Date(today.setHours(0,0,0,0)); const endExclusive = new Date(today.setHours(23,59,59,999));'],
      ['src/sale-assessment/sale-assessment.service.ts', 'gte: businessDayStart(from)', 'gte: from'],
    ];
    for (const [rel, now, before] of undo) {
      it(`${rel.replace('src/', '')}: ${before.slice(0, 50)}`, () => {
        const src = readFileSync(join(API, rel), 'utf8');
        expect(src).toContain(now); // the conversion is there to undo
        expect(rawTimestampBounds(src.replace(now, before), rel)).not.toEqual([]);
      });
    }
  });

  describe('the guard can see what it guards (negative controls)', () => {
    const bad = [
      'where.createdAt = dayRangeFilter(q.from, q.to);',
      'const r = dayRangeFilter(q.from, q.to); if (r) where.visitAt = r;',
      'const r = dayRangeFilter(a, b) ?? {}; const w = { createdAt: { gte: r.gte, lt: r.lt } };',
      'const from = parseDayUTC(q.from); const w = { assessedAt: { ...(from ? { gte: from } : {}) } };',
      'const today = new Date(); today.setHours(0, 0, 0, 0); const w = { checkinAt: { gte: today } };',
      'const start = new Date(today.setHours(0,0,0,0)); const w = { checkinAt: { gte: start } };',
      'const { start, endExclusive } = this.monthRange(p); const w = { doneAt: { gte: start, lt: endExclusive } };',
    ];
    for (const s of bad) {
      it(`flags: ${s}`, () => expect(rawTimestampBounds(s)).not.toEqual([]));
    }

    const good = [
      'const w = { createdAt: businessInstants(dayRangeFilter(q.from, q.to)) };',
      'const r = businessInstants(dayRangeFilter(q.from, q.to)); if (r) where.createdAt = r;',
      'const r = dayRangeFilter(q.from, q.to); if (r) where.visitAt = businessInstants(r);',
      'const r = dayRangeFilter(q.from, q.to); const w = { planDate: r };', // @db.Date keeps the keys
      'const from = parseDayUTC(q.from); const w = { assessedAt: { gte: businessDayStart(from) } };',
      '// where.createdAt = dayRangeFilter(q.from, q.to);', // a comment is not code
      'const { start, endExclusive } = businessDay(); const w = { checkinAt: { gte: start, lt: endExclusive } };',
    ];
    for (const s of good) {
      it(`passes: ${s}`, () => expect(rawTimestampBounds(s)).toEqual([]));
    }
  });
});

describe('tripwire: the raw-SQL sites keep their Bangkok month or day', () => {
  const read = (rel: string) => readFileSync(join(API, rel), 'utf8');
  const BKK_START = /date_trunc\(\s*'(month|day)'\s*,\s*NOW\(\)\s+AT TIME ZONE 'Asia\/Bangkok'\s*\)\s+AT TIME ZONE 'Asia\/Bangkok'\s+AT TIME ZONE 'UTC'/;

  it.each([
    ['src/ai-health/ai-health.controller.ts', /checkin_at\s*>=\s*date_trunc\(\s*'month'\s*,\s*NOW\(\)\s*\)/],
    ['src/ai-risk/ai-risk.controller.ts', /checkin_at\s*>=\s*date_trunc\(\s*'month'\s*,\s*NOW\(\)\s*\)/],
    ['src/assistant/assistant.service.ts', /"asked_at"\s*>=\s*date_trunc\(\s*'day'\s*,\s*NOW\(\)\s*\)/],
  ])('%s bounds its timestamp from the Bangkok start, not the database\'s UTC one', (rel, old) => {
    const src = read(rel);
    expect(src).not.toMatch(old);
    expect(src).toMatch(BKK_START);
  });

  it('the AI forecast buckets tasks by their Bangkok month', () => {
    const src = read('src/ai-forecast/ai-forecast.controller.ts');
    expect(src).not.toMatch(/TO_CHAR\(\s*created_at\s*,/);
    expect(src.match(/TO_CHAR\(created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia\/Bangkok', 'YYYY-MM'\)/g)).toHaveLength(2);
  });

  it('and the old patterns do match the lines that were there', () => {
    expect("WHERE checkin_at >= date_trunc('month', NOW())").toMatch(/checkin_at\s*>=\s*date_trunc\(\s*'month'\s*,\s*NOW\(\)\s*\)/);
    expect(`WHERE "asked_at" >= date_trunc('day', NOW())`).toMatch(/"asked_at"\s*>=\s*date_trunc\(\s*'day'\s*,\s*NOW\(\)\s*\)/);
  });
});
