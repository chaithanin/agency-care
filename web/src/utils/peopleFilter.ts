/**
 * The rules behind a people filter with a search box and an "All" choice (owner, 2026-12-15, on the
 * Activity Calendar's Sales filter: "add search box to search per seller, and also add 'all sales' so
 * if we click all sales it will search by all our sellers").
 *
 * An empty pick means everyone - "All Sales" - as it always has on this page; the server is sent no
 * seller filter at all. "All" in the list is the one click back to that from any pick, without the
 * page's Clear, which also clears the days, the category and the status.
 *
 * Kept out of the component so the API suite can run it (its jest reads `.ts`, not `.tsx`).
 */
import { textMatches } from './textMatch';

/** The value of the "All" line in the list. Never sent to the server: picking it empties the pick. */
export const ALL_PEOPLE = '__all__';

export interface PersonOption { id: string; name: string }

/** The people whose name has every word of the search, in the order given. */
export function peopleMatching(people: readonly PersonOption[], query: string): PersonOption[] {
  return people.filter((p) => textMatches([p.name], query));
}

/** What a change of the list means: "All" empties the pick (everyone); otherwise the ids picked. */
export function nextPick(raw: string[] | string): string[] {
  const ids = (typeof raw === 'string' ? raw.split(',') : raw).filter(Boolean);
  return ids.includes(ALL_PEOPLE) ? [] : ids;
}

/** What the closed filter reads: "All Sales", the one name picked, or "3 sellers". */
export function pickLabel(picked: readonly string[], known: readonly PersonOption[], allLabel: string, noun: string): string {
  if (!picked.length) return allLabel;
  if (picked.length === 1) return known.find((p) => p.id === picked[0])?.name ?? `1 ${noun}`;
  return `${picked.length} ${noun}s`;
}
