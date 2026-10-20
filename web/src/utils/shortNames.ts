/**
 * Short names for the people on a deal card (owner, 2026-09-29).
 *
 * The card used to show initials in coloured circles — "T", "A", "IL" — and the team said nobody could
 * tell who was who. It now shows each person's first name. Where two different people on the same board
 * share a first name, both get the first letter of their last name added ("Nick S." / "Nick P."), so a
 * short name is never ambiguous on the screen it appears on. The full name stays in the tooltip.
 */

// Titles people type in front of a name; skipped so "Mr. Nick Smith" reads "Nick", not "Mr.".
const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'khun', 'k', 'dr', 'nai', 'nang', 'nangsao']);

/** The words of a name, without "(Online)"-style tags, leading titles or stray punctuation. */
function words(name?: string | null): string[] {
  const all = (name ?? '')
    .replace(/\([^)]*\)/g, ' ')
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}.]+$/gu, '')) // \p{M}: keep Thai vowel/tone marks
    .filter((w) => /^[\p{L}\p{N}]/u.test(w));
  let i = 0;
  while (i < all.length - 1 && TITLES.has(all[i].replace(/\.$/, '').toLowerCase())) i++;
  return all.slice(i);
}

/** First name alone. Falls back to the whole trimmed name, then "?". */
export function firstName(name?: string | null): string {
  return words(name)[0] || (name ?? '').trim() || '?';
}

/**
 * Builds a lookup from full name → the short name to show, for everyone who appears on one board.
 * Names are compared after trimming, and first names case-insensitively.
 */
export function buildShortNames(names: Iterable<string | null | undefined>): Map<string, string> {
  const full = [...new Set([...names].map((n) => (n ?? '').trim()).filter(Boolean))];
  const byFirst = new Map<string, string[]>();
  for (const n of full) {
    const key = firstName(n).toLowerCase();
    byFirst.set(key, [...(byFirst.get(key) ?? []), n]);
  }
  const out = new Map<string, string>();
  for (const group of byFirst.values()) {
    if (group.length === 1) { out.set(group[0], firstName(group[0])); continue; }
    // Same first name: add the last name's initial — or the whole last name if even the initials match.
    const lastOf = (n: string) => { const w = words(n); return w.length > 1 ? w[w.length - 1] : ''; };
    const initials = group.map((n) => lastOf(n)[0]?.toUpperCase() ?? '');
    group.forEach((n, i) => {
      const first = firstName(n);
      const last = lastOf(n);
      if (!last) out.set(n, first);
      else if (initials.filter((x) => x === initials[i]).length > 1) out.set(n, `${first} ${last}`);
      else out.set(n, `${first} ${initials[i]}.`);
    });
  }
  return out;
}

/** The short name for one person, using the board's lookup when it has them. */
export function shortName(lookup: Map<string, string> | undefined, name?: string | null): string {
  const n = (name ?? '').trim();
  return lookup?.get(n) ?? firstName(n);
}
