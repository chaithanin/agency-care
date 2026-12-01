/**
 * The CTN Booking integration surface.
 *
 *   POST /api/integration/ctn/sso        authenticated — mint an SSO hand-off
 *   POST /api/integration/ctn/webhooks   public, signature-verified — inbound
 *   GET  /api/integration/ctn/status       authenticated — what is wired, and
 *                                          whether anything has given up
 *   GET  /api/integration/ctn/outbox/stuck admin — the events that gave up
 *   POST /api/integration/ctn/outbox/retry admin — queue them again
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
  Optional,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { Public, CurrentUser, Roles } from '../auth/guards';
import { IntegrationConfig } from './integration.config';
import { CtnSsoService, type CtnSsoUser } from './ctn-sso.service';
import { CtnInboundService } from './ctn-inbound.service';
import { CtnOutboxService } from './ctn-outbox.service';
import { AuditService } from '../audit/audit.service';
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
    private readonly outbox: CtnOutboxService,
    // History drawer (owner, 2026-12-01): the operator's Retry is a staff action. Optional for tests.
    @Optional() private readonly audit?: AuditService,
  ) {}

  /**
   * What is actually wired, for an operator checking the connection — and now
   * whether anything has given up trying to reach it. Being configured and
   * being delivered are different questions, and only the first was answered.
   */
  @Get('status')
  async status() {
    return {
      outbound: this.config.outboundConfigured,
      inbound: this.config.inboundConfigured,
      sso: this.config.ssoConfigured,
      ctnAppUrl: this.config.ctnAppUrl,
      queue: await this.outbox.queueSummary(),
    };
  }

  /** The events that gave up. Admin-only: these carry agency ids and raw errors. */
  @Roles('admin', 'manager', 'super_admin')
  @Get('outbox/stuck')
  stuck(@Query('limit') limit?: string) {
    return this.outbox.listStuck(Number(limit) || 100);
  }

  /**
   * Puts stuck events back in the queue.
   *
   * With no ids, all of them. This only moves the queue — the scheduled sweep
   * does the sending, so this cannot deliver anything the configuration would
   * not otherwise allow.
   */
  @Roles('admin', 'manager', 'super_admin')
  @Post('outbox/retry')
  @HttpCode(200)
  async retry(@Body() body: { ids?: string[] }, @CurrentUser() user?: { id?: string }) {
    const res = await this.outbox.retry(Array.isArray(body?.ids) ? body.ids : undefined);
    // Who re-queued what, as counts - the events themselves carry agency ids and raw errors.
    if (user?.id) void this.audit?.log(user.id, 'update', 'ctn_outbox', undefined, { via: 'retry', ...res })?.catch(() => {});
    return res;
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
