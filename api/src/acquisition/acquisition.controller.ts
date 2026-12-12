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
 * ## Whose lead
 *
 * The guard answers "internal at all". "Whose lead" was decided by the owner on 2026-12-10: a seller
 * sees and works only their own prospective agencies (assigned to them or recorded by them, their
 * team's if they are the leader set on it), a manager every one. The list and the lead page asked
 * that from the same day; the dashboard counts and the fourteen `:id` writes did not, so any employee
 * could still move, reassign or fill in another seller's lead - and read it back in the answer.
 * They ask it now too. There is no shared pool: a lead nobody is assigned to is its recorder's and
 * the managers', who assign it.
 */
@UseGuards(InternalOnlyGuard)
@InternalSection('Agency acquisition')
@Controller('acquisition')
export class AcquisitionController {
  constructor(private svc: AcquisitionService) {}

  // The caller's sight (owner, 2026-12-10): a manager every lead, anybody else the ones assigned to
  // them or recorded by them (and their team's if they lead one) - AcquisitionService.scopeFor. The
  // list, the dashboard and every `:id` route below ask it; a lead outside it is refused with 403
  // before anything is read or written (`assertInSight`).
  @Get('leads')
  list(@CurrentUser() u: RequestUser, @Query() q: any) { return this.svc.list(q, u); }

  @Get('leads/dashboard')
  dashboard(@CurrentUser() u: RequestUser) { return this.svc.dashboard(u); }

  @Get('leads/employees')
  employees() { return this.svc.employees(); }

  @Post('leads')
  create(@CurrentUser() u: RequestUser, @Body() dto: any) {
    return this.svc.create(u.id, dto);
  }

  @Get('leads/:id')
  findOne(@CurrentUser() u: RequestUser, @Param('id') id: string) { return this.svc.open(id, u); }

  @Patch('leads/:id')
  async update(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) {
    await this.svc.assertInSight(id, u);
    return this.svc.update(id, dto, u?.id);
  }

  @Post('leads/:id/assign')
  async assign(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: { employeeId: string }) {
    await this.svc.assertInSight(id, u);
    return this.svc.assign(id, dto.employeeId, u?.id);
  }

  @Patch('leads/:id/status')
  async updateStatus(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: { newStatus: string }) {
    await this.svc.assertInSight(id, u);
    return this.svc.updateLeadStatus(id, dto.newStatus, u?.id);
  }

  @Post('leads/:id/qualify')
  async qualify(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) {
    await this.svc.assertInSight(id, u);
    return this.svc.saveQualification(id, dto, u?.id);
  }

  @Post('leads/:id/contacts')
  async addContact(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) {
    await this.svc.assertInSight(id, u);
    return this.svc.addContact(id, dto, u?.id);
  }

  @Post('leads/:id/appointments')
  async addAppointment(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) {
    await this.svc.assertInSight(id, u);
    return this.svc.addAppointment(id, dto, u?.id);
  }

  @Post('leads/:id/site-visits')
  async addSiteVisit(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) {
    await this.svc.assertInSight(id, u);
    return this.svc.addSiteVisit(id, dto, u?.id);
  }

  @Patch('leads/:id/evaluation')
  async saveEvaluation(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) {
    await this.svc.assertInSight(id, u);
    return this.svc.saveEvaluation(id, dto, u?.id);
  }

  @Patch('leads/:id/approval')
  async saveApproval(@Param('id') id: string, @CurrentUser() u: RequestUser, @Body() dto: any) {
    await this.svc.assertInSight(id, u);
    return this.svc.saveApproval(id, u.id, dto);
  }

  @Patch('leads/:id/agreement')
  async saveAgreement(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) {
    await this.svc.assertInSight(id, u);
    return this.svc.saveAgreement(id, dto, u?.id);
  }

  @Patch('leads/:id/onboarding')
  async saveOnboarding(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) {
    await this.svc.assertInSight(id, u);
    return this.svc.saveOnboarding(id, dto, u?.id);
  }

  @Patch('leads/:id/training')
  async saveTraining(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) {
    await this.svc.assertInSight(id, u);
    return this.svc.saveTraining(id, dto, u?.id);
  }

  @Post('leads/:id/marketing')
  async addMarketing(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) {
    await this.svc.assertInSight(id, u);
    return this.svc.addMarketingItem(id, dto, u?.id);
  }

  @Post('leads/:id/first-sale')
  async firstSale(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: any) {
    await this.svc.assertInSight(id, u);
    return this.svc.recordFirstSale(id, dto, u?.id);
  }
}
