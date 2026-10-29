import { conversionBand, isBudgetBand } from '../common/budget-bands';

/**
 * Is there any free-text budget left to convert? (owner, 2026-10-29: "ทำสคริปต์แปลงงบเป็นช่วงเลย")
 *
 * ## Read this before writing another conversion
 *
 * The conversion already exists and has already run. `conversionBand()` in common/budget-bands.ts
 * holds the rules, reviewed value by value with the owner on 2026-09-29, and
 * `PrismaService.convertBudgetsToBands()` ran them once, kept every original in
 * `customer_lead_budget_conversions`, wrote an undo statement into its own comment, and marked
 * itself done in `data_fixups` so that **no later deploy would ever touch a budget again**. That
 * guard is deliberate, and three values it could not read were a decision the owner then made
 * explicitly (2026-10-08): leave them.
 *
 * So a second script with its own parsing rules would be a second opinion about what "3M up"
 * means, applied to data a person has already signed off. This file does not do that. It reuses
 * the same rule and answers a different question: **is anything left?**
 *
 * ## Why that question is open at all
 *
 * The one-time run skipped imported customers — `data_scope IS DISTINCT FROM 'legacy'`. Every
 * customer that arrived through an import since, or was skipped then, still holds whatever was
 * typed. Nobody has counted them, and the Incomplete Deals page says only that the budget is
 * "missing", which is true of a blank and of `3M THB` alike. Those two need opposite work: one
 * needs a person to ask the customer, the other needs a statement.
 *
 * The count decides whether a backfill is worth running at all — which is the honest order, since
 * running one is a write to live customer records.
 */

export type BudgetState =
  /** Already one of the seven ranges. Nothing to do. */
  | 'band'
  /** Free text the existing rule CAN read — a backfill would convert these. */
  | 'convertible'
  /** Free text the existing rule cannot read. Needs a person, not a script. */
  | 'unreadable'
  /** Never filled in. A script cannot invent it; somebody has to ask the customer. */
  | 'empty';

export function budgetState(raw: string | null | undefined): BudgetState {
  const text = (raw ?? '').trim();
  if (!text) return 'empty';
  if (isBudgetBand(text)) return 'band';
  return conversionBand(text) ? 'convertible' : 'unreadable';
}

export interface BudgetBreakdown {
  band: number;
  convertible: number;
  unreadable: number;
  empty: number;
  /** How many of the convertible/unreadable ones are imported customers the first run skipped. */
  legacyWithText: number;
  /** The distinct texts a person would have to decide on, with how many customers hold each. */
  unreadableValues: { text: string; customers: number }[];
}

export interface LeadBudget {
  qualBudget?: string | null;
  dataScope?: string | null;
}

/**
 * Count what is actually there.
 *
 * `unreadableValues` is capped and sorted because its job is to be read: twenty distinct spellings
 * is a morning's work for one person, and two hundred is a different conversation. The cap is
 * stated rather than silent — a truncated list that looks complete is how "we fixed them all"
 * gets said about half of them.
 */
export const UNREADABLE_SAMPLE_LIMIT = 30;

export function summariseBudgets(leads: LeadBudget[]): BudgetBreakdown {
  const out: BudgetBreakdown = {
    band: 0, convertible: 0, unreadable: 0, empty: 0, legacyWithText: 0, unreadableValues: [],
  };
  const texts = new Map<string, number>();

  for (const l of leads) {
    const state = budgetState(l.qualBudget);
    out[state] += 1;
    if (state === 'convertible' || state === 'unreadable') {
      if (l.dataScope === 'legacy') out.legacyWithText += 1;
    }
    if (state === 'unreadable') {
      const t = (l.qualBudget ?? '').trim();
      texts.set(t, (texts.get(t) ?? 0) + 1);
    }
  }

  out.unreadableValues = [...texts.entries()]
    .map(([text, customers]) => ({ text, customers }))
    .sort((a, b) => b.customers - a.customers || a.text.localeCompare(b.text))
    .slice(0, UNREADABLE_SAMPLE_LIMIT);

  return out;
}

/** One sentence for the page, so the number arrives with its meaning attached. */
export function budgetAdvice(b: BudgetBreakdown): string {
  if (b.convertible > 0) {
    return `${b.convertible} customer${b.convertible === 1 ? '' : 's'} hold a budget written as free text `
      + 'that the existing rule can read. A backfill would convert those in one step — it is the same '
      + 'rule that ran in September, not a new one.';
  }
  if (b.unreadable > 0) {
    return `Nothing can be converted automatically. ${b.unreadable} customer`
      + `${b.unreadable === 1 ? ' holds a budget' : 's hold budgets'} the rule cannot read; those need a `
      + 'person to decide, one by one.';
  }
  return 'Every budget that was typed is already a range. The ones still missing were never filled in — '
    + 'a script cannot help, somebody has to ask the customer.';
}
