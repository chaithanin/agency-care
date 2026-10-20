import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ESC, escapeLike } from '../../src/legacy/legacy.service';

/**
 * The Legacy Data Center search, parameterised (2026-10-06).
 *
 * `legacyList` built its WHERE clause as text and dropped the caller's search string and viewer id
 * straight in, hand-escaped with `.replace(/'/g, "''")`.
 *
 * **It was not injectable.** PostgreSQL with `standard_conforming_strings` on — the default since
 * 9.1 — treats `''` as the correct escape inside a single-quoted literal and does not treat
 * backslash as special, so doubling the quotes was right. This is a hardening change, not a
 * vulnerability fix, and saying otherwise would be a lie about what was wrong.
 *
 * What WAS wrong is smaller and real: `%` and `_` are ILIKE wildcards and were not escaped, so a
 * search for `_` matched every row with any character in that position and a search for `%` matched
 * everything. And the safety of the whole clause rested on a hand-rolled escape in two places that
 * any later edit could drop, while the queries in the next module along already used `$1`.
 *
 * Both values now travel as parameters, and the wildcards are escaped in the value.
 */

const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'legacy', 'legacy.service.ts'), 'utf8');

describe('escaping the ILIKE wildcards in a search', () => {
  it('escapes the wildcards so they are matched literally', () => {
    expect(escapeLike('50%')).toBe('50\\%');
    expect(escapeLike('a_b')).toBe('a\\_b');
  });

  it('escapes the backslash FIRST, or it would escape the escapes', () => {
    // 'a\b' must become 'a\\b'. Doing the wildcards first would turn a user's backslash into the
    // escape for whatever followed it.
    expect(escapeLike('a\\b')).toBe('a\\\\b');
    expect(escapeLike('a\\%b')).toBe('a\\\\\\%b');
  });

  it('leaves ordinary text alone, including Thai', () => {
    expect(escapeLike('Anna Chen')).toBe('Anna Chen');
    expect(escapeLike('ณัฐพล')).toBe('ณัฐพล');
    expect(escapeLike('081-234-5678')).toBe('081-234-5678');
  });

  it('leaves a quote alone, because quoting is the parameter binder\'s job now', () => {
    // The old code had to escape this by hand. It no longer appears in the SQL text at all.
    expect(escapeLike("O'Brien")).toBe("O'Brien");
  });

  it('is empty-safe', () => {
    expect(escapeLike('')).toBe('');
  });
});

describe('the SQL the search clause produces', () => {
  /**
   * The escape character is built from a char code on purpose. `ESCAPE '\'` written inline in a
   * template literal is an escaped QUOTE: it compiles, it reads correctly, and it produces
   * `ESCAPE ''` — no escape character — which leaves the backslashes from escapeLike as literals
   * the search then hunts for. That is worse than not escaping at all, and nothing would report it.
   * So the built value is asserted here rather than trusted to the eye.
   */
  it('declares exactly one backslash as the escape character', () => {
    // Asserted on the module's own value, not on a re-derivation, so the test cannot pass by
    // repeating whatever mistake the source made. Built from a char code on both sides, because a
    // backslash written inline in the EXPECTATION would be just as wrong and just as invisible.
    const backslash = String.fromCharCode(92);
    expect(ESC).toBe(`ESCAPE '${backslash}'`);
    expect([...ESC].filter((c) => c === backslash)).toHaveLength(1);
    // And it is not the thing the trap produces.
    expect(ESC).not.toBe('ESCAPE ' + "''");
  });

  it('no longer hand-escapes quotes into the SQL text', () => {
    // The two `.replace(/'/g, "''")` calls are gone. If one comes back, a value is being
    // interpolated again.
    expect(SRC).not.toContain(`replace(/'/g, "''")`);
  });

  it('binds the viewer id and the search as parameters', () => {
    expect(SRC).toContain('where.push(`imported_by_user_id = ${p(params.viewerUserId)}`);');
    expect(SRC).toContain('const ph = p(like);');
  });

  it('passes the collected arguments to the query', () => {
    // A placeholder with no matching argument is a runtime error, not a silent wrong answer — but
    // only if the spread is actually there.
    expect(SRC).toContain('...args,');
  });

  it('numbers each placeholder from the array it just pushed to', () => {
    // `p()` pushing and numbering in one step is what stops $3 pointing at the second argument.
    expect(SRC).toContain('const p = (v: unknown) => { args.push(v); return `$${args.length}`; };');
  });

  it('still chooses the table and the column list from literals, never from the request', () => {
    // These ARE interpolated into the SQL, and that is safe only because they can never be
    // caller text. If either stops being a ternary over literals, this must be revisited.
    expect(SRC).toContain("const type = params.type === 'deals' ? 'bookings' : 'customer_leads';");
    expect(SRC).toContain('const lim = Math.min(500, Number(params.limit) || 200);');
  });
});
