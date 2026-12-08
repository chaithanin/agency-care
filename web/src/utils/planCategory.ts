import { REPORT_TYPES, planCategoryLabel, planReportType, type TypedPlan } from './reportTypes';

/**
 * The one category of an activity, for a list that filters by it (2026-12-08: "dont put together call/
 * text, split it for 2 category"). Every activity has exactly one key, so the counts beside the choices
 * add up to the list: one of the ten types, a call or text nobody said which, or the rest.
 */

/** The words of api/src/dashboard/plan-rows.rules.ts: both sides print them. */
export const CALL_OR_TEXT_OPEN = 'Call or text not chosen';
const OPEN_KEY = 'call_or_text_open';
const OTHER_KEY = 'other';

export const PLAN_CATEGORIES: readonly { key: string; label: string }[] = [
  ...REPORT_TYPES.map((t) => ({ key: t.key, label: t.label })),
  { key: OPEN_KEY, label: CALL_OR_TEXT_OPEN },
  { key: OTHER_KEY, label: 'Other or no category' },
];

/** A Call / Text plan made before the choice was asked for: somebody still has to say which it is. */
export const callOrTextOpen = (p: TypedPlan): boolean => p.workflowTemplate === 'call_appointment' && !planReportType(p);

export const planCategoryKey = (p: TypedPlan): string =>
  planReportType(p)?.key ?? (callOrTextOpen(p) ? OPEN_KEY : OTHER_KEY);

/** What to print: the type, "Call or text not chosen", the earlier name it was made with, or ''. */
export const planCategoryName = (p: TypedPlan): string => (callOrTextOpen(p) ? CALL_OR_TEXT_OPEN : planCategoryLabel(p));

export const countByCategory = (rows: readonly TypedPlan[]): Record<string, number> => {
  const n: Record<string, number> = {};
  for (const r of rows) n[planCategoryKey(r)] = (n[planCategoryKey(r)] ?? 0) + 1;
  return n;
};
