import { TOP_TIER_ROLES, RankedPerson } from '../common/approver-rank';
import { ClaimParties, eligibleApprover } from './expenses.rules';

/**
 * Who is on a claim, read from the database for the rank rule (owner, 2026-12-01) - the ONE loader
 * the decision, the buttons, the notification and the linked task all use.
 *
 * A claim stores the claimant as an EMPLOYEE id; the rank rule judges "own claim" by LOGIN. So the
 * claimant is mapped through Employee.userId and that login's User.role + additionalRoles are read.
 * A claimant with no login is nobody's own claim and ranks as outside staff - a decider still has
 * to hold an expense-approving role.
 *
 * Nothing here swallows an error: a claim whose parties cannot be read is not decided, rather than
 * decided without the rule.
 */

type Db = {
  employee: { findMany(args: unknown): Promise<unknown[]> };
  user: { findMany(args: unknown): Promise<unknown[]> };
};

interface ClaimRef { employeeId?: string | null; approverId?: string | null }

/** The parties of many claims in two queries, whatever the number of claims. */
export async function loadClaimParties(db: Db, claims: ClaimRef[]): Promise<(c: ClaimRef) => ClaimParties> {
  const empIds = [...new Set(claims.map((c) => c.employeeId).filter(Boolean) as string[])];
  const emps = (empIds.length
    ? await db.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, userId: true } })
    : []) as { id: string; userId: string | null }[];
  const loginOf = new Map(emps.map((e) => [e.id, e.userId ?? null]));

  const userIds = [...new Set([...emps.map((e) => e.userId), ...claims.map((c) => c.approverId)].filter(Boolean) as string[])];
  const users = (userIds.length
    ? await db.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, role: true, activeRole: true, additionalRoles: true },
    })
    : []) as { id: string; role?: string | null; activeRole?: string | null; additionalRoles?: string[] | null }[];
  const byId = new Map(users.map((u) => [u.id, u]));

  return (c) => {
    const login = c.employeeId ? loginOf.get(c.employeeId) ?? null : null;
    const ru = login ? byId.get(login) : undefined;
    // the requester's roles are the ones they HOLD (role + additional), never the switcher
    const requester: RankedPerson | null = login
      ? { id: login, role: ru?.role ?? null, additionalRoles: ru?.additionalRoles ?? [] }
      : null;
    const nu = c.approverId ? byId.get(c.approverId) : undefined;
    const named = nu
      ? { id: nu.id, role: nu.role ?? null, activeRole: nu.activeRole ?? null, additionalRoles: nu.additionalRoles ?? [] }
      : null;
    return { requester, named };
  };
}

export async function loadParties(db: Db, claim: ClaimRef): Promise<ClaimParties> {
  return (await loadClaimParties(db, [claim]))(claim);
}

export interface PoolPerson extends RankedPerson { id: string; name?: string | null }

/** The top tier, active - the people a claim goes to when nobody (who may decide it) is named. */
export async function loadTopTier(db: Db): Promise<PoolPerson[]> {
  return (await db.user.findMany({
    where: { isActive: true, role: { in: [...TOP_TIER_ROLES] } },
    select: { id: true, name: true, role: true, activeRole: true, additionalRoles: true },
  })) as PoolPerson[];
}

/**
 * The logins a claim waits on - the people told it was sent, and (after the claimant's boss) the
 * people on its task. The named approver alone while they may decide it; otherwise every top-tier
 * person the rank rule lets decide it, by name. Never the sender, never the claimant.
 */
export function claimApprovers(
  e: { approverId?: string | null },
  opts: { pool: PoolPerson[]; parties: ClaimParties; senderId?: string | null },
): string[] {
  const { requester, named } = opts.parties;
  if (e.approverId && named && eligibleApprover(named, requester)) {
    return named.id === opts.senderId ? [] : [named.id];
  }
  return [...opts.pool]
    .filter((p) => eligibleApprover(p, requester) && p.id !== opts.senderId)
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
    .map((p) => p.id);
}
