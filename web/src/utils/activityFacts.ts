/**
 * Plain helpers for components/ActivityFacts (no React here, so a test can load it directly).
 * Owner, 2026-12-26: every activity says where it came in and what was keyed in.
 */
export interface ActivityFact { label: string; value: string }

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The facts whose value the entry does not already say. An entry's line often carries some of them
 * ("Done · Call Agency · 2 lead(s) · 30 min on site"), and saying a thing twice makes a list longer,
 * not clearer. A value counts as said when it stands as a whole phrase in one of `shown`, matched
 * without case: "2" is said by "2 lead(s)" and not by "2026-12-26".
 */
export function factsNotShown(facts: ActivityFact[] | null | undefined, shown: ReadonlyArray<unknown>): ActivityFact[] {
  if (!Array.isArray(facts) || !facts.length) return [];
  const said = shown.filter((t): t is string | number => typeof t === 'string' || typeof t === 'number').map(String).join('\n');
  if (!said.trim()) return facts;
  return facts.filter((f) => {
    const v = String(f.value ?? '').trim();
    if (!v) return false;
    return !new RegExp(`(^|[^\\p{L}\\p{N}])${escape(v)}($|[^\\p{L}\\p{N}])`, 'iu').test(said);
  });
}
