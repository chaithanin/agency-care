import { CanActivate, Controller, ExecutionContext, ForbiddenException, Get, Injectable, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Roles, ExportOnly } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { can } from '../common/role-access';
import { IntelligenceService } from './intelligence.service';

/**
 * Who may open the Management Dashboard (owner, 2026-12-24: "Management + own view"): management
 * sees the whole company, a team leader their team, a salesperson their own work.
 *
 * `@Roles('admin', 'closer', 'sales')` alone is not enough: the role table lets staff and read-only
 * accounts stand in for sales (auth ROLE_IMPLIES), and they are not salespeople. So the roles are
 * named once more here, by the account's own role or the role it is acting in.
 */
export const INTELLIGENCE_ROLES = ['super_admin', 'admin', 'manager', 'closer', 'sales'] as const;

export const NOT_FOR_THIS_ROLE = 'The Management Dashboard is for management and the sales team.';

@Injectable()
export class IntelligenceRoleGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest();
    if (!can(user, INTELLIGENCE_ROLES)) throw new ForbiddenException(NOT_FOR_THIS_ROLE);
    return true;
  }
}

type Q = Record<string, unknown>;

@Controller('intelligence')
@UseGuards(InternalOnlyGuard, IntelligenceRoleGuard)
@InternalSection('Management Dashboard')
@Roles('admin', 'closer', 'sales')
export class IntelligenceController {
  constructor(private readonly service: IntelligenceService) {}

  /** Every figure of the page for `?from&to` and the filters (intelligence.contract.ts IntelFilters). */
  @Get('overview')
  overview(@CurrentUser() user: RequestUser, @Query() q: Q) {
    return this.service.overview(user, q);
  }

  /**
   * The charts under Top performers on Agency Report & Score, for `?from&to` and the same filters;
   * `only=<chart>` one of them, and `all=1` with it every bar (the box's See all).
   */
  @Get('agency-charts')
  agencyCharts(@CurrentUser() user: RequestUser, @Query() q: Q) {
    return this.service.agencyCharts(user, q);
  }

  /** Every report keyed in about one customer, newest first: `?customerId=` (the "Latest report" column, pressed). */
  @Get('customer-reports')
  customerReports(@CurrentUser() user: RequestUser, @Query() q: Q) {
    return this.service.customerReports(user, q);
  }

  /**
   * The records behind one number: `?figure=&key=&skip=` and the same filters; 100 a page. `chart=` keeps
   * only what that chart on Agency Report & Score counts, so a box's list has the box's number.
   */
  @Get('records')
  records(@CurrentUser() user: RequestUser, @Query() q: Q) {
    return this.service.records(user, q);
  }

  /** The same rows as a file (`format=xlsx|csv`, `chart=` as the records), or `figure=summary` for the management workbook. */
  @ExportOnly()
  @Get('export')
  async export(@CurrentUser() user: RequestUser, @Query() q: Q, @Res() res: Response) {
    const file = await this.service.exportFile(user, q);
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.body);
  }
}
