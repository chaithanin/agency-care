/** The main tabs, in order, by the name the address uses: /assignments?tab=quick. */
export const ASSIGNMENT_TABS = ['plans', 'quick', 'history', 'yearly', 'capacity'] as const;

/** `?tab=` to a tab index: a name, or the old number (`?tab=1`) an earlier redirect wrote; else Plans. */
export function assignmentTabFrom(v: string | null): number {
  const named = ASSIGNMENT_TABS.indexOf(v as (typeof ASSIGNMENT_TABS)[number]);
  if (named >= 0) return named;
  const n = Number(v);
  return v !== null && v !== '' && Number.isInteger(n) && n >= 0 && n < ASSIGNMENT_TABS.length ? n : 0;
}
