/**
 * Minting a single sign-on token for CTN Booking.
 *
 * An Agency Care user opens CTN for an agency and arrives with a short-lived
 * RS256 JWS that CTN's /api/v1/sso/exchange verifies against our public key.
 * RS256, not a shared secret: CTN then holds nothing that could mint a token, so
 * a compromise on that side cannot forge an identity here.
 *
 * The token is deliberately short-lived and single-use — CTN enforces a `jti`
 * replay guard and a 5-minute maximum age — so it is only ever a hand-off, never
 * a credential to store.
 */

import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { IntegrationConfig } from './integration.config';
import { toCtnRole } from './ctn-mapping';
import type { UserRole } from '@prisma/client';

/** Well within CTN's 5-minute ceiling; long enough to survive the redirect. */
const TOKEN_TTL_SEC = 120;

export interface CtnSsoUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

@Injectable()
export class CtnSsoService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: IntegrationConfig,
  ) {}

  /**
   * Issues a hand-off token for `user` to open the agency identified by
   * `agencyCode` (Agency Care's code, which CTN keys on).
   */
  async issue(user: CtnSsoUser, agencyCode: string, agencyName?: string): Promise<{ token: string; url: string }> {
    if (!this.config.ssoConfigured) {
      throw new ServiceUnavailableException('CTN single sign-on is not configured');
    }
    const code = (agencyCode || '').trim();
    if (!code) throw new BadRequestException('agencyCode is required');

    const token = await this.jwt.signAsync(
      {
        sub: user.id,
        agency_id: code,
        agency_name: agencyName,
        role: toCtnRole(user.role),
        email: user.email,
        name: user.name,
      },
      {
        // jsonwebtoken sets iat/exp/iss/aud/jti from these; the header alg is
        // RS256 because a private key is supplied.
        algorithm: 'RS256',
        privateKey: this.config.ctnSsoPrivateKey,
        issuer: this.config.ctnSsoIssuer,
        audience: this.config.ctnSsoAudience,
        expiresIn: TOKEN_TTL_SEC,
        jwtid: randomUUID(),
      },
    );

    // CTN exchanges the token at /api/v1/sso/exchange and then redirects; the
    // client posts the token there rather than putting it in a URL, so it does
    // not land in a browser history or a referrer header.
    return { token, url: `${this.config.ctnAppUrl}/sso?exchange=1` };
  }
}
