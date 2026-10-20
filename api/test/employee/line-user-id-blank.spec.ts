import { normaliseLineUserId } from '../../src/employee/employee.service';
import { partitionLineUserIds, isLineUserId } from '../../src/line-rich-menu/rich-menu.definitions';

/**
 * "Not linked to LINE" is NULL, never an empty string (2026-10-11).
 *
 * The rich-menu reconcile had been warning about the same eight staff every 30 minutes for days:
 *
 *   rich menu reconcile: skipped 8 record(s) whose LINE id is blank or malformed
 *     - 10791, 10813, 10817, 10822, 10825, Agent Ploy, Osman, test
 *
 * Read as "eight records have a WRONG LINE id", which is what the note carried in my own todo list
 * said. It was not that. Every one of the eight held `lineUserId: ''` - an empty string, length 0.
 * They are simply people who have not linked LINE. The employee form sends `''` for a blank field
 * and `update()` wrote it through verbatim, while `teamId` was being normalised on the very next
 * line.
 *
 * `partitionLineUserIds` ignores NULL and reports anything else that is not a real id, so `''`
 * counted as malformed forever. The eight rows were set to NULL by hand; this stops them coming
 * back, which matters because any edit to any of those employees would have recreated one.
 *
 * NOTE for whoever reads this next: nulling the value does NOT give those people a rich menu. It
 * records the truth - they are not linked. They get a menu when they link LINE to the bot, which
 * is the only way a real `U...` id can ever exist.
 */

describe('normaliseLineUserId', () => {
  it('an empty string becomes null - the bug', () => {
    expect(normaliseLineUserId('')).toBeNull();
  });

  it('whitespace becomes null too', () => {
    // "  " is non-null, so it would reach partitionLineUserIds and be reported as malformed.
    expect(normaliseLineUserId('   ')).toBeNull();
    expect(normaliseLineUserId('\t\n')).toBeNull();
  });

  it('a real id is left exactly as it is', () => {
    const real = 'U81c1a1e2718ba72c0da8dd5f9e81be73';
    expect(normaliseLineUserId(real)).toBe(real);
  });

  it('null and undefined pass through unchanged', () => {
    // undefined must stay undefined: in `update` it means "this field was not sent".
    expect(normaliseLineUserId(null)).toBeNull();
    expect(normaliseLineUserId(undefined)).toBeUndefined();
  });

  it('a malformed but non-blank value is NOT silently discarded', () => {
    // Deliberate: a hand-typed value is a mistake someone should see reported, not one we hide.
    // Only blankness is normalised here.
    expect(normaliseLineUserId('10813')).toBe('10813');
    expect(normaliseLineUserId('Agent Ploy')).toBe('Agent Ploy');
  });
});

describe('what the reconcile does with each kind of value', () => {
  it('null is ignored - nobody to link, and nothing to warn about', () => {
    expect(partitionLineUserIds([null, undefined])).toEqual({ valid: [], invalid: [] });
  });

  it('an empty string WAS reported as malformed - this is what produced the eight', () => {
    // Unchanged on purpose. The fix is to stop storing '', not to make the reconcile accept it:
    // a blank that somehow appears again should still be visible.
    expect(partitionLineUserIds([''])).toEqual({ valid: [], invalid: [''] });
  });

  it('after normalising, those same rows are ignored', () => {
    const stored = ['', '  ', null].map(normaliseLineUserId);
    expect(partitionLineUserIds(stored as (string | null)[])).toEqual({ valid: [], invalid: [] });
  });

  it('a real id still gets through, and duplicates collapse', () => {
    const real = 'U81c1a1e2718ba72c0da8dd5f9e81be73';
    expect(partitionLineUserIds([real, real, ''])).toEqual({ valid: [real], invalid: [''] });
  });

  it('the id shape is U + 32 hex, nothing looser', () => {
    expect(isLineUserId('U81c1a1e2718ba72c0da8dd5f9e81be73')).toBe(true);
    expect(isLineUserId('10813')).toBe(false);
    expect(isLineUserId('Agent Ploy')).toBe(false);
    expect(isLineUserId('U81c1a1e2718ba72c0da8dd5f9e81be7')).toBe(false);   // 31
    expect(isLineUserId('U81c1a1e2718ba72c0da8dd5f9e81be733')).toBe(false); // 33
    expect(isLineUserId('')).toBe(false);
    expect(isLineUserId(null)).toBe(false);
  });
});

describe('the service writes the normalised value', () => {
  const src = require('fs').readFileSync(
    require('path').join(__dirname, '..', '..', 'src', 'employee', 'employee.service.ts'), 'utf8');

  it('create normalises', () => {
    expect(src).toContain('lineUserId: normaliseLineUserId(dto.lineUserId),');
  });

  it('update normalises, and only when the field was actually sent', () => {
    // Without the `!== undefined` guard, an update that does not mention lineUserId would null it.
    expect(src).toContain("...(dto.lineUserId !== undefined ? { lineUserId: normaliseLineUserId(dto.lineUserId) } : {})");
  });

  it('the raw value is no longer written anywhere', () => {
    expect(src).not.toContain('lineUserId: dto.lineUserId,');
  });
});
