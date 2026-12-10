import { Controller, Get, Post, Patch, Body, Param, Query, UseGuards } from '@nestjs/common';
import { AcquisitionService } from './acquisition.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';

/**
 * Recruiting a new agency: the pipeline from first contact to their first sale.
 *
 * ## Why the guard
 *
 * Every route here was reachable by any signed-in account. `JwtAuthGuard` and `RolesGuard` are
 * global, but `RolesGuard` returns true when a handler names no roles, and no handler here names
 * any — so the only thing being asked was "are you logged in". `agency_user` is a role an admin can
 * pick in the people screen, described there as "Outside the company (agency side)", and it passes
 * that test like anyone else.
 *
 * What that opened is not a reading problem. Fourteen of these routes take an `:id` and a body and
 * nothing else — not even who is calling — so the service cannot check the caller even if it wanted
 * to. An external account could move a lead's status, assign it to one of our employees, save the
 * agreement, the onboarding and the training, and record a first sale. `create` and `saveApproval`
 * DO take the caller, which is what makes this an inconsistency inside one file rather than a
 * policy question: the controller already holds two different answers to "does it matter who is
 * asking", and the fourteen are on the wrong side of it.
 *
 * `InternalOnlyGuard` only ever refuses external accounts — it grants nothing, so adding it cannot
 * widen anyone's access and every internal role passes untouched. Nothing external calls these
 * routes: `/acquisition` is reached only from the New Acquisition tab of the internal web app's
 * Agency hub, and neither `booking/` nor `agency-mobile` references it at all. So refusing external
 * accounts here cannot break a feature that exists.
 *
 * ## What this does NOT fix
 *
 * It answers "internal at all", not "which internal role", and not "whose lead". Any employee can
 * still edit any acquisition lead. That is the same ladder the rest of the app is on, and changing
 * it is a decision about who owns a lead rather than a hole to close — see the survey note in
 * `common/internal-only.guard.ts`, and do not sweep the other controllers without being asked.
 */
@UseGuards(InternalOnlyGuard)
@InternalSection('Agency acquisition')
@Controller('acquisition')
export class AcquisitionController {
  constructor(private svc: AcquisitionService) {}

  // The caller's sight (owner, 2026-12-10): a manager every lead, anybody else the ones assigned to
  // them or recorded by them (and their team's if they lead one) - AcquisitionService.scopeFor.
  @Get('leads')
  list(@CurrentUser() u: RequestUser, @Query() q: any) { return this.svc.list(q, u); }

  @Get('leads/dashboard')
  dashboard() { return this.svc.dashboard(); }

  @Get('leads/employees')
  employees() { return this.svc.employees(); }

  @Post('leads')
  create(@CurrentUser() u: RequestUser, @Body() dto: any) {
    return this.svc.create(u.id, dto);
  }

  @Get('leads/:id')
  findOne(@CurrentUser() u: RequestUser, @Param('id') id: string) { return this.svc.open(id, u); }

  @Patch('leads/:id')
  update(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.update(id, dto, u?.id); }

  @Post('leads/:id/assign')
  assign(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: { employeeId: string }) {
    return this.svc.assign(id, dto.employeeId, u?.id);
  }

  @Patch('leads/:id/status')
  updateStatus(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: { newStatus: string }) {
    return this.svc.updateLeadStatus(id, dto.newStatus, u?.id);
  }

  @Post('leads/:id/qualify')
  qualify(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.saveQualification(id, dto, u?.id); }

  @Post('leads/:id/contacts')
  addContact(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.addContact(id, dto, u?.id); }

  @Post('leads/:id/appointments')
  addAppointment(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.addAppointment(id, dto, u?.id); }

  @Post('leads/:id/site-visits')
  addSiteVisit(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.addSiteVisit(id, dto, u?.id); }

  @Patch('leads/:id/evaluation')
  saveEvaluation(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.saveEvaluation(id, dto, u?.id); }

  @Patch('leads/:id/approval')
  saveApproval(@Param('id') id: string, @CurrentUser() u: RequestUser, @Body() dto: any) {
    return this.svc.saveApproval(id, u.id, dto);
  }

  @Patch('leads/:id/agreement')
  saveAgreement(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.saveAgreement(id, dto, u?.id); }

  @Patch('leads/:id/onboarding')
  saveOnboarding(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.saveOnboarding(id, dto, u?.id); }

  @Patch('leads/:id/training')
  saveTraining(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.saveTraining(id, dto, u?.id); }

  @Post('leads/:id/marketing')
  addMarketing(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.addMarketingItem(id, dto, u?.id); }

  @Post('leads/:id/first-sale')
  firstSale(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.recordFirstSale(id, dto, u?.id); }
}
