/**
 * Searching the menu from the sidebar.
 *
 * The menu is eleven collapsed groups deep. Finding "Holding Unit Information" means guessing
 * it lives under Sales and opening that group first, and a page somebody uses twice a month is
 * a page they hunt for every time. This turns the sidebar into a filter.
 *
 * The matching follows the search boxes elsewhere in the app: several words at once, all of
 * them have to match, in any order and anywhere in the entry.
 */

export interface MenuEntry {
  to: string;
  label: string;
}

export interface MenuGroup<T extends MenuEntry = MenuEntry> {
  key: string;
  label: string;
  items: T[];
}

export interface MenuHit<T extends MenuEntry = MenuEntry> {
  item: T;
  /** The group it came from, shown beside it so the reader learns where it lives. */
  groupKey: string;
  groupLabel: string;
}

const norm = (s: unknown) => String(s ?? '').toLowerCase().trim();

/** The words of a query, blanks dropped. An all-space query is no query. */
export function searchWords(query: string): string[] {
  return norm(query).split(/\s+/).filter(Boolean);
}

/**
 * The path counts as well as the label: somebody who knows the address can type "deals", and
 * a page whose English label they cannot remember is still reachable.
 */
function haystack(item: MenuEntry, groupLabel: string): string {
  return `${norm(item.label)} ${norm(item.to)} ${norm(groupLabel)}`;
}

/**
 * Every entry matching all the words, flattened across the groups and kept in menu order so
 * the list does not reshuffle as the query grows.
 */
export function searchMenu<T extends MenuEntry>(
  groups: readonly MenuGroup<T>[],
  query: string,
): MenuHit<T>[] {
  const words = searchWords(query);
  if (!words.length) return [];
  const hits: MenuHit<T>[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    for (const item of g.items ?? []) {
      // the same path can appear in two groups; show it once, under the first
      if (seen.has(item.to)) continue;
      const hay = haystack(item, g.label);
      if (words.every((w) => hay.includes(w))) {
        hits.push({ item, groupKey: g.key, groupLabel: g.label });
        seen.add(item.to);
      }
    }
  }
  return hits;
}

/** A flat menu (what a salesperson sees) has no groups; treat it as one unnamed group. */
export function searchFlatMenu<T extends MenuEntry>(items: readonly T[], query: string): MenuHit<T>[] {
  return searchMenu([{ key: '', label: '', items: items as T[] }], query);
}
