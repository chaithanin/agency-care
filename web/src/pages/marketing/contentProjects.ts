/**
 * The Project filter (owner, 2027-01-02: "in the filter search add projects filter or all projects -
 * very important, as we make design and creative under different projects"). A project is typed on an
 * item ("The Panora Pattaya"), so the same project may be typed with other capitals or spaces: those
 * are one project here. The choices are the projects of the work on screen, A to Z. No React here.
 */
export const NO_PROJECT = 'none';

/** One project however it was typed: trimmed, inner spaces as one, lower case. '' for none. */
export const projectKey = (p: string | null | undefined) => (p ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** The projects of these values, each once (as first typed, tidied), A to Z, with how many have it. */
export function projectOptions(values: readonly (string | null | undefined)[]): { key: string; name: string; n: number }[] {
  const by = new Map<string, { key: string; name: string; n: number }>();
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
