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
const EMPLOYEE_TTL_MS = 60_000;

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  /** userId -> the employee id (or null for "looked, found none"), with the time it was read. */
  private readonly employeeCache = new Map<string, { id: string | null; at: number }>();

  constructor(config: ConfigService, private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('JWT_ACCESS_SECRET', 'change-me-access-secret'),
    });
  }

  /** Never throws: a failure is reported as "no employee", which is what callers already handle. */
  private async employeeIdFor(userId: string, now = Date.now()): Promise<string | undefined> {
    const hit = this.employeeCache.get(userId);
    if (hit && now - hit.at < EMPLOYEE_TTL_MS) return hit.id ?? undefined;
    try {
      const emp = await this.prisma.employee.findFirst({
        where: { userId }, select: { id: true },
      });
      this.employeeCache.set(userId, { id: emp?.id ?? null, at: now });
      return emp?.id ?? undefined;
    } catch {
      // Do not cache a failure: the next request should try again rather than be told "none"
      // for a whole minute because one query timed out.
      return undefined;
    }
  }

  async validate(payload: JwtPayload) {
    return {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload.role,
      activeRole: payload.activeRole ?? payload.role,
      additionalRoles: payload.additionalRoles ?? [],
      deptCode: payload.deptCode,
      // The field twenty callers already read, finally populated.
      employeeId: await this.employeeIdFor(payload.sub),
      isImpersonated: payload.isImpersonated ?? false,
      impersonatorId: payload.impersonatorId,
      impersonatorName: payload.impersonatorName,
    };
  }
}
