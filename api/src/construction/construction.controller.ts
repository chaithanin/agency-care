import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { ConstructionService } from './construction.service';
import { ReviewStatus } from './construction.rules';

@UseGuards(JwtAuthGuard)
@Controller('construction')
export class ConstructionController {
  constructor(private readonly svc: ConstructionService) {}

  @Get('schedules')
  schedules() {
    return this.svc.listSchedules();
  }

  @Post('schedules')
  createSchedule(@CurrentUser() user: RequestUser, @Body() dto: { project: string; frequency: string; deadlineTime?: string; responsibleId?: string; approverId?: string; remindBeforeDays?: number; remindAfterDays?: number; firstDueDate: string; note?: string }) {
    return this.svc.createSchedule(this.svc.actorOf(user), dto);
  }

  @Patch('schedules/:id')
  updateSchedule(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: Record<string, never>) {
    return this.svc.updateSchedule(this.svc.actorOf(user), id, dto);
  }

  /** AC-05 - a project's updates grouped by month, newest first. */
  @Get('projects/:project/history')
  history(@Param('project') project: string) {
    return this.svc.history(project);
  }

  @Get('schedules/:id/rounds')
  rounds(@Param('id') id: string) {
    return this.svc.rounds(id);
  }

  @Post('schedules/:id/rounds')
  generateRound(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { dueDate?: string }) {
    return this.svc.generateNextRound(this.svc.actorOf(user), id, body?.dueDate);
  }

  @Patch('rounds/:roundId/due-date')
  setDueDate(@CurrentUser() user: RequestUser, @Param('roundId') roundId: string, @Body() body: { dueDate: string }) {
    return this.svc.setRoundDueDate(this.svc.actorOf(user), roundId, body?.dueDate);
  }

  @Post('rounds/:roundId/items')
  addItem(@CurrentUser() user: RequestUser, @Param('roundId') roundId: string, @Body() dto: { content: string; photos?: { url: string; name?: string }[]; progressPct?: number }) {
    return this.svc.addItem(this.svc.actorOf(user), roundId, dto);
  }

  @Post('rounds/:roundId/submit')
  submit(@CurrentUser() user: RequestUser, @Param('roundId') roundId: string) {
    return this.svc.submit(this.svc.actorOf(user), roundId);
  }

  @Post('rounds/:roundId/review')
  review(@CurrentUser() user: RequestUser, @Param('roundId') roundId: string, @Body() body: { to: ReviewStatus; note?: string }) {
    return this.svc.review(this.svc.actorOf(user), roundId, body?.to, body?.note);
  }
}
