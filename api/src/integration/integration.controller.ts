/**
 * The CTN Booking integration surface.
 *
 *   POST /api/integration/ctn/sso        authenticated — mint an SSO hand-off
 *   POST /api/integration/ctn/webhooks   public, signature-verified — inbound
 *   GET  /api/integration/ctn/status     authenticated — what is wired
 *
 * The webhook route is `@Public` because CTN authenticates with a signature, not
 * a session; the signature is verified here before anything is applied.
 */

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { Public, CurrentUser } from '../auth/guards';
import { IntegrationConfig } from './integration.config';
import { CtnSsoService, type CtnSsoUser } from './ctn-sso.service';
import { CtnInboundService } from './ctn-inbound.service';
import { verifyBody, SIGNATURE_HEADER, TIMESTAMP_HEADER } from './webhook-signature';

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

@Controller('integration/ctn')
export class IntegrationController {
  constructor(
    private readonly config: IntegrationConfig,
    private readonly sso: CtnSsoService,
    private readonly inbound: CtnInboundService,
  ) {}

  /** What is actually wired, for an operator checking the connection. */
  @Get('status')
  status() {
    return {
      outbound: this.config.outboundConfigured,
      inbound: this.config.inboundConfigured,
      sso: this.config.ssoConfigured,
      ctnAppUrl: this.config.ctnAppUrl,
    };
  }

  /**
   * Mints a short-lived SSO token for the signed-in user to open an agency in
   * CTN. The caller is a signed-in Agency Care user; the target agency is named
   * by its code.
   */
  @Post('sso')
  async ssoHandoff(
    @CurrentUser() user: CtnSsoUser,
    @Body() body: { agencyCode?: string; agencyName?: string },
  ) {
    const agencyCode = (body?.agencyCode || '').trim();
    if (!agencyCode) throw new BadRequestException('agencyCode is required');
    return this.sso.issue(user, agencyCode, body?.agencyName);
  }

  /**
   * Receives a signed webhook from CTN.
   *
   * The signature is verified over the exact bytes received — `rawBody`, captured
   * by the JSON parser in main.ts — so a re-serialisation cannot change what was
   * signed. An unverifiable delivery is refused before any handler runs.
   */
  @Public()
  @Post('webhooks')
  @HttpCode(200)
  async webhook(@Req() req: RawBodyRequest, @Body() body: unknown) {
    if (!this.config.inboundConfigured) {
      throw new UnauthorizedException('CTN webhooks are not configured');
    }

    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(body ?? {});
    const verification = verifyBody({
      secret: this.config.ctnWebhookSecret,
      rawBody,
      signatureHeader: (req.headers[SIGNATURE_HEADER] as string) ?? '',
      timestampHeader: (req.headers[TIMESTAMP_HEADER] as string) ?? '',
    });
    if (verification.ok !== true) {
      throw new UnauthorizedException('invalid_signature');
    }

    const result = await this.inbound.apply((body ?? {}) as never);
    return { status: result.outcome };
  }
}
