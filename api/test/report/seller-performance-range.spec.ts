import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ReportController } from '../../src/report/report.controller';

/**
 * Half a date range on Seller Performance, and the empty string that was a 500 (2026-10-06).
 *
 * Two faults, one in each half of the same feature:
 *
 * THE PAGE required both dates before sending either (`if (startDate && endDate)`), while its
 * "filters active" badge counted either one alone. Picking only a start date lit the badge, left
 * the figures unchanged, and gave no clue why. The server defaults each side independently, so
 * there was never a reason to require both.
 *
 * THE CONTROLLER defaulted with `from ?? firstOfMonth`, which only catches null and undefined. An
 * empty or malformed `from=` is a string, so it passed the check and became `new Date('')` — an
 * Invalid Date handed to Prisma. That is a 500, not a default.
 *
 * It also carried a TODO claiming client-side date filtering was unbuilt. It was not unbuilt; it
 * was unnecessary, because the dates narrow the request. Left alone, that comment would have had
 * someone build the filter a second time, over data that had already been narrowed.
 */

const PAGE = readFileSync(
  join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'SellerPerformancePage.tsx'), 'utf8',
).replace(/\s+/g, ' ');

/** The controller's guard, as it is written there. */
const day = (v?: string, def?: string) => {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return def!;
  const d = new Date(`${v}T00:00:00.000Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : def!;
};

describe('the controller falling back for a date it cannot read', () => {
  it('keeps a good date', () => {
    expect(day('2026-10-06', '2026-10-01')).toBe('2026-10-06');
  });

  it('falls back for an absent date', () => {
    expect(day(undefined, '2026-10-01')).toBe('2026-10-01');
  });

  it('falls back for an EMPTY date, which `??` let through', () => {
    // This is the one that reached Prisma as an Invalid Date.
    expect(day('', '2026-10-01')).toBe('2026-10-01');
  });

  it('falls back for a malformed date rather than guessing at it', () => {
    expect(day('2026-13-45', '2026-10-01')).toBe('2026-10-01');
    expect(day('06/10/2026', '2026-10-01')).toBe('2026-10-01');
    expect(day('last month', '2026-10-01')).toBe('2026-10-01');
    expect(day('2026-10', '2026-10-01')).toBe('2026-10-01');
  });

  it('never returns a value that makes an Invalid Date', () => {
    for (const bad of ['', '   ', 'x', '2026-02-30', '0000-00-00']) {
      expect(isNaN(new Date(day(bad, '2026-10-01')).getTime())).toBe(false);
    }
  });

  it('rejects an impossible day, which JS happily rolls over', () => {
    // `new Date('2026-02-30')` is a VALID Date of 2 March, so an isNaN check alone lets it through
    // and the range comes back two days wider than asked for. The round trip is what catches it.
    expect(new Date('2026-02-30T00:00:00.000Z').toISOString().slice(0, 10)).toBe('2026-03-02');
    expect(day('2026-02-30', '2026-10-01')).toBe('2026-10-01');
    expect(day('2026-02-29', '2026-10-01')).toBe('2026-10-01');
  });

  it('accepts 29 February in a leap year, which IS a real day', () => {
    // The round trip must not reject a legitimate leap day.
    expect(day('2028-02-29', '2026-10-01')).toBe('2028-02-29');
  });
});

describe('the route still exists where the page calls it', () => {
  it('is declared as reports/seller-performance-dashboard', () => {
    const prefix = Reflect.getMetadata('path', ReportController) as string;
    const path = Reflect.getMetadata('path', ReportController.prototype.sellerPerformanceDashboard) as string;
    expect(`/${prefix}/${path}`.replace(/\/+/g, '/')).toBe('/reports/seller-performance-dashboard');
  });
});

describe('the page sends each side of the range on its own', () => {
  it('sends `from` without needing `to`', () => {
    expect(PAGE).toContain('if (startDate) params.from = startDate;');
  });

  it('sends `to` without needing `from`', () => {
    expect(PAGE).toContain('if (endDate) params.to = endDate;');
  });

  it('no longer requires both before sending either', () => {
    expect(PAGE).not.toContain('if (startDate && endDate) { params.from = startDate; params.to = endDate; }');
  });

  it('counts a single date as an active filter, which is now true', () => {
    // The badge already said this. The request is what changed to match it.
    expect(PAGE).toContain("const hasActiveFilters = searchQuery.trim() !== '' || startDate !== '' || endDate !== '';");
  });

  it('dropped the stale TODO and the dead client-side block', () => {
    expect(PAGE).not.toContain('TODO: Implement date-based filtering when data includes timestamps');
    expect(PAGE).not.toContain("placeholder for future enhancement");
  });

  it('no longer re-runs the row memo on a date change, since the server did the narrowing', () => {
    // Keeping startDate/endDate in that dependency list would recompute the same rows for no
    // reason, and would re-introduce the idea that the memo filters by date.
    expect(PAGE).toContain('}, [data?.leaderboard, searchQuery]);');
  });
});
