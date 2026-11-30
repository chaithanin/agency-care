import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { SaleAssessmentService } from './sale-assessment.service';

/**
 * Sale Assessment (FRS 2026-10-19).
 *
 * `@Roles` is the outer fence only. RolesGuard lets a manager and a super admin through every list,
 * so WHO MAY DO WHAT is decided in the service against the permanent role — reviewing, managing the
 * headings, and whether a seller sees anybody's assessments but their own.
 */
@Controller('sale-assessments')
@UseGuards(JwtAuthGuard)
export class SaleAssessmentController {
  constructor(private readonly svc: SaleAssessmentService) {}

  /** The headings an administrator manages; `?subject=` narrows them to what applies (FR-03). */
  @Get('categories')
  categories(@Query('subject') subject?: string) {
    return subject ? this.svc.categoriesFor(subject) : this.svc.categories();
  }

  @Roles('admin', 'manager', 'super_admin')
  @Post('categories')
  saveCategory(
    @CurrentUser() user: RequestUser,
    @Body() dto: { id?: string; key: string; label: string; appliesTo?: string; sortOrder?: number; isActive?: boolean },
  ) {
    return this.svc.saveCategory(user, dto);
  }

  /** Find the customer or agency to assess, in the tables that already hold them (FR-01). */
  @Get('lookup')
  lookup(@CurrentUser() user: RequestUser, @Query('subject') subject: string, @Query('q') q: string) {
    return this.svc.lookup(user, subject, q);
  }

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('subjectType') subjectType?: string,
    @Query('subjectId') subjectId?: string,
    @Query('saleOwnerId') saleOwnerId?: string,
    @Query('category') category?: string,
    @Query('status') status?: string,
  ) {
    return this.svc.list(user, { from, to, subjectType, subjectId, saleOwnerId, category, status });
  }

  /** The assessment AND complaint history of one subject (FR-06). */
  @Get('history/:subjectType/:subjectId')
  history(
    @CurrentUser() user: RequestUser,
    @Param('subjectType') subjectType: string,
    @Param('subjectId') subjectId: string,
  ) {
    return this.svc.history(user, subjectType, subjectId);
  }

  @Get('dashboard')
  dashboard(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('subjectType') subjectType?: string,
    @Query('saleOwnerId') saleOwnerId?: string,
    @Query('category') category?: string,
  ) {
    return this.svc.dashboard(user, { from, to, subjectType, saleOwnerId, category });
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: Record<string, unknown>) {
    return this.svc.create(user, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: Record<string, unknown>) {
    return this.svc.update(user, id, dto);
  }

  @Patch(':id/submit')
  submit(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.submit(user, id);
  }

  @Roles('admin', 'super_admin', 'manager')
  @Patch(':id/review')
  review(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: { status?: string; reviewNote?: string },
  ) {
    return this.svc.review(user, id, dto);
  }
}
