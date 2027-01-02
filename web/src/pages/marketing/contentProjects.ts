/**
 * The Project filter (owner, 2027-01-02: "in the filter search add projects filter or all projects -
 * very important, as we make design and creative under different projects"). A project is typed on an
 * item ("The Panora Pattaya"), so the same project may be typed with other capitals or spaces: those
 * are one project here. The choices are the company's projects (below) and any other project of the
 * work on screen, A to Z. No React here.
 */
export const NO_PROJECT = 'none';

/**
 * The company's projects, always a choice even with no work on screen (owner, 2027-01-02: "Please fix
 * not all projects showing up now. You already know all our projects names please insert them to
 * there"). The 11 of the GTG marketing plan, named as the standard plan's Story cards name them; the
 * API's PROJECTS (marketing-monthly-plan.ts) is the same list, and a test keeps the two the same.
 */
export const OUR_PROJECTS = [
  'LOVE IT Wongamat Beach', 'LUMINA Luxury Pool Villa', 'City Garden Pattaya', 'City Garden Tropicana', 'City Garden Pratumnak',
  'City Garden Tower', 'The Cloud', 'Paradise Ocean View', 'Olympus City Garden', 'Harmonia City Garden', 'Marina Golden Bay',
] as const;

/** One project however it was typed: trimmed, inner spaces as one, lower case. '' for none. */
export const projectKey = (p: string | null | undefined) => (p ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The projects of these values, each once (as first typed, tidied), A to Z, with how many have it.
 * Every `known` project is there too, with 0 when none has it, and keeps its own name however the
 * work typed it.
 */
export function projectOptions(values: readonly (string | null | undefined)[], known: readonly string[] = []): { key: string; name: string; n: number }[] {
  const by = new Map<string, { key: string; name: string; n: number }>();
  for (const name of known) {
    const key = projectKey(name);
    if (key && !by.has(key)) by.set(key, { key, name: name.trim().replace(/\s+/g, ' '), n: 0 });
  }
  for (const v of values) {
    const key = projectKey(v);
    if (!key) continue;
    const had = by.get(key);
    if (had) had.n += 1; else by.set(key, { key, name: (v ?? '').trim().replace(/\s+/g, ' '), n: 1 });
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether a value passes the filter: '' is all projects, NO_PROJECT those with none, else that one. */
export function projectMatches(value: string | null | undefined, filter: string): boolean {
  if (!filter) return true;
  const key = projectKey(value);
  return filter === NO_PROJECT ? !key : key === filter;
}
