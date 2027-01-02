/**
 * The projects a visit presented (owner, 2027-01-02: "Freelances Amita Garg bring new customer name
 * Refer ... They wants to see presentation of MGB and the Cloud ... we can choose 3 or 2 projects to
 * show. So in the reporting it show how many projects we show to this agency or customer when they
 * come to visit us").
 *
 * They are the Office Visit's Interested Project box, renamed "Projects presented" - the owner chose
 * that box over a new one, so the visits already logged count too. Up to 3 a visit, from the company's
 * project list (api/projects.ts). No React here.
 */
export const PROJECTS_PRESENTED = 'Projects presented';

/** This visit's projects, each once, as picked. */
export function presentedProjects(v: { interestedProjects?: readonly (string | null | undefined)[] | null }): string[] {
  const out: string[] = [];
  for (const p of v.interestedProjects ?? []) {
    const name = String(p ?? '').trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** "2 projects presented: Marina Golden Bay, The Cloud", or null when none was picked. */
export function presentedText(v: { interestedProjects?: readonly (string | null | undefined)[] | null }): string | null {
  const list = presentedProjects(v);
  if (!list.length) return null;
  return `${list.length} project${list.length === 1 ? '' : 's'} presented: ${list.join(', ')}`;
}

/**
 * Over these visits (the deleted ones left out, as in every report): how many visits presented
 * projects, how many presentations in all, and each project with the visits that presented it, most
 * first, then A to Z.
 */
export function presentedSummary(rows: readonly { interestedProjects?: readonly (string | null | undefined)[] | null; deletedAt?: string | null }[]) {
  const by = new Map<string, number>();
  let visits = 0;
  let presentations = 0;
  for (const r of rows) {
    if (r.deletedAt) continue;
    const list = presentedProjects(r);
    if (!list.length) continue;
    visits += 1;
    presentations += list.length;
    for (const p of list) by.set(p, (by.get(p) ?? 0) + 1);
  }
  const projects = [...by.entries()]
    .map(([name, n]) => ({ name, n }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  return { visits, presentations, projects };
}

/** Whether a visit passes the Projects presented filter: '' is every visit. */
export function presentedMatches(v: { interestedProjects?: readonly (string | null | undefined)[] | null }, project: string): boolean {
  return !project || presentedProjects(v).includes(project);
}
