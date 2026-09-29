/**
 * Customer budget ranges (owner, 2026-09-29) — the same list as api/src/common/budget-bands.ts, which
 * the server checks against. A test on the API side keeps the two identical.
 *
 * Budgets typed before the ranges existed are kept exactly as typed until someone picks a range; the
 * pickers show that old text as the current value so it is never silently lost.
 */
export const BUDGET_BANDS = [
  'Under 2 MB',
  '2–5 MB',
  '5–8 MB',
  '8–13 MB',
  '13–18 MB',
  '18–22 MB',
  '22 MB +',
] as const;

export const isBudgetBand = (v: unknown): boolean =>
  typeof v === 'string' && (BUDGET_BANDS as readonly string[]).includes(v.trim());
