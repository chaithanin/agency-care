import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser, Public, Roles } from '../../auth/guards';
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
