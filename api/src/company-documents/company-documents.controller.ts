import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { CompanyDocumentsService } from './company-documents.service';

/**
 * Company Documents (Management page, owner 2026-11-30).
 *
 * Reads: any signed-in account (the global JwtAuthGuard). Writes carry no `@Roles` on purpose:
 * half of the rule is a POSITION (Agency Support Manager / Businessman), which `@Roles` cannot see,
 * so every write calls `assertCanManageRecords` in the service - see common/mgmt-records-access.ts.
 * Files go through the shared `/attachments/company_document/:id` routes.
 */
@Controller('company-documents')
export class CompanyDocumentsController {
  constructor(private readonly svc: CompanyDocumentsService) {}

  @Get('categories')
  categories() { return this.svc.categories(); }

  /** Declared above `:id` so "access" is never read as a document id. */
  @Get('access')
  access(@CurrentUser() user: RequestUser) { return this.svc.access(user); }

  @Get()
  list(
    @CurrentUser() user: RequestUser, @Query('category') category?: string, @Query('search') search?: string,
    @Query('from') from?: string, @Query('to') to?: string,
  ) {
    return this.svc.list(user, { category, search, from, to });
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.get(user, id); }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: Record<string, unknown>) {
    return this.svc.create(user, body ?? {});
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.svc.update(user, id, body ?? {});
  }

  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.remove(user, id); }
}
