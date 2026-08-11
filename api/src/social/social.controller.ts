import {
  Body, Controller, Delete, Get, Param, Post, Put, Query, Req, Res,
  UploadedFile, UseInterceptors, BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request, Response } from 'express';
import { CurrentUser, Roles, Public } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { StorageService } from '../storage/storage.service';
import { SocialAccountService } from './social-account.service';
import { SocialPostService } from './social-post.service';
import { SocialAiService } from './social-ai.service';
import { SocialAnalyticsService } from './social-analytics.service';
import { ProviderFactory } from './providers/provider.factory';
import { Platform, PLATFORMS } from './providers/social-provider.interface';

// All routes under /api/social. Global JwtAuthGuard protects everything except @Public() (OAuth callback).
// Write/manage actions are gated with @Roles(...) reusing Agency Care roles (no new permission system).
@Controller('social')
export class SocialController {
  constructor(
    private accounts: SocialAccountService,
    private posts: SocialPostService,
    private ai: SocialAiService,
    private analytics: SocialAnalyticsService,
    private providers: ProviderFactory,
    private storage: StorageService,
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
  @Roles('manager', 'super_admin', 'admin', 'marketing', 'staff')
  seedMock(@Query('platform') platform: string, @CurrentUser() user: RequestUser) {
    return this.accounts.seedMock(platform, user.id);
  }

  @Post('accounts/:id/test')
  @Roles('manager', 'super_admin', 'admin', 'marketing', 'staff')
  test(@Param('id') id: string) { return this.accounts.testConnection(id); }

  @Delete('accounts/:id')
  @Roles('manager', 'super_admin', 'admin', 'marketing')
  disconnect(@Param('id') id: string, @CurrentUser() user: RequestUser) { return this.accounts.disconnect(id, user.id); }

  // ── OAuth ──
  @Get('oauth/:platform/connect')
  @Roles('manager', 'super_admin', 'admin', 'marketing', 'staff')
  connect(@Param('platform') platform: string, @Req() req: Request, @CurrentUser() user: RequestUser) {
    return this.accounts.startConnect(platform, user.id, this.callbackUri(req, platform));
  }

  @Public()
  @Get('oauth/:platform/callback')
  async callback(@Param('platform') platform: string, @Query('code') code: string, @Query('state') state: string, @Req() req: Request, @Res() res: Response) {
    try {
      if (!code || !state) throw new BadRequestException('Missing code/state');
      await this.accounts.completeCallback(platform, code, state, this.callbackUri(req, platform));
      return res.redirect(`${this.base(req)}/social/accounts?connected=${platform}`);
    } catch (e) {
      return res.redirect(`${this.base(req)}/social/accounts?error=${encodeURIComponent((e as Error)?.message ?? 'connect_failed')}`);
    }
  }

  // ── Media ──
  @Post('media/upload')
  @Roles('manager', 'super_admin', 'admin', 'marketing', 'staff')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 200 * 1024 * 1024 } }))
  async upload(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('A file is required.');
    const kind = file.mimetype.startsWith('video/') ? 'video' : 'image';
    const url = await this.storage.save({ buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype }, 'social');
    return { url, mime: file.mimetype, kind, name: file.originalname, size: file.size };
  }

  // ── Posts ──
  @Get('posts')
  list(@Query('platform') platform?: string, @Query('status') status?: string, @Query('accountId') accountId?: string, @Query('q') q?: string) {
    return this.posts.list({ platform, status, accountId, q });
  }

  @Get('posts/:id')
  getPost(@Param('id') id: string) { return this.posts.get(id); }

  @Post('posts')
  @Roles('manager', 'super_admin', 'admin', 'marketing', 'staff')
  create(@Body() body: any, @CurrentUser() user: RequestUser) { return this.posts.create(body ?? {}, user.id); }

  @Put('posts/:id')
  @Roles('manager', 'super_admin', 'admin', 'marketing', 'staff')
  update(@Param('id') id: string, @Body() body: any, @CurrentUser() user: RequestUser) { return this.posts.update(id, body ?? {}, user.id); }

  @Delete('posts/:id')
  @Roles('manager', 'super_admin', 'admin', 'marketing')
  remove(@Param('id') id: string, @CurrentUser() user: RequestUser) { return this.posts.remove(id, user.id); }

  @Post('posts/:id/publish')
  @Roles('manager', 'super_admin', 'admin', 'marketing')
  publish(@Param('id') id: string, @CurrentUser() user: RequestUser) { return this.posts.publish(id, user.id); }

  @Post('posts/:id/schedule')
  @Roles('manager', 'super_admin', 'admin', 'marketing')
  schedule(@Param('id') id: string, @Body() body: { at: string; timezone?: string }, @CurrentUser() user: RequestUser) {
    if (!body?.at) throw new BadRequestException('at (ISO datetime) is required.');
    return this.posts.schedule(id, body.at, body.timezone, user.id);
  }

  @Post('posts/:id/cancel')
  @Roles('manager', 'super_admin', 'admin', 'marketing')
  cancel(@Param('id') id: string, @CurrentUser() user: RequestUser) { return this.posts.cancel(id, user.id); }

  @Post('posts/:id/retry')
  @Roles('manager', 'super_admin', 'admin', 'marketing')
  retry(@Param('id') id: string, @CurrentUser() user: RequestUser) { return this.posts.retryFailed(id, user.id); }

  // ── AI ──
  @Post('ai/assist')
  @Roles('manager', 'super_admin', 'admin', 'marketing', 'staff')
  async assist(@Body() body: { action: any; text: string; context?: any; targetLang?: string }) {
    const out = await this.ai.assist(body.action, body.text ?? '', body.context, body.targetLang);
    return { text: out, enabled: this.ai.isEnabled() };
  }

  @Post('ai/adapt')
  @Roles('manager', 'super_admin', 'admin', 'marketing', 'staff')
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
  @Roles('manager', 'super_admin', 'admin', 'marketing', 'staff')
  refreshAnalytics(@Param('id') id: string) { return this.analytics.refreshForPost(id); }
}
