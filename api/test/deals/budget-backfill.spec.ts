import { readFileSync } from 'fs';
import { join } from 'path';
import { budgetAdvice, budgetState, summariseBudgets, UNREADABLE_SAMPLE_LIMIT } from '../../src/deals/budget-backfill';
import { REVIEWED_OLD_BUDGETS } from '../../src/common/budget-bands';

/**
 * Converting free-text budgets — again (owner, 2026-10-29: "ทำสคริปต์แปลงงบเป็นช่วงเลย").
 *
 * The conversion already existed and had already run: `conversionBand()` holds rules reviewed value
 * by value with the owner in September, `convertBudgetsToBands()` ran them once, kept every
 * original, and marked itself done so no later deploy would touch a budget again.
 *
 * The risk in doing this a second time is therefore not parsing — it is a SECOND OPINION: new rules
 * quietly re-deciding values a person already signed off. So what is pinned here is that there is
 * one rule, that nothing already decided is re-read, and that the script writes nothing until it is
 * told to.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);

describe('what is actually wrong with a budget', () => {
  it('a real range is already done', () => {
    expect(budgetState('5–8 MB')).toBe('band');
    expect(budgetState('  22 MB +  ')).toBe('band');
  });

  it('blank is "never filled in" — a script cannot invent it', () => {
    expect(budgetState(null)).toBe('empty');
    expect(budgetState('')).toBe('empty');
    expect(budgetState('   ')).toBe('empty');
  });

  it('free text the existing rule can read is convertible', () => {
    expect(budgetState('3M THB')).toBe('convertible');
    expect(budgetState('6 MB')).toBe('convertible');
    expect(budgetState('3,000,000')).toBe('convertible');
  });

  it('and what it cannot read is left for a person, never guessed', () => {
    // the three the owner decided (2026-10-08) to leave exactly as typed
    expect(budgetState('5000')).toBe('unreadable');
    expect(budgetState('$300-500K')).toBe('unreadable');
    expect(budgetState('F323')).toBe('unreadable');
  });

  it('a range spanning two bands is not forced into one', () => {
    expect(budgetState('3-9 MB')).toBe('unreadable');
  });

  it('values reviewed with the owner keep following that review, not a new rule', () => {
    for (const text of Object.keys(REVIEWED_OLD_BUDGETS)) {
      expect(budgetState(text)).toBe('convertible');
    }
  });
});

describe('counting what is there', () => {
  const lead = (qualBudget: string | null, dataScope: string | null = null) => ({ qualBudget, dataScope });

  it('every customer lands in exactly one bucket, and they add up', () => {
    const leads = [lead('5–8 MB'), lead(null), lead('3M THB'), lead('F323'), lead('')];
    const b = summariseBudgets(leads);
    expect(b.band + b.empty + b.convertible + b.unreadable).toBe(leads.length);
    expect(b).toMatchObject({ band: 1, empty: 2, convertible: 1, unreadable: 1 });
  });

  it('counts imported customers holding free text, because the first run skipped them', () => {
    const b = summariseBudgets([
      lead('3M THB', 'legacy'), lead('F323', 'legacy'), lead('3M THB', null), lead(null, 'legacy'),
    ]);
    expect(b.legacyWithText).toBe(2); // the blank legacy one is not "still free text"
  });

  it('lists what was typed, busiest first, so a person can work through it', () => {
    const b = summariseBudgets([lead('F323'), lead('F323'), lead('$300-500K')]);
    expect(b.unreadableValues).toEqual([
      { text: 'F323', customers: 2 },
      { text: '$300-500K', customers: 1 },
    ]);
  });

  it('caps that list rather than printing hundreds — and the cap is a stated number', () => {
    const many = Array.from({ length: UNREADABLE_SAMPLE_LIMIT + 15 }, (_, i) => lead(`code-${i}`));
    expect(summariseBudgets(many).unreadableValues).toHaveLength(UNREADABLE_SAMPLE_LIMIT);
  });
});

describe('the sentence that arrives with the number', () => {
  const base = { band: 0, convertible: 0, unreadable: 0, empty: 0, legacyWithText: 0, unreadableValues: [] };

  it('says a backfill would help, and that the rule is not a new one', () => {
    const msg = budgetAdvice({ ...base, convertible: 12 });
    expect(msg).toMatch(/12 customers/);
    expect(msg).toMatch(/not a new one/);
  });

  it('says plainly when a script cannot help', () => {
    expect(budgetAdvice({ ...base, unreadable: 3 })).toMatch(/Nothing can be converted automatically/);
  });

  it('and when the blanks were simply never filled in', () => {
    expect(budgetAdvice({ ...base, empty: 400, band: 50 })).toMatch(/somebody has to ask the customer/);
  });
});

describe('the script does not become a second opinion', () => {
  const SCRIPT = readFileSync(repo('api', 'prisma', 'backfill-budget-bands.ts'), 'utf8');
  const MODULE = readFileSync(repo('api', 'src', 'deals', 'budget-backfill.ts'), 'utf8');

  it('uses the rule that already exists, and defines none of its own', () => {
    expect(SCRIPT).toMatch(/import \{ conversionBand, isBudgetBand \} from '\.\.\/src\/common\/budget-bands'/);
    expect(MODULE).toMatch(/import \{ conversionBand, isBudgetBand \} from '\.\.\/common\/budget-bands'/);
    for (const src of [SCRIPT, MODULE]) {
      // no band names, no edges, no parsing: that lives in exactly one file
      expect(src).not.toMatch(/'2–5 MB'|'8–13 MB'|EDGES|match\(\/\\d/);
    }
  });

  it('writes nothing unless it is told to', () => {
    expect(SCRIPT).toMatch(/const APPLY = process\.argv\.includes\('--apply'\)/);
    expect(SCRIPT).toMatch(/DRY RUN — nothing was written/);
    // Asserted on what RUNS, not on what the file says: the doc comment quotes the undo
    // statement, so searching the text for `UPDATE "customer_leads"` matched the prose and
    // would have passed with the write still in place.
    const beforeApply = SCRIPT.slice(0, SCRIPT.indexOf('if (!APPLY)'));
    expect(beforeApply).not.toMatch(/\$executeRawUnsafe|\$transaction/);
    expect(SCRIPT.slice(SCRIPT.indexOf('if (!APPLY)'))).toMatch(/\$transaction/);
  });

  it('keeps every original, so the published undo still works', () => {
    expect(SCRIPT).toMatch(/INSERT INTO "customer_lead_budget_conversions"/);
    expect(SCRIPT).toMatch(/UPDATE "customer_leads" c SET "qual_budget" = b\."original"/);
  });

  it('guards the write on the value it read, so a concurrent edit is not overwritten', () => {
    expect(SCRIPT).toMatch(/WHERE "id" = \$1 AND "qual_budget" = \$3/);
  });

  it('includes imported customers only when asked, because excluding them was a decision', () => {
    expect(SCRIPT).toMatch(/--include-legacy/);
    expect(SCRIPT).toMatch(/dataScope: \{ not: 'legacy' \}/);
  });

  it('does not run itself on deploy — the one-time guard stays untouched', () => {
    const PRISMA = readFileSync(repo('api', 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    expect(PRISMA).toMatch(/const KEY = 'budget-bands-v1'/);
    expect(PRISMA).not.toMatch(/backfill-budget-bands/);
  });
});
