/**
 * "Show ... which projects were presented or visited" (FR09) — pure rules.
 *
 * ── What this is NOT ─────────────────────────────────────────────────────────
 *
 * It is not a new field on the lead. Which projects somebody was shown is already recorded, on the
 * APPOINTMENTS they came to: `projectId`, `projectIds` (1-3 when the purpose is a project visit),
 * `projectName` for a typed-in one, and `purposes`. Storing it on the lead as well would create a
 * second answer to the same question, and the two would drift the first time an appointment was
 * edited. So this derives it.
 *
 * ── Presented vs visited ─────────────────────────────────────────────────────
 *
 * They are different things and the report says which. A project the customer was TAKEN TO is a
 * visit; a project that came up in a meeting at the office is presented. The appointment's own
 * purposes decide: a project-visit purpose makes its projects visited, anything else presented.
 * A project can be both, on different days - it keeps the stronger of the two, because "we took
 * them there" is the fact somebody is looking for.
 *
 * ── Why cancelled appointments are excluded ──────────────────────────────────
 *
 * A cancelled appointment presented nothing. Leaving it in would tell a seller the customer has
 * already seen a project they have never heard of, which is worse than an empty list.
 *
 * No Prisma and no I/O here.
 */

/** Purpose keys that mean the customer was taken to the project. */
export const VISIT_PURPOSES = ['project_visit', 'site_visit', 'unit_visit'];

/** Appointment statuses that mean it did not happen. */
export const DEAD_STATUSES = ['cancelled', 'canceled', 'deleted', 'no_show'];

export interface ApptForProjects {
  id: string;
  apptDate: Date | string | null;
  status: string;
  purposes?: string[] | null;
  projectId?: string | null;
  projectIds?: string[] | null;
  projectName?: string | null;
}

export type ShownHow = 'visited' | 'presented';

export interface ProjectShown {
  /** Project id when it came from the project master, else null for a typed-in name. */
  projectId: string | null;
  /** What to show: the master project's name when known, else what was typed. */
  name: string;
  how: ShownHow;
  /** The most recent day it was shown this way. */
  lastAt: string | null;
  /** How many appointments it appeared on. */
  times: number;
  /** The appointment to open for the most recent one. */
  lastApptId: string | null;
}

const dayOf = (d: Date | string | null | undefined): string | null => {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
};

export function isDeadAppointment(status: string): boolean {
  return DEAD_STATUSES.includes((status ?? '').toLowerCase());
}

export function wasVisit(purposes: string[] | null | undefined): boolean {
  return (purposes ?? []).some((p) => VISIT_PURPOSES.includes(p));
}

/**
 * Collapse a lead's appointments into one row per project, newest first.
 *
 * `names` maps a project id to its name; an id with no name still appears, labelled by its id, so
 * a renamed or removed project is visible rather than silently dropped.
 */
export function projectsShownTo(
  appointments: ApptForProjects[],
  names: Record<string, string> = {},
): ProjectShown[] {
  const byKey = new Map<string, ProjectShown>();

  for (const a of appointments) {
    if (isDeadAppointment(a.status)) continue;
    const how: ShownHow = wasVisit(a.purposes) ? 'visited' : 'presented';
    const day = dayOf(a.apptDate);

    const ids = [...new Set([a.projectId, ...(a.projectIds ?? [])].filter(Boolean) as string[])];
    const entries: { projectId: string | null; name: string }[] = ids.map((id) => ({
      projectId: id,
      name: names[id] ?? id,
    }));
    // A typed-in project only counts when no master project was chosen on the same appointment,
    // otherwise "Other: Riverside" would double-count the project it was typed beside.
    if (!ids.length && a.projectName?.trim()) {
      entries.push({ projectId: null, name: a.projectName.trim() });
    }

    for (const e of entries) {
      const key = e.projectId ?? `name:${e.name.toLowerCase()}`;
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, { ...e, how, lastAt: day, times: 1, lastApptId: a.id });
        continue;
      }
      prev.times += 1;
      // Keep the stronger reading - and the date must belong to THAT reading. A row reading
      // "visited · 9 Oct" when the visit was on the 1st and only a phone discussion happened on
      // the 9th says they were taken there on a day they were not. So a presentation never moves
      // the date of a visit; only a later visit does.
      if (how === 'visited' && prev.how !== 'visited') {
        prev.how = 'visited';
        prev.lastAt = day;
        prev.lastApptId = a.id;
      } else if (how === prev.how && (!prev.lastAt || (day && day > prev.lastAt))) {
        prev.lastAt = day;
        prev.lastApptId = a.id;
      }
    }
  }

  return [...byKey.values()].sort((x, y) => {
    if (x.how !== y.how) return x.how === 'visited' ? -1 : 1;
    return (y.lastAt ?? '').localeCompare(x.lastAt ?? '');
  });
}

/**
 * What the panel says when there is nothing to show.
 *
 * "No projects yet" and "we never recorded any" are different states to a seller deciding what to
 * do next, so the empty text depends on whether the lead has appointments at all.
 */
export function projectsShownEmptyText(appointmentCount: number): string {
  return appointmentCount > 0
    ? 'No project was recorded on any of this customer’s appointments'
    : 'No appointments yet, so no project has been presented';
}
