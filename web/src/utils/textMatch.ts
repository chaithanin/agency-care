/**
 * The one matching rule behind every search box (`SearchField` / `useTextFilter`), as a plain
 * function so a page that is not a simple table, and a test, can use exactly the same rule.
 *
 * EVERY WORD MUST MATCH, each anywhere in the row's text, case-insensitively. "anna bkk" finds
 * Anna in Bangkok whichever order the fields are in. An empty query matches everything.
 */
export type SearchValue = string | number | null | undefined;

/** The words of a query, lower-cased. Empty when there is nothing to search for. */
export function queryWords(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** True when every word of the query is found somewhere in the values. */
export function textMatches(values: SearchValue[], query: string): boolean {
  const words = queryWords(query);
  if (!words.length) return true;
  const hay = values.filter((v) => v !== null && v !== undefined && v !== '').join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}
