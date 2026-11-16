import { readFileSync } from 'fs';
import { join } from 'path';
import { businessRange } from '../../src/report/report.service';

/**
 * The reports bound their timestamp columns by the Bangkok day (owner, 2026-11-16).
 *
 * The last file from the #327 sweep, and the heaviest: eight reports, seventeen timestamp bounds,
 * every one of them built from UTC midnights. Bangkok is UTC+7, so anything recorded between 00:00
 * and 06:59 local carries a UTC timestamp on the PREVIOUS day and was counted against the day
 * before — silently, because the row exists and is merely in the wrong bucket. No total ever looked
 * short.
 *
 * ── Why this file leans on a source sweep, and how it avoids being vacuous ──
 *
 * These are Prisma `where` objects inside eight long methods, each needing a database to exercise.
 * The rule worth protecting is not one query's shape but a FILE-WIDE invariant:
 *
 *     every timestamp column takes the instant pair, every date-only column keeps the midnights
 *
 * A sweep can assert that. The danger is the usual one — a regex that matches nothing passes just
 * as quietly — so every count below is asserted against a number, and each direction has a control
 * proving the opposite case is really present in the file.
 *
 * ── The two that must NOT move ─────────────────────────────────────────────
 *
 *   `periodDate`                    `@db.Date`, in a method whose other four columns are timestamps
 *   `holdingUnit.startDate`         `@db.Date`, and compared IN MEMORY rather than in a query, so
 *                                   converting it would have moved which holdings count as
 *                                   "started in period" with nothing on screen to show it
 */

const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'report', 'report.service.ts'), 'utf8');
const code = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
const D = (iso: string) => new Date(iso);

describe('businessRange — the conversion itself', () => {
  it('spans 17:00Z to 17:00Z for a whole month', () => {
    const r = businessRange('2026-11-01', '2026-11-30');
    expect(r.gte.toISOString()).toBe('2026-10-31T17:00:00.000Z');
    expect(r.lt.toISOString()).toBe('2026-11-30T17:00:00.000Z');
  });

  it('keeps the "to" day whole — it is half-open on the NEXT business midnight', () => {
    const r = businessRange('2026-11-11', '2026-11-11');
    expect(r.lt.getTime() - r.gte.getTime()).toBe(86_400_000);
    // 23:30 Bangkok on the 11th is 16:30Z on the 11th, and must be inside a range for that day.
    const lateThatEvening = D('2026-11-11T16:30:00.000Z');
    expect(lateThatEvening >= r.gte && lateThatEvening < r.lt).toBe(true);
  });

  it('CATCHES the early-morning rows the old UTC range missed', () => {
    const r = businessRange('2026-11-01', '2026-11-30');
    const utc = { gte: D('2026-11-01T00:00:00.000Z'), lt: D('2026-12-01T00:00:00.000Z') };
    const t = D('2026-10-31T20:00:00.000Z'); // 03:00 on 1 Nov in Bangkok
    expect(t >= r.gte && t < r.lt).toBe(true);
    expect(t >= utc.gte && t < utc.lt).toBe(false); // the bug, stated
  });

  it('EXCLUDES the ones the old range wrongly swept in from the next month', () => {
    const r = businessRange('2026-11-01', '2026-11-30');
    const utc = { gte: D('2026-11-01T00:00:00.000Z'), lt: D('2026-12-01T00:00:00.000Z') };
    const t = D('2026-11-30T20:00:00.000Z'); // 03:00 on 1 Dec in Bangkok
    expect(t >= r.gte && t < r.lt).toBe(false);
    expect(t >= utc.gte && t < utc.lt).toBe(true);
    // Both directions: a change that only widened would pass the previous test on its own.
  });
});

describe('every timestamp column in the file takes the instant pair', () => {
  /** A `where` bound, not a `select`/`orderBy`/property read — those mention the same names. */
  const bounds = (col: string) =>
    [...code.matchAll(new RegExp(`\\b${col}:\\s*(tsRange|inRange|businessRange\\(|\\{[^}]*gte)`, 'g'))];

  const TIMESTAMP = ['visitAt', 'doneAt', 'stageChangedAt', 'startedAt', 'occurredAt'];

  it('finds the seventeen converted bounds and no leftovers', () => {
    const converted = [...code.matchAll(/:\s*(tsRange|inRange|businessRange\(from, to\))/g)];
    expect(converted).toHaveLength(17);
  });

  it('no timestamp column is still bounded by a raw midnight pair', () => {
    for (const col of TIMESTAMP) {
      for (const m of bounds(col)) {
        expect(m[1]).not.toMatch(/^\{/);
      }
    }
    // Control: the matcher really does find these columns, so the loop above is not running zero
    // times and passing by default.
    expect(bounds('visitAt').length).toBeGreaterThanOrEqual(4);
    expect(bounds('stageChangedAt').length).toBeGreaterThanOrEqual(4);
  });

  it('the old expressions are gone', () => {
    for (const gone of ['gte: fromD, lt: toExcl', 'gte, lt: ltExcl', 'gte: new Date(from), lt: dayAfter(to)']) {
      expect(code).not.toContain(gone);
    }
    // Control: the midnight idiom still exists for the columns that want it, so the assertions
    // above are about timestamps and not about a file that stopped filtering by date.
    expect(code).toContain('gte: fromD, lte: toD');
  });
});

describe('the date-only columns keep their midnights', () => {
  it('periodDate and planDate still read the gte/lte pair in the seller dashboard', () => {
    expect(code).toContain('where: { periodDate: { gte, lte } }');
    expect(code).toContain('where: { planDate: { gte, lte } }');
  });

  it('bookingDate and depositDate still read fromD/toD', () => {
    expect(code).toContain('{ bookingDate: { gte: fromD, lte: toD } }');
    expect(code).toContain('{ depositDate: { gte: fromD, lte: toD } }');
  });

  /**
   * The one that would have gone wrong silently. `holdingUnit.startDate` is `@db.Date` and is
   * compared in memory, so it never appears in a `where` a sweep would catch.
   */
  it('holdingUnit.startDate is still compared against midnights, not instants', () => {
    expect(code).toContain('startedInPeriod: h.startDate >= gte && h.startDate < ltExcl');
    // and `periodSnapshot` still defines that midnight pair alongside its instant one
    const i = code.indexOf('async periodSnapshot(');
    expect(i).toBeGreaterThan(-1);
    const body = code.slice(i, i + 900);
    expect(body).toContain('const tsRange = businessRange(from, to);');
    expect(body).toContain('const gte = new Date(from);');
    expect(body).toContain('const ltExcl = dayAfter(to);');
  });
});
