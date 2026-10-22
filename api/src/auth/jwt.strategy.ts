import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface JwtPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
  activeRole: UserRole;
  additionalRoles: string[];
  deptCode?: string; // รหัสแผนก — ใช้ให้สิทธิ์ที่เคยผูกกับ role hr/marketing
  // impersonation fields (only present in impersonation tokens)
  isImpersonated?: boolean;
  impersonatorId?: string;
  impersonatorName?: string;
}

/**
 * `employeeId` was declared on the request user and never put there (2026-10-10).
 *
 * Found from a screenshot: a salesperson looking at her own completed visit, with "This is not your
 * plan" under the files panel. The page had opened; only the panel refused. Both ask the same rule
 * since #93, so they could only disagree about the ACTOR — and they did:
 *
 *   visit.service.visitActor   user.employeeId, ELSE a lookup by userId
 *   attachments.actorOf        user.employeeId
 *
 * `validate()` below never returned `employeeId`, and it is not in `JwtPayload` either, so
 * `req.user.employeeId` was `undefined` on every request for every user. The page worked because
 * its fallback hit the database; the panel had no fallback, so `ownsPlan` and `attendedPlan` were
 * false for everybody and every non-manager was refused every file, on every plan. The production
 * logs show exactly that: 20 different plans refused in three hours, each from its own page.
 *
 * It is not only the files panel. The field is read in more than twenty places — KPI, leave
 * cancellation, LINE binding ("Employee record not found"), deal visibility, document scoping —
 * and each was silently taking the branch meant for a user with no employee record. One of those
 * is a widening rather than a refusal: `docs.controller` only narrows to `employeeId` when the
 * field is set, so a salesperson was never narrowed.
 *
 * So the fix belongs here, where the lie starts, rather than in the twenty readers.
 *
 * ── Why a lookup and not a claim in the token ─────────────────────────────────
 *
 * Putting it in the JWT would be cheaper, but it would reach nobody already signed in until they
 * signed in again, and it would go stale the moment somebody's employee link changed. A lookup is
 * always right. It is cached because this service runs a single instance against a small database
 * (f1-micro, a one-connection pool), so an uncached query on every authenticated request is a real
 * cost; one per user per minute is not.
 *
 * ── It can only improve on today ──────────────────────────────────────────────
 *
 * Every failure path returns `undefined`, which is exactly what the field held before. A database
 * that is slow or down therefore degrades to the current behaviour instead of refusing to
 * authenticate anyone, which would turn a wrong branch into an outage.
 */
/**
 * ── The role is read the same way, and for the same reason (owner, 2026-10-22) ────────────────
 *
 * "k.win should see all staff and sees only his own data." His account is `admin` in the database,
 * and was already `admin` before anything in this session changed — the repair that looks for an
 * impossible `active_role` found nothing to fix.
 *
 * What `validate()` did with the role is what it used to do with `employeeId`: take it from the
 * token. A token carries the role the account had WHEN IT WAS ISSUED. Change somebody's role and
 * nothing happens to them until their token is replaced — they keep the old one for as long as the
 * session lives, while every screen and every list goes on deciding from it. The database says
 * admin; the request says whatever they were when they signed in.
 *
 * `refresh()` does re-read from the database, so this corrects itself eventually. "Eventually" is
 * not an answer to somebody who was promoted and cannot see their team, and nothing on any screen
 * says that signing out would fix it.
 *
 * So the role is now read like the employee id: one lookup per user per minute, falling back to
 * the token when the database cannot answer — which leaves that case exactly as it is today.
 */
const EMPLOYEE_TTL_MS = 60_000;

interface CachedIdentity {
  employeeId: string | null;
  role: UserRole | null;
  activeRole: UserRole | null;
  additionalRoles: string[] | null;
  at: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  /** userId -> who they currently are, with the time it was read. */
  private readonly employeeCache = new Map<string, CachedIdentity>();

  constructor(config: ConfigService, private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('JWT_ACCESS_SECRET', 'change-me-access-secret'),
    });
  }

  /**
   * Never throws. A failure returns nulls, and every caller below falls back to the token — which
   * is exactly what this request would have used before, so a slow or unreachable database
   * degrades to today's behaviour instead of refusing to authenticate anybody.
   */
  private async identityFor(userId: string, now = Date.now()): Promise<CachedIdentity> {
    const hit = this.employeeCache.get(userId);
    if (hit && now - hit.at < EMPLOYEE_TTL_MS) return hit;
    const miss: CachedIdentity = { employeeId: null, role: null, activeRole: null, additionalRoles: null, at: now };

    /**
     * Each lookup is sealed separately. Running them in one `try` meant that when the first threw,
     * the second was already an un-awaited promise — an unhandled rejection, which on this runtime
     * takes the whole worker down rather than falling back to the token.
     */
    let failed = false;
    const seal = async <T>(run: () => Promise<T | null>): Promise<T | null> => {
      try { return await run(); } catch { failed = true; return null; }
    };

    const [emp, user] = await Promise.all([
      seal(() => this.prisma.employee.findFirst({ where: { userId }, select: { id: true } })),
      seal(() => this.prisma.user.findUnique({
        where: { id: userId },
        select: { role: true, activeRole: true, additionalRoles: true },
      })),
    ]);

    const fresh: CachedIdentity = {
      employeeId: emp?.id ?? null,
      role: user?.role ?? null,
      activeRole: user?.activeRole ?? null,
      additionalRoles: user?.additionalRoles ?? null,
      at: now,
    };
    // Do not cache a failure: the next request should try again rather than be told "none"
    // for a whole minute because one query timed out.
    if (failed) return { ...fresh, at: miss.at };
    this.employeeCache.set(userId, fresh);
    return fresh;
  }

  async validate(payload: JwtPayload) {
    const now = await this.identityFor(payload.sub);
    /**
     * An impersonation token says who the administrator chose to be seen as; that belongs to the
     * token and must not be overwritten by the impersonated account's own current role.
     */
    const live = !payload.isImpersonated;
    return {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role: (live && now.role) || payload.role,
      activeRole: (live && now.activeRole) || payload.activeRole || payload.role,
      additionalRoles: (live && now.additionalRoles) || payload.additionalRoles || [],
      deptCode: payload.deptCode,
      // The field twenty callers already read, finally populated.
      employeeId: now.employeeId ?? undefined,
      isImpersonated: payload.isImpersonated ?? false,
      impersonatorId: payload.impersonatorId,
      impersonatorName: payload.impersonatorName,
    };
  }
}
