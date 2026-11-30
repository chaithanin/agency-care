/**
 * The tag registry's endpoints.
 *
 * Reading is open to any signed-in person: the chips on the leads list, the deal cards and both
 * pickers all need the colours and the vocabulary, and a tag name is not private information.
 * Changing the vocabulary is `admin` — which `RolesGuard` also lets `manager` and `super_admin`
 * through, as it does for every other admin gate in this app.
 */

import { Body, Controller, Delete, Get, HttpCode, Param, Post, Patch, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/guards';
import { TagService } from './tag.service';

interface RequestUser { id: string }

@Controller('tags')
export class TagController {
  constructor(private readonly service: TagService) {}

  /** `?scope=lead|deal` narrows to the tags that kind of record may carry. */
  @Get()
  list(@Query('scope') scope?: string, @Query('all') all?: string) {
    return this.service.list({ scope, includeInactive: all === '1' });
  }

  /** Names already on records with no definition — what a lead form with no suggestions produced. */
  @Roles('admin', 'manager')
  @Get('orphans')
  orphans() {
    return this.service.orphans();
  }

  @Roles('admin', 'manager')
  @Post('adopt-orphans')
  @HttpCode(200)
  adopt(@CurrentUser() user: RequestUser) {
    return this.service.adoptOrphans(user?.id);
  }

  @Roles('admin', 'manager')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: { label: string; color?: string; scope?: string }) {
    return this.service.create(body, user?.id);
  }

  @Roles('admin', 'manager')
  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() body: { label?: string; color?: string; scope?: string; isActive?: boolean; sortOrder?: number },
  ) {
    return this.service.update(id, body as never, user?.id);
  }

  /** `?force=1` also takes the tag off every record that carries it. */
  @Roles('admin', 'manager')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('force') force?: string) {
    return this.service.remove(id, { force: force === '1' }, user?.id);
  }
}
