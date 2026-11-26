import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { CurrentUser, Roles } from '../../auth/guards';
import type { RequestUser } from '../../common/current-user.decorator';
import { MetaConnectionService } from './meta-connection.service';

/**
 * Settings → Integrations → Meta (owner, 2026-11-26). Marketing and managers see the state and the
 * asset list; administrators paste the token, choose the assets and disconnect.
 */
@Controller('integrations/meta')
export class MetaController {
  constructor(private readonly meta: MetaConnectionService) {}

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Get('status')
  status() {
    return this.meta.status();
  }

  /** The token arrives once, in the body, over HTTPS; it is never sent back. */
  @Roles('admin', 'super_admin')
  @Put('token')
  saveToken(@CurrentUser() user: RequestUser, @Body() body: { token?: unknown }) {
    return this.meta.saveToken(user.id, body?.token);
  }

  @Roles('admin', 'super_admin', 'manager')
  @Post('test')
  test() {
    return this.meta.test();
  }

  @Roles('admin', 'super_admin')
  @Post('discover')
  discover(@CurrentUser() user: RequestUser) {
    return this.meta.discover(user.id);
  }

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Get('assets')
  assets() {
    return this.meta.assets();
  }

  @Roles('admin', 'super_admin')
  @Patch('assets/:id')
  updateAsset(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { enabled?: unknown; label?: unknown }) {
    return this.meta.updateAsset(user.id, id, body);
  }

  @Roles('admin', 'super_admin')
  @Delete('connection')
  disconnect(@CurrentUser() user: RequestUser) {
    return this.meta.disconnect(user.id);
  }
}
