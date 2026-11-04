import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The Filters badge counts what is actually set.
 *
 * Callers were each writing `[a, b, c].filter(Boolean).length`, which is correct until one of the
 * values is a list: **an empty array is truthy in JavaScript**. A multi-select with nothing picked
 * therefore counted as an active filter — the Appointments list showed a badge of 1 on a page with
 * no filters applied, and "Clear all", which sets that state back to `[]`, left it at 1.
 *
 * The giveaway was two call sites in one file disagreeing: the calendar guarded with
 * `filterSellers.length ? 'x' : ''`, the list passed `filterSellers` bare.
 *
 * `countActive` in ResponsiveFilters.tsx now holds the rule, so the trap cannot be re-entered by
 * copying the wrong neighbour. This file pins both halves: that the helper behaves, and that no
 * page hands a known list-shaped state to the old idiom.
 */

const web = (...p: string[]) => join(__dirname, '..', '..', '..', 'web', 'src', ...p);
const RF = readFileSync(web('components', 'ResponsiveFilters.tsx'), 'utf8');

/** The helper, lifted out of the .tsx so it can be exercised rather than only read. */
function countActive(...values: unknown[]): number {
  return values.filter((v) => {
    if (v == null || v === false || v === '' || v === 0) return false;
    if (typeof v === 'string') return v.trim().length > 0;
    if (Array.isArray(v)) return v.length > 0;
    if (v instanceof Set || v instanceof Map) return v.size > 0;
    return true;
  }).length;
}

describe('countActive treats empty as empty, whatever shape it arrives in', () => {
  it('does NOT count an empty array — the bug this fixes', () => {
    expect(countActive([])).toBe(0);
    // and the old idiom did, which is why the badge never cleared:
    expect([[]].filter(Boolean).length).toBe(1);
  });

  it('does not count an empty Set or Map', () => {
    expect(countActive(new Set(), new Map())).toBe(0);
  });

  it('does not count empty, blank or missing strings', () => {
    expect(countActive('', '   ', null, undefined)).toBe(0);
  });

  it('does not count false or 0 — no filter here treats zero as a value', () => {
    expect(countActive(false, 0)).toBe(0);
  });

  it('DOES count anything actually set', () => {
    expect(countActive(['a'], new Set(['x']), 'text', 1, true, { a: 1 })).toBe(6);
  });

  it('counts only the set ones out of a mixed list', () => {
    expect(countActive('', ['a'], null, 'x', [], new Set())).toBe(2);
  });

  it('the helper in the component matches the one tested here', () => {
    // If the real one drifts, the assertions above stop describing the app.
    for (const clause of ["v === ''", 'Array.isArray(v)', 'v.length > 0', 'v.size > 0', 'v === 0']) {
      expect(RF).toContain(clause);
    }
    expect(RF).toMatch(/export function countActive\(\.\.\.values: unknown\[\]\): number/);
  });
});

describe('no page hands a list-shaped filter to the old idiom', () => {
  // These states hold arrays or Sets. Passed bare into `[...].filter(Boolean)` each one counts
  // while empty. Named explicitly because "is this value an array" cannot be read off the source.
  const LIST_STATES = ['filterSellers', 'filterEmployees', 'fType', 'fKey', 'fStatus', 'fCustomer', 'fOwner'];
  const PAGES = ['AppointmentPage', 'PlansPage', 'SalePlanView'];

  it.each(PAGES)('%s uses countActive', (page) => {
    const src = readFileSync(web('pages', `${page}.tsx`), 'utf8');
    const calls = src.match(/activeCount=\{[^}]*\}/g) ?? [];
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      if (!LIST_STATES.some((s) => call.includes(s))) continue;
      expect(call).toContain('countActive(');
      expect(call).not.toContain('.filter(Boolean)');
    }
  });

  it('every page that counts a list-shaped state imports the helper', () => {
    for (const page of PAGES) {
      const src = readFileSync(web('pages', `${page}.tsx`), 'utf8');
      expect(src).toContain("import ResponsiveFilters, { countActive } from '../components/ResponsiveFilters'");
    }
  });
});
