import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { LineAccountService } from './line-account.service';

type Json = Record<string, unknown>;

/**
 * Settings → Integrations → LINE accounts (owner, 2026-12-10): the LINE official accounts whose chats
 * come into the Unified Inbox. Managers and administrators. The secret and the token arrive in a body,
 * over HTTPS, and are never sent back.
 */
@Roles('manager', 'admin', 'super_admin')
@Controller('integrations/line-accounts')
export class LineAccountController {
  constructor(private readonly accounts: LineAccountService) {}

  @Get()
  overview() { return this.accounts.overview(); }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: Json) { return this.accounts.create(user.id, body); }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Json) { return this.accounts.update(user.id, id, body); }

  @Post(':id/check')
  check(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.accounts.check(user.id, id); }

  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.accounts.remove(user.id, id); }
}
