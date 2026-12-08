import { Controller, Get, Headers, HttpCode, Logger, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../../auth/guards';
import { MetaLeadsService } from './meta-leads.service';
import { MetaWhatsAppService } from './meta-whatsapp.service';
import { MetaMessagingService } from './meta-messaging.service';
import { leadgenChanges, signatureValid } from './meta-leads.rules';

/**
 * Meta's webhook for Lead Ads, WhatsApp, and Facebook / Instagram messages (2026-11-26, phase 2). Public, because Meta calls it — so every POST
 * must carry Meta's signature over the exact bytes received, made with the app secret. Without
 * META_APP_SECRET nothing is accepted. Without META_WEBHOOK_VERIFY_TOKEN Meta cannot subscribe it;
 * leads then still arrive by the 15-minute read.
 *
 * Separate from /whatsapp/webhook, which is the staff notification bot.
 */
@Controller('meta')
export class MetaWebhookController {
  private readonly logger = new Logger(MetaWebhookController.name);

  constructor(private readonly leads: MetaLeadsService, private readonly whatsapp?: MetaWhatsAppService, private readonly messages?: MetaMessagingService) {}

  @Public()
  @Get('webhook')
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Res() res: Response,
  ) {
    const want = (process.env.META_WEBHOOK_VERIFY_TOKEN ?? '').trim();
    if (mode === 'subscribe' && want && token === want) return res.status(200).send(String(challenge ?? ''));
    return res.status(403).send('Forbidden');
  }

  @Public()
  @Post('webhook')
  @HttpCode(200)
  receive(@Req() req: Request & { rawBody?: Buffer }, @Headers('x-hub-signature-256') signature: string, @Res() res: Response) {
    if (!signatureValid(req.rawBody, signature, process.env.META_APP_SECRET)) {
      this.logger.warn('Meta webhook refused: signature missing or wrong (or META_APP_SECRET is not set)');
      return res.status(403).send('Forbidden');
    }
    const changes = leadgenChanges(req.body);
    const isWhatsApp = (req.body as { object?: string } | null)?.object === 'whatsapp_business_account';
    // answer Meta at once; it retries a slow endpoint, and the work happens afterwards
    res.status(200).json({ ok: true });
    if (changes.length) {
      setImmediate(() => this.leads.fromWebhook(changes).catch((e) => this.logger.error(`Meta webhook: ${(e as Error).message}`)));
    }
    if (isWhatsApp && this.whatsapp) {
      const body = req.body;
      setImmediate(() => this.whatsapp!.fromWebhook(body).catch((e) => this.logger.error(`Meta webhook (WhatsApp): ${(e as Error).message}`)));
    } else if (this.messages) {
      // Facebook and Instagram messages (Unified Inbox, 2026-12-08); a body with none is ignored there
      const body = req.body;
      setImmediate(() => this.messages!.fromWebhook(body).catch((e) => this.logger.error(`Meta webhook (messages): ${(e as Error).message}`)));
    }
    return undefined;
  }
}
