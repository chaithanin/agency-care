import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser, Roles, ExportOnly } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { SOCIAL_CENTER_ROLES } from './social-center.rules';
import { SocialAccountsService } from './social-accounts.service';
import { SocialPostsService } from './social-posts.service';
import { SocialWorkspaceService } from './social-workspace.service';
import { SocialPlanService } from './social-plan.service';
import { SocialOfficialService } from './social-official.service';
import { Public } from '../auth/guards';
import type { TaskAction } from './social-task.rules';

/**
 * Social Media Management Center (owner, 2026-11-27). Marketing and managers reach it; what each
 * may DO (manage accounts, approve, publish for an account) is decided in the services.
 */
/** Query values as plain strings only: `?status[not]=x` must never reach Prisma as an operator (security review). */
const qs = (q: Record<string, unknown>) => Object.fromEntries(Object.entries(q ?? {}).filter(([, v]) => typeof v === 'string')) as Record<string, string>;

@Roles(...SOCIAL_CENTER_ROLES)
@Controller('social-center')
export class SocialCenterController {
  constructor(
    private readonly accounts: SocialAccountsService,
    private readonly posts: SocialPostsService,
    private readonly work: SocialWorkspaceService,
    private readonly plan: SocialPlanService,
    private readonly official: SocialOfficialService,
  ) {}

  // ── phase 1: accounts and groups ──
  @Get('accounts')
  list(@CurrentUser() me: RequestUser, @Query() q: Record<string, string>) { return this.accounts.list(me, qs(q)); }

  @Get('staff')
  staff() { return this.accounts.staff(); }

  @Post('accounts')
  create(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.accounts.create(me, body); }

  @Post('accounts/bulk')
  bulk(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.accounts.bulk(me, body); }

  @Post('accounts/import')
  importCsv(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.accounts.importCsv(me, body); }

  @Patch('accounts/:id')
  update(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.accounts.update(me, id, body); }

  @Post('accounts/:id/active')
  setActive(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: { active?: boolean }) { return this.accounts.setActive(me, id, body?.active !== false); }

  @Delete('accounts/:id')
  remove(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.accounts.remove(me, id); }

  @Get('groups')
  groups() { return this.accounts.groups(); }

  @Post('groups')
  createGroup(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.accounts.saveGroup(me, null, body); }

  @Patch('groups/:id')
  updateGroup(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.accounts.saveGroup(me, id, body); }

  // ── phase 2: posts, approval, templates, campaigns ──
  @Get('posts')
  listPosts(@CurrentUser() me: RequestUser, @Query() q: Record<string, string>) { return this.posts.list(me, qs(q)); }

  @Post('posts')
  createPost(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.posts.create(me, body); }

  @Post('posts/from-template/:templateId')
  fromTemplate(@CurrentUser() me: RequestUser, @Param('templateId') id: string) { return this.posts.postFromTemplate(me, id); }

  @Get('posts/:id')
  getPost(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.posts.get(me, id); }

  @Patch('posts/:id')
  updatePost(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.posts.update(me, id, body); }

  @Post('posts/:id/duplicate')
  duplicate(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.posts.duplicate(me, id); }

  @Post('posts/:id/submit')
  submit(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.posts.submit(me, id); }

  @Post('posts/:id/decide')
  decide(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.posts.decide(me, id, body); }

  @Post('posts/:id/archive')
  archive(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.posts.archive(me, id); }

  @Post('posts/:id/save-as-template')
  saveAsTemplate(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.posts.templateFromPost(me, id, body); }

  @Get('approvals')
  approvals(@CurrentUser() me: RequestUser) { return this.posts.approvals(me); }

  @Get('templates')
  templates() { return this.posts.templates(); }

  @Post('templates')
  createTemplate(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.posts.saveTemplate(me, null, body); }

  @Patch('templates/:id')
  updateTemplate(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.posts.saveTemplate(me, id, body); }

  @Get('campaigns')
  campaigns() { return this.posts.campaigns(); }

  @Post('campaigns')
  createCampaign(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.posts.saveCampaign(me, null, body); }

  @Patch('campaigns/:id')
  updateCampaign(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.posts.saveCampaign(me, id, body); }

  @Post('media/from-creative/:attachmentId')
  fromCreative(@CurrentUser() me: RequestUser, @Param('attachmentId') id: string) { return this.posts.mediaFromCreative(me, id); }

  // ── phase 3: workspace, guided publishing, history ──
  @Get('approved-posts')
  approvedPosts() { return this.work.approvedPosts(); }

  @Post('batches')
  prepare(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.work.prepare(me, body); }

  @Get('batches')
  batches(@CurrentUser() me: RequestUser) { return this.work.batches(me); }

  @Post('batches/:id/retry')
  retry(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.work.retry(me, id); }

  @ExportOnly()
  @Get('batches/:id/export.xlsx')
  async exportXlsx(@CurrentUser() me: RequestUser, @Param('id') id: string, @Res() res: Response) {
    const f = await this.work.exportXlsx(me, id);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
    res.send(f.buffer);
  }

  @Get('tasks')
  tasks(@CurrentUser() me: RequestUser, @Query() q: Record<string, string>) { return this.work.tasks(me, qs(q)); }

  @Get('tasks/:id')
  task(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.work.task(me, id); }

  @Post('tasks/:id/:action')
  act(@CurrentUser() me: RequestUser, @Param('id') id: string, @Param('action') action: string, @Body() body: Record<string, unknown>) {
    if (!['start', 'confirm', 'fail', 'cancel', 'reopen'].includes(action)) throw new BadRequestException('Unknown step');
    return this.work.act(me, id, action as TaskAction, body ?? {});
  }

  @Get('history')
  history(@CurrentUser() me: RequestUser, @Query() q: Record<string, string>) { return this.work.history(me, qs(q)); }

  // ── phase 4: calendar, schedules, dashboard ──
  @Get('calendar')
  calendar(@CurrentUser() me: RequestUser, @Query() q: Record<string, string>) { return this.plan.calendar(me, qs(q)); }

  @Get('schedules')
  schedules() { return this.plan.schedules(); }

  @Post('schedules')
  createSchedule(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.plan.saveSchedule(me, null, body); }

  @Patch('schedules/:id')
  updateSchedule(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.plan.saveSchedule(me, id, body); }

  @Get('dashboard')
  dashboard(@CurrentUser() me: RequestUser, @Query() q: Record<string, string>) { return this.plan.dashboard(me, qs(q)); }

  // ── phase 5: official publishing to Pages and Instagram professional accounts ──
  @Get('settings')
  settings() { return this.official.settings(); }

  @Post('official/sync')
  syncOfficial(@CurrentUser() me: RequestUser) { return this.official.sync(me); }

  /**
   * The file behind a one-hour signed link, for Meta's servers to fetch (Instagram needs a public
   * image_url). No login: the signature is the key. An EMPTY role list, because the class requires a
   * Marketing role and RolesGuard does not look at @Public.
   */
  @Public()
  @Roles()
  @Get('public-media/:id')
  async publicMedia(@Param('id') id: string, @Query('exp') exp: string, @Query('sig') sig: string, @Res() res: Response) {
    const f = await this.official.publicMedia(id, exp, sig);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.buffer);
  }
}
