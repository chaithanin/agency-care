import { ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { JTI_KEEP_AFTER_EXPIRY_SEC, portalEnabled, sameAgencyCode, ssoVerifyConfig, verifySsoTicket } from './booking-sso.rules';

interface LinkedAccount {
  id: string; email: string; name: string; role: string; activeRole: string; additionalRoles: string[] | null;
  isActive: boolean; agencyCode: string | null;
}

/**
 * Exchange Booking's sign-in ticket for a session here (Marketing Materials, phase P2).
 *
 * Off (404, as if the route did not exist) until AGENCY_PORTAL_ENABLED is set. The order of the checks
 * matters:
 *
 *   1. signature, issuer, audience, lifetime        — is it Booking's, and is it fresh?
 *   2. the ticket id is recorded                     — used ONCE: a second exchange of the same ticket
 *                                                     is refused even if every other check would pass
 *   3. the account exists here, linked to Booking, is on, is an agency account
 *   4. its agency here carries the code in the ticket — if Booking changed the code and the sync has
 *                                                     not caught up, nobody gets in on a stale link
 *
 * The ticket id is recorded BEFORE steps 3–4 on purpose: a ticket that fails them is spent too.
 * No account is created from a ticket. Accounts come from the sync, which only links an agency that
 * already exists here.
 *
 * Every refusal to the caller is the same words; the reason goes to the log, with the ticket id and
 * never the ticket.
 */
@Injectable()
export class BookingSsoService {
  private readonly logger = new Logger(BookingSsoService.name);

  constructor(private readonly prisma: PrismaService, private readonly auth: AuthService) {}

  async exchange(ticket: unknown, ip?: string) {
    if (!portalEnabled()) throw new NotFoundException();
    const cfg = ssoVerifyConfig();
    if (!cfg) throw new ServiceUnavailableException('Single sign-on is not configured');

    const verdict = verifySsoTicket(ticket, cfg.publicKeyPem, { expectedKid: cfg.expectedKid });
    if (verdict.ok === false) {
      this.logger.warn(`sso refused: ${verdict.reason}`);
      throw new UnauthorizedException('Invalid or expired sign-in ticket');
    }
    const { claims } = verdict;

    // Used once. The row is the claim: a second insert of the same id writes nothing.
    const fresh = await this.prisma.$executeRaw`
      INSERT INTO "booking_sso_jti" ("jti", "expires_at")
      VALUES (${claims.jti}, ${new Date((claims.exp + JTI_KEEP_AFTER_EXPIRY_SEC) * 1000)})
      ON CONFLICT ("jti") DO NOTHING`;
    if (fresh !== 1) {
      this.logger.warn(`sso refused: ticket ${claims.jti} was already used (account ${claims.sub})`);
      throw new UnauthorizedException('Invalid or expired sign-in ticket');
    }
    // Housekeeping, never a reason to fail a sign-in.
    void this.prisma.$executeRaw`DELETE FROM "booking_sso_jti" WHERE "expires_at" < now() - interval '1 day'`.catch(() => undefined);

    const rows = await this.prisma.$queryRaw<LinkedAccount[]>`
      SELECT u."id", u."email", u."name", u."role"::text AS "role", u."active_role"::text AS "activeRole",
             u."additional_roles" AS "additionalRoles", u."is_active" AS "isActive", a."code" AS "agencyCode"
      FROM "users" u LEFT JOIN "agencies" a ON a."id" = u."agency_id"
      WHERE lower(u."booking_user_id") = lower(${claims.sub})`;
    const account = rows.length === 1 ? rows[0] : null;
    const refuse = (why: string): never => {
      this.logger.warn(`sso refused: ${why} (ticket ${claims.jti}, Booking account ${claims.sub})`);
      throw new ForbiddenException('This account cannot sign in here. Ask your administrator.');
    };
    if (!account) return refuse(rows.length > 1 ? 'more than one account is linked to this Booking account' : 'no account here is linked to this Booking account');
    if (!account.isActive) return refuse('the account is switched off');
    if (account.role !== 'agency_user' || account.activeRole !== 'agency_user') return refuse(`the account is not an agency account (${account.role})`);
    if (!sameAgencyCode(account.agencyCode, claims.agc)) return refuse('the agency code in the ticket does not match the account\'s agency');

    return this.auth.startExternalSession({
      id: account.id, email: account.email, name: account.name,
      role: account.role as UserRole, activeRole: account.activeRole as UserRole, additionalRoles: account.additionalRoles ?? [],
    }, ip);
  }
}
