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
 *
 * Acknowledge is not a write of the document: it is the tagged person's own answer, so the service
 * lets only a person tagged on it press it (document-tags.rules.ts).
 */
@Controller('company-documents')
export class CompanyDocumentsController {
  constructor(private readonly svc: CompanyDocumentsService) {}

  @Get('categories')
  categories() { return this.svc.categories(); }

  /** Declared above `:id` so "access" is never read as a document id. */
  @Get('access')
  access(@CurrentUser() user: RequestUser) { return this.svc.access(user); }

  /** `?waiting=me`: only the documents waiting for the viewer to acknowledge them. */
  @Get()
  list(
    @CurrentUser() user: RequestUser, @Query('category') category?: string, @Query('search') search?: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('waiting') waiting?: string,
  ) {
    return this.svc.list(user, { category, search, from, to, waiting });
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.get(user, id); }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: Record<string, unknown>) {
    return this.svc.create(user, body ?? {});
  }

  @Post(':id/acknowledge')
  acknowledge(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.acknowledge(user, id); }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.svc.update(user, id, body ?? {});
  }

  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.remove(user, id); }
}
