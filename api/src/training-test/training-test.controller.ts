import { Body, Controller, Get, Param, Patch, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { StorageService } from '../storage/storage.service';
import { TrainingTestService } from './training-test.service';
import { QuestionInput } from './training.rules';

/**
 * SOP → Training & Test (module 7). The learner-facing course endpoint never
 * includes the answer key; grading is server-side only.
 */
@UseGuards(JwtAuthGuard)
@Controller('training-test')
export class TrainingTestController {
  constructor(private readonly svc: TrainingTestService, private readonly storage: StorageService) {}

  /**
   * Who still owes training. Sales and Closer must hold a pass for every active course (owner,
   * 2026-10-07); this lists the ones who do not. Guarded inside the service, by the same rule that
   * decides who owns the content.
   */
  @Get('outstanding')
  outstanding(@CurrentUser() user: RequestUser) {
    return this.svc.outstanding(this.svc.actorOf(user));
  }

  @Get('courses')
  courses() {
    return this.svc.listCourses();
  }

  @Get('courses/:id')
  learnerCourse(@Param('id') id: string) {
    return this.svc.courseForLearner(id); // no correct answers in the payload
  }

  @Get('courses/:id/edit')
  async editorCourse(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.courseForEditor(this.svc.actorOf(user), id);
  }

  @Post('courses')
  createCourse(@CurrentUser() user: RequestUser, @Body() dto: { title: string; sourceType: string; sourceRef?: string; material: string; passingScore?: number; questions: QuestionInput[] }) {
    return this.svc.createCourse(this.svc.actorOf(user), dto);
  }

  @Patch('courses/:id')
  updateCourse(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: { title?: string; sourceRef?: string; material?: string; passingScore?: number; questions?: QuestionInput[] }) {
    return this.svc.updateCourse(this.svc.actorOf(user), id, dto);
  }

  /** Attendees and their pass / fail (owner, 2026-11-26). Guarded in the service, like `assign`. */
  @Get('courses/:id/attendees')
  attendees(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.attendees(this.svc.actorOf(user), id);
  }

  @Post('courses/:id/assign')
  assign(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { employeeIds: string[]; dueDate?: string }) {
    return this.svc.assign(this.svc.actorOf(user), id, body?.employeeIds ?? [], body?.dueDate);
  }

  @Post('courses/:id/submit')
  submit(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { answers: number[] }) {
    return this.svc.submit(this.svc.actorOf(user), id, body?.answers ?? []);
  }

  @Get('my-history')
  myHistory(@CurrentUser() user: RequestUser) {
    return this.svc.myHistory(this.svc.actorOf(user));
  }

  @Get('employees/:employeeId/attempts')
  attemptsFor(@Param('employeeId') employeeId: string) {
    return this.svc.attemptsFor(employeeId);
  }

  @Get('attempts/:attemptId/certificate')
  async certificate(@Param('attemptId') attemptId: string, @Res() res: Response) {
    const { path, name } = await this.svc.certificate(attemptId);
    const { buffer, contentType } = await this.storage.getPrivate(path);
    res.setHeader('Content-Type', contentType || 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${name}"`);
    res.send(buffer);
  }
}
