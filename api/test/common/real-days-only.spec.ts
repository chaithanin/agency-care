import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { requireDayUTC } from '../../src/common/day-range';
import { AgencyMatrixService } from '../../src/agency-matrix/agency-matrix.service';

/**
 * A day a write stores is the day that was asked for (2026-11-03).
 *
 * `new Date('2026-11-31T00:00:00.000Z')` is not an error — it is 1 December. Four write paths took
 * a day straight off the request that way, so an unreal day was accepted and stored on a DIFFERENT
 * day, silently:
 *
 *   Visit Matrix `mark`       the day is part of the row's unique key, so the tick landed on
 *                             another day's cell and the clicked cell stayed empty
 *   Visit Matrix `reschedule`  "same month only" was checked on the text and the row written from a
 *                             separately parsed Date, so 2026-02-30 passed the rule and stored March
 *   Visit Matrix `substitute`  no date check at all
 *   `movePlan`                 the note said one day, the row was on another
 *
 * And the Matrix GRID answered a bare 500 for a `?start=` that was not a day: the Invalid Date
 * reached `ymd()`, whose `toISOString()` throws RangeError. That one never reaches Prisma, so
 * `common/invalid-date.filter.ts` — which turns Prisma's own invalid-date error into a 400 — never
 * sees it. Its own note names this as the gap left open; this closes it for these five entry points.
 */

const SRC = join(__dirname, '..', '..', 'src');
const read = (p: string) => readFileSync(join(SRC, p), 'utf8');

/**
 * Source with comments removed.
 *
 * Every guard below matches against THIS and not the raw file. Twice now a guard in this repo passed
 * because the code it was looking for was quoted in the comment ABOVE the fix explaining what had
 * been replaced — so the guard proved the documentation, and would have kept passing if the code
 * itself were reverted.
 */
function code(p: string): string {
  return read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** The body of one method, from its name to the next method at the same indentation. */
function methodBody(src: string, name: string): string {
  const start = src.indexOf(`async ${name}(`);
  expect(start).toBeGreaterThan(-1);
  const rest = src.slice(start + 1);
  const end = rest.search(/\n  (?:async |private |public |\/\*\*)/);
  return end === -1 ? rest : rest.slice(0, end);
}

describe('requireDayUTC', () => {
  it('gives back midnight UTC on the day that was asked for', () => {
    expect(requireDayUTC('2026-11-03').toISOString()).toBe('2026-11-03T00:00:00.000Z');
  });

  // The control for every refusal below: this is what the replaced expression actually did. Without
  // it, "the new code throws" says nothing about whether there was ever anything to fix.
  it.each([
    ['2026-11-31', '2026-12-01'],
    ['2026-02-30', '2026-03-02'],
    ['2027-02-29', '2027-03-01'],
  ])('CONTROL — the old expression turned %s into %s with no error', (asked, landed) => {
    expect(new Date(`${asked}T00:00:00.000Z`).toISOString().slice(0, 10)).toBe(landed);
  });

  it.each(['2026-11-31', '2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10'])(
    'refuses %s, which is not a day',
    (value) => {
      expect(() => requireDayUTC(value)).toThrow(BadRequestException);
    },
  );

  it('refuses an unpadded day, because the comparisons around it sort text', () => {
    // '2026-11-3' < '2026-11-03' is FALSE, so the Matrix past-day lock let it through. Refusing the
    // shape is what makes those plain `<` and `slice(0, 7)` comparisons correct.
    expect('2026-11-3' < '2026-11-03').toBe(false);
    expect(() => requireDayUTC('2026-11-3')).toThrow(BadRequestException);
  });

  it.each([[20261131], [{}], [[]], [null], [undefined], [''], ['garbage'], ['2026-11-03T10:00:00Z']])(
    'refuses %p, which these handlers can really receive',
    (value) => {
      // These handlers are typed `Record<string, string>` but read `@Body()`, which the global
      // ValidationPipe skips — so a number or an object does arrive, and `value.slice(...)` on one
      // was a TypeError, a 500 blamed on the server for the caller's bad input.
      expect(() => requireDayUTC(value as never)).toThrow(BadRequestException);
    },
  );

  it('names the field, so the caller knows which box to fix', () => {
    expect(() => requireDayUTC('2026-02-30', 'toDate')).toThrow(/toDate/);
    expect(() => requireDayUTC('2026-02-30')).toThrow(/date/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────

function matrix(prisma: any): AgencyMatrixService {
  const svc = new AgencyMatrixService(
    prisma,
    {} as any,
    { emitChange: jest.fn() } as any,
    { levelFor: jest.fn().mockResolvedValue('company'), teamEmployeeIds: jest.fn() } as any,
  );
  // The date check is what is under test, not how the caller is resolved to an employee.
  (svc as any).resolveEmployeeId = jest.fn().mockResolvedValue('emp-1');
  return svc;
}

const MANAGER = { id: 'u-1', role: 'manager', activeRole: 'manager' } as any;

function markStore() {
  return {
    agencyAssignment: { count: jest.fn().mockResolvedValue(1) },
    agencyActivityMark: {
      upsert: jest.fn().mockResolvedValue({ id: 'm-1' }),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  } as any;
}

describe('the Matrix grid answers 400 and not 500 for a start that is not a day', () => {
  it('refuses ?start=garbage instead of throwing RangeError out of ymd()', async () => {
    const svc = matrix(markStore());
    (svc as any).workingDays = jest.fn();
    await expect(svc.getMatrix(MANAGER, { start: 'garbage' })).rejects.toThrow(BadRequestException);
    // Not merely "it threw": nothing downstream ran, which is what stops the RangeError.
    expect((svc as any).workingDays).not.toHaveBeenCalled();
  });

  it('refuses ?start=2026-11-31 rather than opening the grid in December', async () => {
    const svc = matrix(markStore());
    await expect(svc.getMatrix(MANAGER, { start: '2026-11-31' })).rejects.toThrow(BadRequestException);
  });

  // POSITIVE CONTROL. Without this the two refusals above would pass just as well if getMatrix threw
  // for some earlier reason of its own — a stub that is missing, an RBAC branch — and the test would
  // be proving nothing about the date at all.
  it('CONTROL — a real start reaches workingDays, with that exact day', async () => {
    const svc = matrix(markStore());
    const workingDays = jest.fn().mockRejectedValue(new Error('reached'));
    (svc as any).workingDays = workingDays;
    await expect(svc.getMatrix(MANAGER, { start: '2026-11-03' })).rejects.toThrow('reached');
    expect(workingDays.mock.calls[0][0].toISOString()).toBe('2026-11-03T00:00:00.000Z');
  });
});

describe('a Matrix tick is written on the day it was clicked', () => {
  it('refuses 2026-11-31 rather than storing the mark on 1 December', async () => {
    const prisma = markStore();
    const svc = matrix(prisma);
    await expect(
      svc.upsertMark(MANAGER, { agencyId: 'ag-1', date: '2026-11-31', activityType: 'visit' } as never),
    ).rejects.toThrow(BadRequestException);
    // The row is the point: a refusal that still wrote would be no fix.
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
  });
});

describe('THE RULE AND THE ROW MUST NOT DISAGREE', () => {
  /**
   * The defect this file exists for, stated as the rule it broke.
   *
   * reschedulePlan refuses a move outside the current month. With `2026-02-01 → 2026-02-30` the
   * check passed — `'2026-02' === '2026-02'` — and the row was then written on 2 MARCH, the move the
   * handler had just refused. The cancelled row's reason read "เลื่อนไป 2026-02-30", a day that does
   * not exist, beside a plan on a different day.
   */
  it('refuses 2026-02-30 even though the same-month rule it is checked against passes', async () => {
    expect('2026-02-30'.slice(0, 7)).toBe('2026-02-01'.slice(0, 7)); // the rule does pass
    const prisma = markStore();
    const svc = matrix(prisma);
    await expect(
      svc.reschedulePlan(MANAGER, { agencyId: 'ag-1', date: '2026-02-01', toDate: '2026-02-30' } as never),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
  });

  it('CONTROL — a real move within the month still writes both rows, on the days asked for', async () => {
    const prisma = markStore();
    const svc = matrix(prisma);
    await svc.reschedulePlan(MANAGER, { agencyId: 'ag-1', date: '2026-02-01', toDate: '2026-02-10' } as never);
    const days = prisma.agencyActivityMark.upsert.mock.calls.map((c: any[]) =>
      c[0].where.agencyId_employeeId_date_activityType.date.toISOString(),
    );
    expect(days).toEqual(['2026-02-01T00:00:00.000Z', '2026-02-10T00:00:00.000Z']);
  });

  it('parses BEFORE it applies the rules, which is the whole of the fix', () => {
    // Order, not presence. Parsing after the same-month check would leave the two free to disagree
    // again, and every behavioural test above would still pass on the valid cases.
    const body = methodBody(code('agency-matrix/agency-matrix.service.ts'), 'reschedulePlan');
    const parsed = body.indexOf('requireDayUTC');
    const rule = body.indexOf('slice(0, 7)');
    expect(parsed).toBeGreaterThan(-1);
    expect(rule).toBeGreaterThan(-1);
    expect(parsed).toBeLessThan(rule);
  });
});

describe('every write path that stores a day off the request goes through the rule', () => {
  it.each([
    ['agency-matrix/agency-matrix.service.ts', 'getMatrix'],
    ['agency-matrix/agency-matrix.service.ts', 'upsertMark'],
    ['agency-matrix/agency-matrix.service.ts', 'substitute'],
    ['agency-matrix/agency-matrix.service.ts', 'reschedulePlan'],
    ['scheduling/scheduling.service.ts', 'movePlan'],
  ])('%s · %s calls requireDayUTC', (file, method) => {
    expect(methodBody(code(file), method)).toContain('requireDayUTC');
  });

  it.each([
    ['agency-matrix/agency-matrix.service.ts', 'getMatrix'],
    ['agency-matrix/agency-matrix.service.ts', 'upsertMark'],
    ['agency-matrix/agency-matrix.service.ts', 'substitute'],
    ['agency-matrix/agency-matrix.service.ts', 'reschedulePlan'],
    ['scheduling/scheduling.service.ts', 'movePlan'],
  ])('%s · %s no longer builds a day out of the REQUEST by hand', (file, method) => {
    // Narrow on purpose. `getMatrix` still writes `new Date(d + 'T00:00:00.000Z')` for days that
    // came out of `workingDays`, and that is correct — those are already canonical. What must never
    // come back is concatenating a value the CALLER sent. Comments are stripped, so the note above
    // each fix, which quotes the expression it replaced, does not keep this green.
    expect(methodBody(code(file), method)).not.toMatch(
      /(params\.start|body\.date|body\.toDate|\bdate)\s*\+\s*['"`]T00:00:00/,
    );
  });

  // The guard above is worth nothing if `code()` is not actually removing the comments, and a broken
  // stripper fails OPEN — the `not.toMatch` passes on an empty string too.
  it('CONTROL — the guard above really does match the code it replaced', () => {
    // A `not.toMatch` passes on an empty string and on a pattern that matches nothing, so on its own
    // it cannot tell a fixed file from a broken regex. These are the five expressions as they stood.
    const BY_HAND = /(params\.start|body\.date|body\.toDate|\bdate)\s*\+\s*['"`]T00:00:00/;
    for (const old of [
      "const start = params.start ? new Date(params.start + 'T00:00:00.000Z') : x;",
      "const date = new Date(body.date + 'T00:00:00.000Z');",
      "const dNew = new Date(body.toDate + 'T00:00:00.000Z');",
      "planDate: new Date(date + 'T00:00:00.000Z'),",
    ]) {
      expect(old).toMatch(BY_HAND);
    }
    // ...and that the comment stripper is doing its job rather than failing open on an empty string.
    const file = 'agency-matrix/agency-matrix.service.ts';
    expect(read(file)).toContain("T00:00:00.000Z'");
    expect(code(file)).toContain('requireDayUTC');
    expect(code(file)).not.toContain('the Invalid Date reached');
  });
});
