import { readFileSync } from 'fs';
import { join } from 'path';
import { labelFromKey, prettyValue } from '../../src/home/pretty-value';

/**
 * The Activity Feed's "What changed" rows stopped printing raw JSON (owner, 2026-11-11).
 *
 * Ticking a box on the before-visit checklist produced a row reading
 *
 *     Checklist    — → {"brochure":false,"priceList":false,"promotion":false,"contract":true,…}
 *
 * The one thing the reader opened the dialog for — which box was ticked — was the hardest thing to
 * find in it. `workflowSteps` is written the same way and read the same way.
 *
 * ── Traced before writing anything, because the last two items on my list were described wrong ──
 *
 *   visit-workflow.service.ts  audit.log(…, { changes: ['checklist'], checklist: clean })
 *                              — the value sits at the TOP LEVEL of metadata, not in meta.after
 *   home.service.feedDetail    fields = ['checklist']
 *                              before = before?.['checklist']  -> undefined -> '—'
 *                              after  = after?.[f] ?? meta?.[f] -> the object
 *   pretty()                   JSON.stringify(object)
 *
 * so the rendered row was exactly `— → {…}`. That path is what these tests hold.
 *
 * ── Why there is no label registry ─────────────────────────────────────────
 *
 * There are TWO arrays called CHECKLIST_ITEMS with different keys — the before-visit one and the
 * agency-onboarding one — and `workflowSteps`' STEP_LABELS is not exported. Importing either would
 * be a coin flip; copying labels would make a third place that has to agree with both. The keys are
 * labelled by the same function the field names already use.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);

describe('a checklist says which boxes are ticked', () => {
  // The real keys, from visit-workflow.service.ts CHECKLIST_ITEMS.
  const CHECKLIST = {
    brochure: false, priceList: false, promotion: false,
    contract: false, appointmentSet: false, marketingMaterials: false,
  };

  it('the ticked ones are named, with a count so "two of them" reads', () => {
    expect(prettyValue({ ...CHECKLIST, contract: true, brochure: true }))
      .toBe('Brochure, Contract (2 of 6)');
  });

  it('none ticked says so, and says out of how many', () => {
    // 'None' alone would not distinguish an empty checklist from a full one with nothing done.
    expect(prettyValue(CHECKLIST)).toBe('None of 6');
  });

  it('all ticked names them all', () => {
    const all = Object.fromEntries(Object.keys(CHECKLIST).map((k) => [k, true]));
    expect(prettyValue(all)).toBe('Brochure, Price List, Promotion, Contract, Appointment Set, Marketing Materials (6 of 6)');
  });

  it('CONTROL — and it is no longer JSON in any of those cases', () => {
    for (const v of [CHECKLIST, { ...CHECKLIST, contract: true }]) {
      expect(prettyValue(v)).not.toContain('{');
      expect(prettyValue(v)).not.toContain('"');
      expect(prettyValue(v)).not.toContain('false');
    }
  });

  it('workflowSteps is the same shape, so it is fixed by the same rule', () => {
    expect(prettyValue({ plan: true, checklist: true, checkin: false }))
      .toBe('Plan, Checklist (2 of 3)');
  });
});

describe('lists read as lists', () => {
  it('a list of values is joined', () => {
    expect(prettyValue(['Brochure', 'Price List'])).toBe('Brochure, Price List');
  });

  it('an empty list says None, not []', () => {
    // `[]` is the JSON that used to appear, and it reads as a punctuation accident.
    expect(prettyValue([])).toBe('None');
  });

  it('an empty object says None too', () => {
    // `checklist` defaults to `{}` in the schema, so this is the value a brand-new plan carries.
    expect(prettyValue({})).toBe('None');
  });
});

describe('an object that is not a checklist still avoids JSON', () => {
  it('it reads as labelled pairs', () => {
    expect(prettyValue({ nextActionType: 'call_again', days: 3 }))
      .toBe('Next Action Type: call_again · Days: 3');
  });

  it('CONTROL — a mixed object is NOT treated as a checklist', () => {
    // isFlagMap must require every value to be a boolean; a single boolean among strings would
    // otherwise be reported as "1 of 2" and the string silently dropped.
    expect(prettyValue({ done: true, note: 'rang twice' })).toBe('Done: Yes · Note: rang twice');
  });
});

describe('the ordinary values behave exactly as before', () => {
  it('nothing is still an em dash, never an empty cell', () => {
    // A blank cell in a before/after pair reads as "we do not know", a different claim from "none".
    for (const v of [null, undefined, '']) expect(prettyValue(v)).toBe('—');
  });

  it('booleans, dates and plain values are unchanged', () => {
    expect(prettyValue(true)).toBe('Yes');
    expect(prettyValue(false)).toBe('No');
    expect(prettyValue(new Date('2026-11-11T04:30:00.000Z'))).toBe('2026-11-11 04:30');
    expect(prettyValue('2026-11-11T04:30:00.000Z')).toBe('2026-11-11 04:30');
    expect(prettyValue(42)).toBe('42');
    expect(prettyValue('rang twice')).toBe('rang twice');
  });

  it('CONTROL — a date-looking string is only shortened when it really is one', () => {
    expect(prettyValue('2026-11-11')).toBe('2026-11-11');        // no T, left alone
    expect(prettyValue('11/11/2026T00:00')).toBe('11/11/2026T00:00');
  });
});

describe('field labels are unchanged, and are the same function', () => {
  it('the labels the dialog already shows still come out the same', () => {
    expect(labelFromKey('nextActionType')).toBe('Next Action Type');
    expect(labelFromKey('checkinSkippedReason')).toBe('Checkin Skipped Reason');
    expect(labelFromKey('outcome')).toBe('Outcome');
    expect(labelFromKey('workflow_steps')).toBe('Workflow steps');
  });
});

describe('the service uses it, rather than keeping its own copy', () => {
  const HOME = readFileSync(repo('api', 'src', 'home', 'home.service.ts'), 'utf8');
  const MOD = readFileSync(repo('api', 'src', 'home', 'pretty-value.ts'), 'utf8');

  it('home.service delegates both helpers', () => {
    expect(HOME).toContain("import { labelFromKey, prettyValue } from './pretty-value';");
    expect(HOME).toContain('return prettyValue(v);');
    expect(HOME).toContain('return labelFromKey(f);');
  });

  it('and no longer stringifies anything itself', () => {
    // This is the line the owner was looking at.
    expect(HOME).not.toContain('return JSON.stringify(v)');
  });

  it('the module imports nothing, so this test can load it directly', () => {
    // Also why there is no label registry: pulling in either CHECKLIST_ITEMS would drag a whole
    // service module in with it.
    expect(MOD).not.toMatch(/^\s*import\s/m);
  });

  it('CONTROL — the audit write this was traced to still has that shape', () => {
    // If the value stops being written at the top level of metadata, `after?.[f] ?? meta?.[f]`
    // is what keeps the row populated, and this is the thing that proves the ?? branch is live.
    const VW = readFileSync(repo('api', 'src', 'visit', 'visit-workflow.service.ts'), 'utf8');
    expect(VW).toContain("{ changes: ['checklist'], checklist: clean }");
    // the rows are built in feed-detail.rules.ts since 2026-12-27, with the row's metadata as `top`
    const RULES = readFileSync(repo('api', 'src', 'home', 'feed-detail.rules.ts'), 'utf8');
    expect(RULES).toContain('after?.[f] ?? top?.[f]');
    expect(HOME).toMatch(/splitAuditChanges\(\s*fields, before, after, meta,/);
  });
});
