import { Body, Controller, Get, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ExportOnly } from '../auth/guards';
import type { Response } from 'express';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { SpecialTaskService, type SpecialTaskQuery } from './special-task.service';

/**
 * Special tasks (owner's spec, 2026-12-06: "Special Task - Grand Opening LOVE IT SHOWROOM"): the
 * customer list of a call campaign, the call attempts on it, the report and its Excel file.
 *
 * External agency logins are refused here; every other check is in the service (`scope()`), because
 * the spec's levels mix login roles with employee positions (a closer by position, the management
 * positions), which `@Roles` cannot express: admin / manager / super_admin full access, management
 * positions read everything, a team lead their team, a salesperson their own, anyone else 403.
 */
@Controller('calls/campaigns')
@UseGuards(InternalOnlyGuard)
@InternalSection('Special tasks')
export class SpecialTaskController {
  constructor(private readonly svc: SpecialTaskService) {}

  private q(query: Record<string, string>): SpecialTaskQuery {
    const { employeeId, from, to, callStatus, result } = query ?? {};
    return { employeeId, from, to, callStatus, result };
  }

  /** The dashboard, the per-salesperson report, the customers and every attempt - scoped to the reader. */
  @Get(':id/report')
  report(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query() query: Record<string, string>) {
    return this.svc.report(user, id, this.q(query));
  }

  /** The same report as an Excel file: summary, sales performance, customers, full call history. */
  @ExportOnly()
  @Get(':id/export')
  async export(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query() query: Record<string, string>, @Res() res: Response) {
    const { name, buffer } = await this.svc.exportWorkbook(user, id, this.q(query));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(buffer);
  }

  /** Add customers to the list (CRM customers, agencies or pasted name + phone). Admin only. */
  @Post(':id/targets')
  addTargets(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: any) {
    return this.svc.addTargets(user, id, body ?? {});
  }

  /** Add every CRM customer of the chosen salespeople, each assigned to its own salesperson. Admin only. */
  @Post(':id/targets/from-owners')
  addFromOwners(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: any) {
    return this.svc.addFromOwners(user, id, body ?? {});
  }

  /** Reassign, correct, remove or put back one customer. Admin only. */
  @Patch(':id/targets/:targetId')
  updateTarget(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('targetId') targetId: string, @Body() body: any) {
    return this.svc.updateTarget(user, id, targetId, body ?? {});
  }

  /** Record a call attempt on a listed customer. The salesperson it is assigned to, or an admin. */
  @Post(':id/targets/:targetId/attempts')
  recordAttempt(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('targetId') targetId: string, @Body() body: any) {
    return this.svc.recordAttempt(user, id, targetId, body ?? {});
  }

  /** Correct an attempt. Whoever made the call, or an admin. */
  @Patch(':id/attempts/:callId')
  updateAttempt(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('callId') callId: string, @Body() body: any) {
    return this.svc.updateAttempt(user, id, callId, body ?? {});
  }
}
