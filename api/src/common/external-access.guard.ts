import { CanActivate, ExecutionContext, ForbiddenException, Injectable, Logger, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { EXTERNAL_ROLES } from './deal-visibility';

/**
 * Default Deny for EXTERNAL agency accounts (Marketing Materials Requisition, phase P0).
 *
 * ── Why this exists ───────────────────────────────────────────────────────────
 *
 * `internal-only.guard.ts` fences ONE controller and says, correctly, that "safe on one
 * controller" is not "safe on all of them": 91 of 96 controllers carry no check against
 * `agency_user`. That was acceptable while no agency could sign in. It stops being acceptable
 * the day agencies sign in through Booking's SSO to raise material requests, because then every
 * one of those 91 controllers becomes reachable by an outside account.
 *
 * This guard flips the default: an external account is refused EVERYWHERE unless the handler
 * (or its controller) says `@ExternalAllowed()`. A route added next year is closed to outsiders
 * without anyone remembering to close it.
 *
 * It is the owner's decision for this project ("Default Deny สำหรับบัญชีภายนอก") and it is the
 * "sweep the rest" that `internal-only.guard.ts` warned not to do without being asked.
 *
 * ── One-directional, like InternalOnlyGuard ───────────────────────────────────
 *
 * It only ever REFUSES external accounts. It grants nothing and does not look at internal users
 * at all, so it cannot widen anybody's access or narrow an employee's.
 *
 * ── Report-only until told otherwise ──────────────────────────────────────────
 *
 * Switching refusal on blindly could lock out an agency account that legitimately uses a route
 * nobody listed. So the guard starts in REPORT-ONLY mode: it lets the request through and logs
 * `would deny`, once per route. Set EXTERNAL_GUARD_ENFORCE=1 to refuse for real, after reading
 * those logs on staging and production. Turning the variable off restores today's behaviour
 * immediately, without a deploy.
 *
 * The user comes from `JwtStrategy.validate`, which re-reads the role from the database (cached
 * for a minute), so a role changed in the database is honoured without the person signing in again.
 */

export const EXTERNAL_ALLOWED = 'externalAllowed';

/** Marks a route (or a whole controller) as one an external agency account may call. */
export const ExternalAllowed = () => SetMetadata(EXTERNAL_ALLOWED, true);

export type ExternalVerdict = 'internal' | 'allowed' | 'denied';

interface MaybeUser {
  role?: string | null;
  activeRole?: string | null;
}

/** External if EITHER the permanent role or the role being worked as is an external one. */
export function isExternalUser(user?: MaybeUser | null): boolean {
  if (!user) return false;
  return EXTERNAL_ROLES.includes(String(user.role ?? '')) || EXTERNAL_ROLES.includes(String(user.activeRole ?? ''));
}

/** Pure decision, so tests can ask it without a request. */
export function externalVerdict(user: MaybeUser | null | undefined, routeAllowsExternal: boolean): ExternalVerdict {
  if (!isExternalUser(user)) return 'internal';
  return routeAllowsExternal ? 'allowed' : 'denied';
}

export const externalGuardEnforced = (env: NodeJS.ProcessEnv = process.env): boolean =>
  ['1', 'true', 'yes'].includes(String(env.EXTERNAL_GUARD_ENFORCE ?? '').toLowerCase());

/** Most routes are logged once per process; this caps the memory if something generates paths. */
const MAX_LOGGED = 1000;

@Injectable()
export class ExternalAccessGuard implements CanActivate {
  private readonly logger = new Logger('ExternalAccessGuard');
  private readonly reported = new Set<string>();

  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    // No user = a @Public route (login, webhooks, signed media). JwtAuthGuard already decided.
    const user = req?.user;
    if (!user) return true;

    const allowed = !!this.reflector.getAllAndOverride<boolean>(EXTERNAL_ALLOWED, [
      context.getHandler(),
      context.getClass(),
    ]);
    const verdict = externalVerdict(user, allowed);
    if (verdict !== 'denied') return true;

    // The route PATTERN, never the concrete URL: no ids, no query string, nothing personal in logs.
    const route = `${String(req.method ?? '?').toUpperCase()} ${req.route?.path ?? '(unknown route)'}`;
    if (externalGuardEnforced()) {
      throw new ForbiddenException('This section is not available to agency accounts.');
    }
    if (!this.reported.has(route) && this.reported.size < MAX_LOGGED) {
      this.reported.add(route);
      this.logger.warn(`report-only: would deny external account on ${route}`);
    }
    return true;
  }
}
