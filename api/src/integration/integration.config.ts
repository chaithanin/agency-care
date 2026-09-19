/**
 * Configuration for the CTN Booking connection.
 *
 * Every value is optional. With none set, the whole integration is inert: no
 * events are dispatched, SSO handoff refuses, and inbound webhooks are rejected.
 * That is the safe default — the module ships and runs before the connection is
 * turned on, and turning it on is a matter of setting these, not deploying code.
 */

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class IntegrationConfig {
  constructor(private readonly config: ConfigService) {}

  /** CTN's webhook endpoint that receives our agency events. */
  get ctnWebhookUrl(): string {
    return this.config.get<string>('CTN_WEBHOOK_URL', '').trim();
  }

  /** Shared HMAC secret: signs our outbound, verifies CTN's inbound. */
  get ctnWebhookSecret(): string {
    return this.config.get<string>('CTN_WEBHOOK_SECRET', '').trim();
  }

  /** RS256 private key (PEM) that signs SSO handoff tokens for CTN. */
  get ctnSsoPrivateKey(): string {
    // Cloud Run env values arrive with literal \n; restore real newlines.
    return this.config.get<string>('CTN_SSO_PRIVATE_KEY', '').replace(/\\n/g, '\n').trim();
  }

  /** The `iss` claim CTN checks. Must equal CTN's AGENCY_CARE_ISSUER. */
  get ctnSsoIssuer(): string {
    return this.config.get<string>('CTN_SSO_ISSUER', 'https://agency-care.chaithanin.com').trim();
  }

  /** The `aud` claim CTN checks. Must equal CTN's AGENCY_CARE_AUDIENCE. */
  get ctnSsoAudience(): string {
    return this.config.get<string>('CTN_SSO_AUDIENCE', 'ctn-bookingnow').trim();
  }

  /** Where an exchanged SSO session should land in CTN. */
  get ctnAppUrl(): string {
    return this.config.get<string>('CTN_APP_URL', 'https://booking.chaithanin.com').trim();
  }

  get outboundConfigured(): boolean {
    return Boolean(this.ctnWebhookUrl && this.ctnWebhookSecret);
  }

  get inboundConfigured(): boolean {
    return Boolean(this.ctnWebhookSecret);
  }

  get ssoConfigured(): boolean {
    return Boolean(this.ctnSsoPrivateKey);
  }
}
