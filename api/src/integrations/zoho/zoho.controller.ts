import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Logger, Param, Post, Query, Req, Res, UseInterceptors } from '@nestjs/common';
import { NoFilesInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, Public, Roles } from '../../auth/guards';
import { describeError } from '../../common/swallow';
import { parseWebhook, readWebhookBody, secretFrom, secretMatches } from './zoho-webhook.rules';
import type { RequestUser } from '../../common/current-user.decorator';
import { can } from '../../common/role-access';
import { ZohoService } from './zoho.service';
import { ZohoImportService } from './zoho-import.service';
import { ZohoSyncService } from './zoho-sync.service';

/**
 * Settings → Integrations → Zoho CRM (owner, 2026-11-26). Connecting and disconnecting are for
 * administrators; managers may see the state and run the read-only test.
 */
@Controller('integrations/zoho')
export class ZohoController {
  private readonly logger = new Logger(ZohoController.name);

  constructor(
    private readonly zoho: ZohoService,
    private readonly importer: ZohoImportService,
    private readonly sync: ZohoSyncService,
  ) {}

  private base(req: Request): string {
    return (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  }
  /** Registered in Zoho API Console exactly as this; Zoho refuses any other. */
  private callbackUri(req: Request): string {
    return `${this.base(req)}/api/integrations/zoho/callback`;
  }

  @Roles('admin', 'super_admin', 'manager')
  @Get('status')
  status() {
    return this.zoho.status();
  }

  @Roles('admin', 'super_admin')
  @Get('connect')
  connect(@Req() req: Request, @CurrentUser() user: RequestUser) {
    return this.zoho.startConnect(user.id, this.callbackUri(req));
  }

  /** Zoho's redirect. Public: the browser arrives from Zoho; the one-time state proves who started it. */
  @Public()
  @Get('callback')
  async callback(
    @Query('code') code: string, @Query('state') state: string, @Query('accounts-server') accountsServer: string,
    @Query('error') error: string, @Req() req: Request, @Res() res: Response,
  ) {
    const back = `${this.base(req)}/settings/integrations/zoho`;
    try {
      if (error) throw new BadRequestException(`Zoho: ${error}`);
      if (!code || !state) throw new BadRequestException('Missing code or state');
      await this.zoho.completeCallback(code, state, accountsServer, this.callbackUri(req));
      return res.redirect(`${back}?connected=1`);
    } catch (e) {
      return res.redirect(`${back}?error=${encodeURIComponent((e as Error)?.message ?? 'connect_failed')}`);
    }
  }

  /**
   * Zoho's webhook (owner, 2026-12-03): a Workflow Rule on Leads (or Contacts) calls this when a
   * record is created or edited, so the lead arrives in seconds instead of within 30 minutes.
   *
   * Public - Zoho has no Agency Care login - so it proves itself with ZOHO_WEBHOOK_SECRET, in the
   * `X-Webhook-Secret` header or a `secret` body parameter. Unset: closed (503). The body names the
   * record (`id`, optional `module`) and nothing else is used: the record is read from Zoho again.
   * Every outcome but a failure answers 200, so Zoho's webhook log shows only what really broke.
   *
   * The body may be form-data, form-encoded or JSON, whatever Zoho labels it (see readWebhookBody).
   */
  @UseInterceptors(NoFilesInterceptor({ limits: { fields: 20, parts: 20, fieldSize: 4096 } }))
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 120 } })
  @Post('webhook')
  async webhook(@Req() req: Request, @Res() res: Response) {
    const secret = process.env.ZOHO_WEBHOOK_SECRET?.trim();
    if (!secret) return res.status(503).json({ ok: false, message: 'ZOHO_WEBHOOK_SECRET is not configured' });
    const body = readWebhookBody(req.body);
    const given = secretFrom(req.headers as Record<string, unknown>, body);
    if (!secretMatches(given, secret)) {
      // which of the two, and how the body was labelled: what setting up the Zoho side needs to know
      const type = String(req.headers['content-type'] ?? 'no content type').split(';')[0].replace(/[^\w/+.\- ]/g, '').slice(0, 60);
      this.logger.warn(`Zoho webhook: ${given ? 'wrong' : 'missing'} secret from ${req.ip} (${type})`);
      return res.status(401).json({ ok: false, message: 'Invalid secret' });
    }
    const target = parseWebhook(body);
    if ('error' in target) return res.status(400).json({ ok: false, message: target.error });
    try {
      const outcome = await this.sync.fromWebhook(target);
      return res.status(200).json({ ok: true, ...outcome });
    } catch (e) {
      this.logger.error(`Zoho webhook ${target.module}:${target.id} failed: ${describeError(e, 300)}`);
      return res.status(500).json({ ok: false, status: 'failed', message: 'Processing failed - the 30-minute sync will read it again' });
    }
  }

  @Roles('admin', 'super_admin', 'manager')
  @Post('test')
  test(@CurrentUser() user: RequestUser) {
    return this.zoho.test(user.id);
  }

  /** Stage 1 of the import plan: reads Zoho and Agency Care, writes no customer. Counts only. */
  @Roles('admin', 'super_admin', 'manager')
  @Post('dry-run')
  dryRun(@CurrentUser() user: RequestUser) {
    return this.importer.dryRun(user.id);
  }

  @Roles('admin', 'super_admin', 'manager')
  @Get('dry-run/latest')
  latestDryRun() {
    return this.importer.latest();
  }

  /**
   * Stage 2 — the import. Writes customers, so administrators only, and only with an explicit
   * `confirm: true`; `limit` is how many records this run takes (the plan: 50 first, then the rest).
   */
  @Roles('admin', 'super_admin')
  @Post('import')
  runImport(@CurrentUser() user: RequestUser, @Body() body: { limit?: number; confirm?: boolean }) {
    if (body?.confirm !== true) throw new BadRequestException('Send confirm: true to import');
    return this.importer.runImport(user.id, Number(body?.limit ?? 50));
  }

  /** One-off repair of the Zoho owner names (see the service); idempotent. */
  @Roles('admin', 'super_admin')
  @Post('import/repair-owner-names')
  repairOwnerNames(@CurrentUser() user: RequestUser) {
    return this.importer.repairOwnerNames(user.id);
  }

  @Roles('admin', 'super_admin')
  @Post('import/:batchId/undo')
  undoImport(@CurrentUser() user: RequestUser, @Param('batchId') batchId: string) {
    return this.importer.undoImport(user.id, batchId);
  }

  /** The review cases, Zoho beside the matching customers (managers and admins see every customer). */
  @Roles('admin', 'super_admin', 'manager')
  @Get('review')
  reviewList() {
    return this.importer.reviewList();
  }

  @Roles('admin', 'super_admin', 'manager')
  @Post('review/:zohoId')
  reviewDecide(@CurrentUser() user: RequestUser, @Param('zohoId') zohoId: string, @Body() body: { action?: string; customerId?: string }) {
    return this.importer.reviewDecide(user.id, zohoId, body);
  }

  @Roles('admin', 'super_admin', 'manager')
  @Get('import/batches')
  importBatches() {
    return this.importer.importBatches();
  }

  // ─── stages 3 and 4 (2026-11-27) ───

  /**
   * RolesGuard lets every manager past any @Roles list, so an administrators-only action says so
   * itself (security review, 2026-11-27): these three write customers or start a large read.
   */
  private adminOnly(user: RequestUser) {
    if (!can(user, ['admin', 'super_admin'])) throw new ForbiddenException('This is for an administrator');
  }

  /** The sync's switch, where it got to, and how much history is held. */
  @Roles('admin', 'super_admin', 'manager')
  @Get('sync')
  syncState() {
    return this.sync.state();
  }

  /** Stage 3's first read of every Zoho activity, in the background. Writes no customer. */
  @Roles('admin', 'super_admin')
  @Post('history/load')
  loadHistory(@CurrentUser() user: RequestUser, @Body() body: { confirm?: boolean }) {
    this.adminOnly(user);
    if (body?.confirm !== true) throw new BadRequestException('Send confirm: true to load the history');
    return this.sync.loadHistory(user.id);
  }

  /** The city, country and first web page of the leads already here; writes their Zoho records only. */
  @Roles('admin', 'super_admin')
  @Post('places/fill')
  fillPlaces(@CurrentUser() user: RequestUser, @Body() body: { confirm?: boolean }) {
    this.adminOnly(user);
    if (body?.confirm !== true) throw new BadRequestException('Send confirm: true to fill the existing leads');
    return this.sync.fillPlaces(user.id);
  }

  /** Stage 4's switch. Writes customers every 30 minutes once on, so administrators only. */
  @Roles('admin', 'super_admin')
  @Post('sync/enabled')
  setSyncEnabled(@CurrentUser() user: RequestUser, @Body() body: { enabled?: unknown }) {
    this.adminOnly(user);
    if (typeof body?.enabled !== 'boolean') throw new BadRequestException('enabled must be true or false');
    return this.sync.setEnabled(user.id, body.enabled);
  }

  /** One sync run now, switch on or off — the way to try it once before switching it on. */
  @Roles('admin', 'super_admin')
  @Post('sync/run')
  runSync(@CurrentUser() user: RequestUser, @Body() body: { confirm?: boolean }) {
    this.adminOnly(user);
    if (body?.confirm !== true) throw new BadRequestException('Send confirm: true to run the sync');
    return this.sync.runSync('manual', user.id);
  }

  @Roles('admin', 'super_admin')
  @Delete('connection')
  disconnect(@CurrentUser() user: RequestUser) {
    return this.zoho.disconnect(user.id);
  }
}
