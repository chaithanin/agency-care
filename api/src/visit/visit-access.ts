import { ForbiddenException } from '@nestjs/common';
import { EXTERNAL_ROLES } from '../common/deal-visibility';

/**
 * Who may read a visit plan, and therefore its files — one rule, used by both.
 *
 * This file exists because the page and its attachments panel held separate copies of the rule and
 * drifted apart twice. Each time the symptom was the same and it is in the production logs now:
 * **29 forbidden attachment requests in two days**, on the current revision, on different plans
 * each time, while the page containing the panel opened perfectly well.
 *
 * ── The rule ──────────────────────────────────────────────────────────────────
 *
 *   external account   nothing at all
 *   management         every plan, read and write
 *   everyone else      a plan they own (read + write), or one they are recorded as attending (read)
 *
 * Writing is unchanged and stays with the owner, matching `submitReport`: one visit has one person
 * answerable for what it says. An attendee is admitted to READ (owner, 2026-10-05) because a visit
 * that appears in someone's report and refuses to open is worse than not listing it.
 *
 * ── Two holes this closes, both by TIGHTENING ─────────────────────────────────
 *
 * 1. `getPlan` decided on `activeRole`, so it applied its check only to someone *currently viewing
 *    as* sales. The role switcher is a view, not a grant — this project already has the rule
 *    written down: backend permission reads `user.role`, never `activeRole`. Deciding on the active
 *    role meant a scoped user who switched their view stopped being scoped, and the plan opened.
 *    Deciding on the permanent role also fixes the opposite case, which was a real bug in its own
 *    right: an admin viewing as sales hit `requireEmployee`, and admins commonly have no employee
 *    record at all.
 *
 * 2. Nothing excluded EXTERNAL accounts from the visits module. `agency_user` is documented as
 *    having "no access to internal payment, commission or visit data at all" and guards.ts says
 *    "บัญชีภายนอก — ยังไม่เปิดให้เข้าเมนูภายใน", but `GET /api/visits/plans/:id` carries no
 *    `@Roles`, `RolesGuard` returns true when a handler requires none, and the check above only
 *    looked at sales. So an external login could read any plan by id — agency, employee, attendees,
 *    check-in photos, the report, the work photos. `InternalOnlyGuard` on the controller now
 *    refuses them for all 44 routes, and this rule refuses them again here.
 *
 * ── Settled: how wide the scoped roles see ────────────────────────────────────
 *
 * The 403s above were not fixed by widening who may read. There were two ways to end them: let more
 * internal roles read a plan they did not work on, or accept that those accounts are correctly
 * refused. An HTTP log carries no user id, so the logs could not say which was wanted.
 *
 * The owner answered on 2026-10-08: **`staff` and `read_only` see only their own work, on the
 * existing permission.** That is what the table above does, and it matches what `ROLE_IMPLIES`
 * already said of those roles ("เห็นเท่าที่ sales เห็น"). So the refusals are intended — a
 * `staff` account that cannot open someone else's visit is the rule working, not a bug to report.
 *
 * What this change fixed was the inconsistency: whoever the page admits, the panel admits too.
 *
 * ── 2026-12-10: the closer role is no longer a visit manager ──────────────────
 *
 * The owner's rule of 2026-12-10 ("every seller can only see this customer and agency list", see
 * common/customer-sight.ts) ends every place that treated the closer ROLE like a manager. A visit
 * plan is an agency and what was said there, so it follows the same sight:
 *
 *   management (manager, super_admin, admin)   every plan, read and write
 *   the leader set on a team (Team.leaderId)    their team's plans, read and write, whatever role
 *   everyone else, closers included             their own (read + write), the ones they attended (read)
 *
 * The team is passed in as `ledEmployeeIds` — the members of the teams this person leads, from the
 * shared sight — because this file is pure and the attachments panel and record chat call it too.
 * A caller that does not pass it simply gives a team lead their own plans, never someone else's.
 */

/** Sees every plan. A closer is no longer one of them (owner, 2026-12-10). */
export const VISIT_MANAGER_ROLES = ['manager', 'super_admin', 'admin'];

/** The minimum an access decision needs. Both callers can supply it from what they already hold. */
export type VisitActor = {
  /** The PERMANENT role. Never `activeRole` — the switcher is a view, not a grant. */
  role?: string | null;
  /** Null for accounts with no employee record, which many admins have. */
  employeeId?: string | null;
  /**
   * The employees of the teams this person LEADS (Team.leaderId), themselves included — from
   * `CustomerSightService.sightFor`. Empty or absent for everybody who leads no team.
   */
  ledEmployeeIds?: readonly string[] | null;
};

export type PlanForAccess = {
  employeeId: string | null;
  attendees?: readonly { employeeId: string | null }[] | null;
};

export function isExternalRole(role?: string | null): boolean {
  // A missing role counts as external: the safe direction when we cannot tell.
  return !role || EXTERNAL_ROLES.includes(role);
}

export function isVisitManager(role?: string | null): boolean {
  return !!role && VISIT_MANAGER_ROLES.includes(role);
}

/**
 * Whether this account may only work on its own visits.
 *
 * Four places in `visit.service` asked this as `user.activeRole === 'sales'`, which is the bug
 * this file already describes one paragraph up, in the places it had not been fixed yet. The
 * role switcher is a VIEW, not a grant, so a manager or closer who had switched their view to
 * "sales" was forced to create plans for themselves, saw only their own in the list, and was
 * refused the report of a visit that was not theirs. The owner asked for the opposite: a manager
 * or a closer may bring in somebody from another team to do a visit report.
 *
 * So the question is asked of the PERMANENT role, and answered by the roles that read and write
 * every plan — manager, super_admin and admin (closer left the list on 2026-12-10). "Self" is
 * widened only by leading a team: see `ledEmployeeIds`.
 */
export function isSelfScoped(actor: VisitActor): boolean {
  return !isVisitManager(actor.role);
}

/** The plan's own owner. `employeeId` is nullable on both sides, so both must be present. */
export function ownsPlan(actor: VisitActor, plan: PlanForAccess): boolean {
  return !!actor.employeeId && plan.employeeId === actor.employeeId;
}

/** A plan of somebody on a team this person leads. */
export function ledPlan(actor: VisitActor, plan: PlanForAccess): boolean {
  return !!plan.employeeId && (actor.ledEmployeeIds ?? []).includes(plan.employeeId);
}

/** Recorded as having attended. `?? []` so a caller that selects the plan differently cannot crash. */
export function attendedPlan(actor: VisitActor, plan: PlanForAccess): boolean {
  return !!actor.employeeId && (plan.attendees ?? []).some((a) => a.employeeId === actor.employeeId);
}

export type PlanAccess = {
  read: boolean;
  write: boolean;
  /** Why not, in words a person can act on. Null when the request is allowed. */
  refusal: string | null;
};

/**
 * The single answer. `getPlan` and the attachments panel both ask this, so they cannot drift again
 * — a test that merely compared two conditions would stay green while someone edited one of them.
 */
export function planAccess(actor: VisitActor, plan: PlanForAccess): PlanAccess {
  if (isExternalRole(actor.role)) {
    return { read: false, write: false, refusal: 'Visits are not available to agency accounts.' };
  }
  if (isVisitManager(actor.role)) return { read: true, write: true, refusal: null };
  if (ownsPlan(actor, plan)) return { read: true, write: true, refusal: null };
  if (ledPlan(actor, plan)) return { read: true, write: true, refusal: null };
  if (attendedPlan(actor, plan)) {
    return {
      read: true,
      write: false,
      refusal: 'You attended this visit, so you can see its files but not change them',
    };
  }
  return { read: false, write: false, refusal: 'This is not your plan' };
}

/** Throwing form for a reader — used by `getPlan` and by the attachments list and download. */
export function assertPlanRead(actor: VisitActor, plan: PlanForAccess): void {
  const access = planAccess(actor, plan);
  if (!access.read) throw new ForbiddenException(access.refusal ?? 'This is not your plan');
}
