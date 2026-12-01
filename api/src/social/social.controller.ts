import {
  Body, Controller, Delete, Get, Param, Post, Put, Query, Req, Res,
  UploadedFile, UseInterceptors, BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request, Response } from 'express';
import { CurrentUser, Roles, Public } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { SocialMediaService } from './social-media.service';
import { VIDEO_MAX_MB } from './social-media.rules';
import { SocialAccountService } from './social-account.service';
import { SocialPostService } from './social-post.service';
import { SocialAiService } from './social-ai.service';
import { SocialAnalyticsService } from './social-analytics.service';
import { ProviderFactory } from './providers/provider.factory';
import { Platform, PLATFORMS } from './providers/social-provider.interface';

/** Where an OAuth connection returns to: the page that lists the connections. */
export const SOCIAL_SETTINGS_PAGE = '/settings/integrations/social';
/** Facebook and Instagram come through the company's one Meta connection, not a login per account. */
export const META_VIA_SETTINGS = ['facebook', 'instagram'];
export const META_CONNECT_REFUSAL = 'Facebook Pages and Instagram accounts are connected once for the company on Settings → Meta, not here.';

/**
 * All routes under /api/social. Owner, 2026-11-27 (Social Media Center phase 0): Marketing and
 * managers only - for reading as well as writing. Before this, the reads had no role check (any
 * signed-in account, agency users included, could list the accounts and posts) and the writes
 * accepted `staff`, which sales, closers and HR all imply. One list on the class now covers every
 * route; the OAuth callback stays @Public because Meta, TikTok and X call it, not a person.
 */
export const SOCIAL_ROLES = ['admin', 'super_admin', 'manager', 'marketing'] as const;

@Roles(...SOCIAL_ROLES)
@Controller('social')
export class SocialController {
  constructor(
    private accounts: SocialAccountService,
    private posts: SocialPostService,
    private ai: SocialAiService,
    private analytics: SocialAnalyticsService,
    private providers: ProviderFactory,
    private media: SocialMediaService,
  ) {}

  private base(req: Request): string {
    return process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
  }
  private callbackUri(req: Request, platform: string): string {
    return `${this.base(req)}/api/social/oauth/${platform}/callback`;
  }

  // ── Dashboard ──
  @Get('summary')
  summary() { return this.accounts.summary(); }

  @Get('capabilities')
  capabilities() {
    return { platforms: PLATFORMS, modes: Object.fromEntries(PLATFORMS.map((p) => [p, this.providers.modeOf(p)])), aiEnabled: this.ai.isEnabled() };
  }

  // ── Accounts ──
  @Get('accounts')
  listAccounts(@Query('activeOnly') activeOnly?: string) { return this.accounts.list({ activeOnly: activeOnly === 'true' }); }

  @Post('accounts/seed-mock')
  seedMock(@Query('platform') platform: string, @CurrentUser() user: RequestUser) {
    return this.accounts.seedMock(platform, user.id);
  }

  @Post('accounts/:id/test')
  test(@Param('id') id: string, @CurrentUser() user: RequestUser) { return this.accounts.testConnection(id, user?.id); }

  @Delete('accounts/:id')
  disconnect(@Param('id') id: string, @CurrentUser() user: RequestUser) { return this.accounts.disconnect(id, user.id); }

  // ── OAuth ──
  @Get('oauth/:platform/connect')
  connect(@Param('platform') platform: string, @Req() req: Request, @CurrentUser() user: RequestUser) {
    // Owner, 2026-11-27: ONE source of Meta access for the company - the system user on Settings -> Meta.
    if (META_VIA_SETTINGS.includes(platform)) throw new BadRequestException(META_CONNECT_REFUSAL);
    return this.accounts.startConnect(platform, user.id, this.callbackUri(req, platform));
  }

  @Public()
  // An EMPTY role list on purpose: the class requires a Marketing role, and RolesGuard does not
  // look at @Public - without this the platform's redirect (no user at all) would be refused 403.
  @Roles()
  @Get('oauth/:platform/callback')
  async callback(@Param('platform') platform: string, @Query('code') code: string, @Query('state') state: string, @Req() req: Request, @Res() res: Response) {
    try {
      if (!code || !state) throw new BadRequestException('Missing code/state');
      await this.accounts.completeCallback(platform, code, state, this.callbackUri(req, platform));
      return res.redirect(`${this.base(req)}${SOCIAL_SETTINGS_PAGE}?connected=${platform}`);
    } catch (e) {
      // the page that lists the connections - /social/accounts never existed, so every return landed on a blank route
      return res.redirect(`${this.base(req)}${SOCIAL_SETTINGS_PAGE}?error=${encodeURIComponent((e as Error)?.message ?? 'connect_failed')}`);
    }
  }

  // ── Media ──
  // Private bucket, type from the file's bytes, read back through the route below (phase 0).
  @Post('media/upload')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: VIDEO_MAX_MB * 1024 * 1024 } }))
  upload(@UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: RequestUser) {
    return this.media.upload(file, user.id);
  }

  @Get('media/:id')
  async mediaFile(@Param('id') id: string, @Res() res: Response) {
    const f = await this.media.read(id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.name)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.buffer);
  }

  // ── Posts ──
  @Get('posts')
  list(@Query('platform') platform?: string, @Query('status') status?: string, @Query('accountId') accountId?: string, @Query('q') q?: string) {
    return this.posts.list({ platform, status, accountId, q });
  }

  @Get('posts/:id')
  getPost(@Param('id') id: string) { return this.posts.get(id); }

  @Post('posts')
  create(@Body() body: any, @CurrentUser() user: RequestUser) { return this.posts.create(body ?? {}, user.id); }

  @Put('posts/:id')
  update(@Param('id') id: string, @Body() body: any, @CurrentUser() user: RequestUser) { return this.posts.update(id, body ?? {}, user.id); }

  @Delete('posts/:id')
  remove(@Param('id') id: string, @CurrentUser() user: RequestUser) { return this.posts.remove(id, user.id); }

  @Post('posts/:id/publish')
  publish(@Param('id') id: string, @CurrentUser() user: RequestUser) { return this.posts.publish(id, user.id); }

  @Post('posts/:id/schedule')
  schedule(@Param('id') id: string, @Body() body: { at: string; timezone?: string }, @CurrentUser() user: RequestUser) {
    if (!body?.at) throw new BadRequestException('at (ISO datetime) is required.');
    return this.posts.schedule(id, body.at, body.timezone, user.id);
  }

  @Post('posts/:id/cancel')
  cancel(@Param('id') id: string, @CurrentUser() user: RequestUser) { return this.posts.cancel(id, user.id); }

  @Post('posts/:id/retry')
  retry(@Param('id') id: string, @CurrentUser() user: RequestUser) { return this.posts.retryFailed(id, user.id); }

  // ── AI ──
  @Post('ai/assist')
  async assist(@Body() body: { action: any; text: string; context?: any; targetLang?: string }) {
    const out = await this.ai.assist(body.action, body.text ?? '', body.context, body.targetLang);
    return { text: out, enabled: this.ai.isEnabled() };
  }

  @Post('ai/adapt')
  async adapt(@Body() body: { text: string; platforms: Platform[]; context?: any }) {
    const out = await this.ai.adaptForPlatforms(body.text ?? '', body.platforms ?? [], body.context);
    return { variants: out, enabled: this.ai.isEnabled() };
  }

  // ── Analytics ──
  @Get('analytics')
  overview(@Query('days') days?: string) { return this.analytics.overview(days ? parseInt(days, 10) : 30); }

  @Get('posts/:id/analytics')
  postAnalytics(@Param('id') id: string) { return this.analytics.forPost(id); }

  @Post('posts/:id/analytics/refresh')
  refreshAnalytics(@Param('id') id: string) { return this.analytics.refreshForPost(id); }
}
