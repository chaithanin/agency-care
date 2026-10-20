/**
 * Who may see the Teams overview, and how a team's numbers are rolled up (AC-08).
 *
 * ── The hole this closes ──────────────────────────────────────────────────────
 *
 * `GET /home/team` carried no role requirement at all, so any signed-in account could read every
 * employee's lead, task, activity and deal counts by calling it directly. The Teams page gated
 * itself in the browser, which the change request itself says is not enough: "enforce permissions
 * in both the user interface and server/API; hiding a menu item alone is not sufficient."
 *
 * ── Why this is a list and not a `@Roles()` decorator ─────────────────────────
 *
 * The global RolesGuard lets `manager` and `super_admin` through EVERY `@Roles` list by design, so
 * a decorator cannot express "admin only". This project already hit that and settled on a named
 * role list checked against `user.role` in the service - see commission/agency-rate.rules.ts and
 * the note in notification.controller.ts. This follows that, and it is `user.role` deliberately:
 * `activeRole` is the UI's role switcher, not a permission, and the page was reading it.
 *
 * ── Who is on the list, and who decided ──────────────────────────────────────
 *
 * The change request says Admin-only, twice. Section 6 of the same request then asks whether other
 * roles should get limited read-only access, so it was never settled by the document.
 *
 * **The owner answered on 2026-10-13: managers keep access.** They could open this page before, and
 * taking it away would have been a regression dressed up as compliance. Recorded here because the
 * written request and the running system now differ on purpose, and the next person reading AC-08
 * would otherwise "fix" it back.
 *
 * The open hole this module exists for is unaffected: sales, closer, staff, read_only and external
 * agency accounts are refused, at the server, which is what was actually broken.
 */

/** Who may view the Teams overview. `manager` is here by the owner's decision - see above. */
export const TEAMS_OVERVIEW_ROLES = ['admin', 'super_admin', 'manager'] as const;

export function canViewTeamsOverview(role?: string | null): boolean {
  return !!role && (TEAMS_OVERVIEW_ROLES as readonly string[]).includes(role);
}

export type TeamRef = { id: string; code: string; name: string };

export type MemberRef = { id: string; userId: string | null; teamId: string | null };

export type TeamMetrics = {
  team: TeamRef | null;
  sellers: number;
  agencies: number;
  agencyVisits: number;
  officeVisits: number;
  tasksPending: number;
  tasksCompleted: number;
  unitsSold: number;
  unitsHolding: number;
  planVisitTarget: number;
  planWorkDayTarget: number;
  planNewAgencyTarget: number;
  memberIds: string[];
};

const blank = (team: TeamRef | null): TeamMetrics => ({
  team,
  sellers: 0,
  agencies: 0,
  agencyVisits: 0,
  officeVisits: 0,
  tasksPending: 0,
  tasksCompleted: 0,
  unitsSold: 0,
  unitsHolding: 0,
  planVisitTarget: 0,
  planWorkDayTarget: 0,
  planNewAgencyTarget: 0,
  memberIds: [],
});

/**
 * Roll per-employee rows up to their team.
 *
 * Employees with no team are gathered under a single `null` team rather than dropped. A seller
 * nobody put in a team still sells units, and silently leaving them out would make the page's
 * totals disagree with every other report - which is the one thing AC-08's acceptance measures:
 * "displayed totals match the underlying records for the same filters/date range".
 */
export function rollUpTeams(
  teams: TeamRef[],
  members: MemberRef[],
  per: {
    agenciesByEmployee?: Map<string, Set<string>>;
    agencyVisitsByEmployee?: Map<string, number>;
    officeVisitsByUser?: Map<string, number>;
    tasksPendingByEmployee?: Map<string, number>;
    tasksCompletedByEmployee?: Map<string, number>;
    unitsSoldByEmployee?: Map<string, number>;
    unitsHoldingByEmployee?: Map<string, number>;
    planByEmployee?: Map<string, { visitTarget: number; workDayTarget: number; newAgencyTarget: number }>;
  },
): TeamMetrics[] {
  const out = new Map<string, TeamMetrics>();
  for (const t of teams) out.set(t.id, blank(t));
  const UNASSIGNED = '__none__';

  // An agency handled by two sellers in the same team is ONE agency for that team, so these are
  // counted as a set of ids and not as a sum of per-seller counts.
  const agencySets = new Map<string, Set<string>>();

  for (const m of members) {
    const key = m.teamId && out.has(m.teamId) ? m.teamId : UNASSIGNED;
    if (!out.has(key)) out.set(key, blank(null));
    const row = out.get(key)!;
    row.sellers += 1;
    row.memberIds.push(m.id);
    row.agencyVisits += per.agencyVisitsByEmployee?.get(m.id) ?? 0;
    row.officeVisits += (m.userId ? per.officeVisitsByUser?.get(m.userId) : 0) ?? 0;
    row.tasksPending += per.tasksPendingByEmployee?.get(m.id) ?? 0;
    row.tasksCompleted += per.tasksCompletedByEmployee?.get(m.id) ?? 0;
    row.unitsSold += per.unitsSoldByEmployee?.get(m.id) ?? 0;
    row.unitsHolding += per.unitsHoldingByEmployee?.get(m.id) ?? 0;
    const plan = per.planByEmployee?.get(m.id);
    if (plan) {
      row.planVisitTarget += plan.visitTarget;
      row.planWorkDayTarget += plan.workDayTarget;
      row.planNewAgencyTarget += plan.newAgencyTarget;
    }
    if (!agencySets.has(key)) agencySets.set(key, new Set());
    for (const aid of per.agenciesByEmployee?.get(m.id) ?? []) agencySets.get(key)!.add(aid);
  }

  for (const [key, row] of out) row.agencies = agencySets.get(key)?.size ?? 0;

  // Teams first, in their given order; the no-team group last, because it is a remainder and not a
  // team somebody can be reassigned within.
  const named = teams.map((t) => out.get(t.id)!).filter(Boolean);
  const rest = out.get(UNASSIGNED);
  return rest ? [...named, rest] : named;
}

/** Totals across every row, for the header. Derived from the same rows the table shows. */
export function totalsOf(rows: TeamMetrics[]) {
  const sum = (pick: (r: TeamMetrics) => number) => rows.reduce((n, r) => n + pick(r), 0);
  return {
    teams: rows.filter((r) => r.team).length,
    sellers: sum((r) => r.sellers),
    agencies: sum((r) => r.agencies),
    agencyVisits: sum((r) => r.agencyVisits),
    officeVisits: sum((r) => r.officeVisits),
    tasksPending: sum((r) => r.tasksPending),
    tasksCompleted: sum((r) => r.tasksCompleted),
    unitsSold: sum((r) => r.unitsSold),
    unitsHolding: sum((r) => r.unitsHolding),
  };
}
