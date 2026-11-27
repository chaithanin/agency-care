import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { SOCIAL_CENTER_ROLES } from './social-center.rules';
import { SocialAccountsService } from './social-accounts.service';

/**
 * Social Media Management Center (owner, 2026-11-27). Marketing and managers reach it; what each
 * may DO (manage accounts, approve, publish for an account) is decided in the services.
 */
@Roles(...SOCIAL_CENTER_ROLES)
@Controller('social-center')
export class SocialCenterController {
  constructor(private readonly accounts: SocialAccountsService) {}

  // ── phase 1: accounts and groups ──
  @Get('accounts')
  list(@Query() q: Record<string, string>) { return this.accounts.list(q); }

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
}
