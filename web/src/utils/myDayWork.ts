/**
 * My Day & Tasks (owner, 2026-12-15): more figures, all sellers, a category filter and a keyword search.
 *
 * The new figures are the work ledger's (api/src/work-ledger/work-ledger.rules.ts WORK_KINDS), the
 * one list Seller Report Performance and Agency Performance count, so the three pages give the same
 * number for the same days, and a click opens the records that were counted. The ledger decides whose
 * work a reader may see (everyone for a manager, the team for its leader, themselves for a seller), so
 * "All sellers" is never more than the people the person picker already offers.
 *
 * This module imports nothing, so a test can load it.
 */

export interface DayWorkFigure { label: string; kinds: readonly string[]; hint: string }

export const DAY_WORK_FIGURES: readonly DayWorkFigure[] = [
  { label: 'Sold', kinds: ['sold'], hint: 'Rooms sold in Mango, by book date' },
  { label: 'Holding', kinds: ['holding'], hint: 'Rooms put on hold or reserved' },
  { label: 'Visit agency', kinds: ['visit_agency'], hint: 'Visits to an agency\'s office that were made' },
  { label: 'Visit us', kinds: ['agency_visits_us'], hint: 'Agencies who came to our office' },
  { label: 'Call', kinds: ['call_agency'], hint: 'Calls to an agency' },
  { label: 'Text', kinds: ['text_agency'], hint: 'Messages to an agency' },
];

/** Call / Text work where nobody chose which: drawn only when there is some, so no call or text is lost. */
export const CALL_OR_TEXT_FIGURE: DayWorkFigure = { label: 'Call or text', kinds: ['call_or_text'], hint: 'Call / Text work where call or text was not chosen' };

/** The figures to draw for these counts. */
export function dayWorkFigures(counts: Record<string, number> | null | undefined): DayWorkFigure[] {
  return [...DAY_WORK_FIGURES, ...(workCount(counts, CALL_OR_TEXT_FIGURE.kinds) > 0 ? [CALL_OR_TEXT_FIGURE] : [])];
}

export const workCount = (counts: Record<string, number> | null | undefined, kinds: readonly string[]): number =>
  kinds.reduce((n, k) => n + (counts?.[k] ?? 0), 0);

/** The picker's first choice for a person who may look at others: everyone they may see. */
export const ALL_SELLERS = { id: 'all', name: 'All sellers' } as const;
export const isAllSellers = (o: { id: string } | null | undefined) => o?.id === ALL_SELLERS.id;

/** Lower-cased words of a search box. */
export const searchWordsOf = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);

/** Every word is somewhere on the row. No words: every row. */
export function matchesAll(words: readonly string[], fields: readonly (string | null | undefined | false)[]): boolean {
  if (!words.length) return true;
  const hay = fields.filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The categories the rows have, each with its count, in the order the list of categories gives. */
export function categoryCounts<T>(rows: readonly T[], keyOf: (r: T) => string | null | undefined, order: readonly { key: string; label: string }[]) {
  const n = new Map<string, number>();
  for (const r of rows) {
    const k = keyOf(r) || 'other';
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  const known = order.filter((c) => n.has(c.key)).map((c) => ({ key: c.key, label: c.label, count: n.get(c.key)! }));
  const rest = [...n.keys()].filter((k) => !order.some((c) => c.key === k)).map((k) => ({ key: k, label: k === 'other' ? 'Other' : k, count: n.get(k)! }));
  return [...known, ...rest];
}

/**
 * The Tasks tab's categories: the server's (api/src/management/task-category.rules.ts TASK_KINDS),
 * which `GET /tasks` stamps on each row as `category`. A test keeps the two the same.
 */
export const TASK_CATEGORIES = [
  { key: 'customer', label: 'Customer' },
  { key: 'task', label: 'Task' },
  { key: 'call', label: 'Call' },
  { key: 'visit', label: 'Visit' },
  { key: 'old_customer', label: 'Old customer' },
  { key: 'sold', label: 'Sold' },
  { key: 'others', label: 'Others' },
] as const;
