import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { CALL_PLATFORMS, TEXT_PLATFORMS } from '../../src/visit/visit-workflow.service';
import { VISIT_TYPES } from '../../src/office-visit/visit-fields.rules';
import { OFFER_UNITS, PROMOTION_TYPES } from '../../src/agency-promotion/promotion.constants';
import { BUDGET_BANDS } from '../../src/common/budget-bands';

/**
 * Lists that exist on both sides, held together (2026-10-07).
 *
 * THE RECURRING BUG, three times in two days:
 *   - the CRM 360 chart whose bar INDEX came from one list and whose bar NAME came from another;
 *   - the quota dropdown whose values the chart's `indexOf` did not know, so a real selection
 *     silently landed in no bar at all;
 *   - the training rule the client copied and half-applied.
 *
 * Each was caught by luck, by a crash, or by someone reading carefully. A sweep for the remaining
 * pairs found that they all AGREE today — this file is not fixing a live defect, it is making the
 * agreement cheap to keep. The server validates; the client offers. When they drift, the person
 * picks an option the interface itself offered them and is refused for it, which is the worst kind
 * of refusal because nothing they can do resolves it.
 *
 * The clearest example is the Call / Text platform. `VisitService` rejects anything outside
 * `platformsFor(type)` with "Invalid platform for the selected communication type", and the dialog
 * builds its menu from its own copy of the same words.
 *
 * Values are read from the web source as TEXT rather than imported, because those modules pull in
 * React and `import.meta`, which jest does not run. The extractor is asserted on a known list first
 * — an earlier sweep of mine reported three false differences because its regex also matched the
 * labels in `{ key, label }` arrays, and a guard that cries wolf is worse than none.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

/** The quoted strings of `const NAME = [ ... ]`, in order. */
function stringsOf(src: string, name: string): string[] {
  const m = new RegExp(`const ${name}(?::[^=]+)? = \\[([\\s\\S]*?)\\]`).exec(src);
  if (!m) throw new Error(`${name} not found`);
  return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
}

/** The `key:` values of `const NAME = [{ key: 'x', label: 'X' }, ...]`. */
function keysOf(src: string, name: string): string[] {
  const m = new RegExp(`const ${name}(?::[^=]+)? = \\[([\\s\\S]*?)\\n\\]`).exec(src)
    ?? new RegExp(`const ${name}(?::[^=]+)? = \\[([\\s\\S]*?)\\];`).exec(src);
  if (!m) throw new Error(`${name} not found`);
  return [...m[1].matchAll(/key:\s*'([^']*)'/g)].map((x) => x[1]);
}

describe('the extractor itself', () => {
  // My last sweep reported three false differences because it matched labels as well as keys.
  const sample = "const A = ['x', 'y'];\nconst B = [\n  { key: 'k1', label: 'Label One' },\n  { key: 'k2', label: 'Two' },\n];";

  it('reads a plain list', () => {
    expect(stringsOf(sample, 'A')).toEqual(['x', 'y']);
  });

  it('reads keys WITHOUT dragging in the labels', () => {
    expect(keysOf(sample, 'B')).toEqual(['k1', 'k2']);
  });

  it('fails loudly when a list is renamed, rather than passing on an empty match', () => {
    expect(() => stringsOf(sample, 'GONE')).toThrow(/not found/);
  });
});

describe('Call / Text platforms — the server refuses anything else', () => {
  const page = WEB('pages', 'VisitDetailPage.tsx');

  it('the call menu offers exactly what the server accepts', () => {
    expect(stringsOf(page, 'CT_CALL_PLATFORMS')).toEqual([...CALL_PLATFORMS]);
  });

  it('and the text menu too', () => {
    expect(stringsOf(page, 'CT_TEXT_PLATFORMS')).toEqual([...TEXT_PLATFORMS]);
  });

  it('"Others" is in both, because the dialog asks for free text only for that value', () => {
    expect(CALL_PLATFORMS).toContain('Others');
    expect(stringsOf(page, 'CT_CALL_PLATFORMS')).toContain('Others');
  });
});

describe('the other vocabularies that exist on both sides', () => {
  it('visit types', () => {
    expect(stringsOf(WEB('api', 'visits.ts'), 'VISIT_TYPES')).toEqual([...VISIT_TYPES]);
  });

  it('promotion types and offer units', () => {
    const src = WEB('utils', 'promotionDoc.ts');
    expect(stringsOf(src, 'PROMOTION_TYPES')).toEqual([...PROMOTION_TYPES]);
    expect(stringsOf(src, 'OFFER_UNITS')).toEqual([...OFFER_UNITS]);
  });

  it('budget bands — the words a deal’s budget is stored as', () => {
    expect(stringsOf(WEB('utils', 'budgetBands.ts'), 'BUDGET_BANDS')).toEqual([...BUDGET_BANDS]);
  });
});

describe('what this does NOT claim', () => {
  it('leaves the labels alone — only the stored values have to match', () => {
    // The client is free to show "Semi-monthly (twice a month)" for the value `semi_monthly`.
    // Pinning the wording here would block a copy change for no reason.
    const keys = keysOf(WEB('api', 'construction.ts'), 'FREQUENCIES');
    expect(keys).toEqual(['weekly', 'semi_monthly', 'monthly', 'custom']);
  });
});
