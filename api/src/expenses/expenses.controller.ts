import {
  BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res,
  UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards';
import { StorageService } from '../storage/storage.service';
import { ExpensesService, type ExpenseActor } from './expenses.service';
import { CreateExpenseDto, ExpenseDecisionDto, UpdateExpenseDto } from './expenses.dto';
import { isExpenseManager } from './expenses.rules';
import { parseDayUTC } from '../common/day-range';

interface ReqUser { user: { id: string; activeRole?: string; role?: string; employeeId?: string; additionalRoles?: string[] } }



/**
 * The window a list is asked for: an explicit range, else the month, else the year, else everything.
 * The range wins because it is the more specific thing to ask for (owner, 2026-10-02 — month and year
 * used to be the only choice). `to` counts in full; half a range still narrows, an unreadable date is
 * ignored rather than returning nothing.
 */
function dateWindow(from?: string, to?: string, month?: string, year?: string) {
  const f = parseDayUTC(from);
  const t = parseDayUTC(to);
  if (f || t) {
    return { date: { ...(f ? { gte: f } : {}), ...(t ? { lt: new Date(t.getTime() + 86400000) } : {}) } };
  }
  if (month && year) {
    return { date: { gte: new Date(`${year}-${month.padStart(2, '0')}-01`), lt: new Date(`${year}-${String(Number(month) + 1).padStart(2, '0')}-01`) } };
  }
  if (year) return { date: { gte: new Date(`${year}-01-01`), lte: new Date(`${year}-12-31`) } };
  return {};
}

/**
 * The permanent role, never the role switcher.
 *
 * This read `activeRole ?? role`, so who may approve an expense depended on a dropdown in the
 * profile menu. The switcher is a VIEW — every other guard in this project decides from
 * `user.role` — and FR25 asks for approver permissions, which cannot rest on a setting the person
 * being checked can change.
 */
const actorOf = (req: ReqUser): ExpenseActor => ({
  userId: req.user.id,
  role: req.user.role ?? 'sales',
  employeeId: req.user.employeeId,
  // Who over whom (owner, 2026-12-01) reads every role the person HOLDS, never the switcher: an
  // approver acts with the most senior role they were given. It decides rank, not "may approve".
  additionalRoles: req.user.additionalRoles ?? [],
});

@Controller('expenses')
@UseGuards(JwtAuthGuard)
export class ExpensesController {
  // No PrismaService here any more. The delete was the only thing in this controller that reached
  // past the service to the database, and that is exactly how it ended up with none of the rules.
  constructor(
    private readonly svc: ExpensesService,
    private readonly storage: StorageService,
  ) {}

  @Get()
  findAll(
    @Req() req: ReqUser,
    @Query('employeeId') qEmp?: string,
    @Query('status') status?: string,
    @Query('month') month?: string,
    @Query('year') year?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('agencyId') agencyId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('approverId') approverId?: string,
  ) {
    // The query lives in the service so the FR25 names come back with the rows; the window stays
    // here because it is about reading the request.
    return this.svc.list(actorOf(req), {
      employeeId: qEmp, status, agencyId, departmentId, approverId,
      where: dateWindow(from, to, month, year),
    });
  }

  @Post()
  create(@Req() req: ReqUser, @Body() dto: CreateExpenseDto) {
    return this.svc.create(actorOf(req), dto);
  }

  @Patch(':id')
  update(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: UpdateExpenseDto) {
    return this.svc.update(actorOf(req), id, dto);
  }

  /** The receipt — a photo or PDF of what was spent. Private storage; read back through the proxy below. */
  @Post(':id/receipt')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } }))
  async uploadReceipt(@Req() req: ReqUser, @Param('id') id: string, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Please attach the receipt');
    const { path } = await this.storage.savePrivate(file, 'expense-receipts');
    return this.svc.attachReceipt(actorOf(req), id, path);
  }

  /** Auth-gated proxy: the stored path is never handed out, so a receipt cannot be guessed at. */
  @Get(':id/receipt')
  async receipt(@Req() req: ReqUser, @Param('id') id: string, @Res() res: Response) {
    const path = await this.svc.receiptPathOf(actorOf(req), id);
    const { buffer, contentType } = await this.storage.getPrivate(path);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="receipt-${id}"`);
    res.send(buffer);
  }

  /** Draft → waiting for a decision (FR25). The attachment rule is checked here, not on save. */
  @Patch(':id/submit')
  submit(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.submit(actorOf(req), id);
  }

  /** The approval history — every submit, decision and post-approval revision (FR25). */
  @Get(':id/history')
  history(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.history(actorOf(req), id);
  }

  @Patch(':id/approve')
  approve(@Req() req: ReqUser, @Param('id') id: string, @Body() body: ExpenseDecisionDto) {
    return this.svc.decide(actorOf(req), id, body.action, body.note);
  }

  /**
   * Open the Management task of a claim sent for approval before claims had one (owner, 2026-11-30;
   * nothing is backfilled). Its owner or someone who may decide it, pending only - the service checks.
   */
  @Post(':id/task')
  createTask(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.createTaskFor({ ...actorOf(req), activeRole: req.user.activeRole ?? null }, id);
  }

  /** Who may delete, and when, is decided in the service against the same rule `update` uses. */
  @Delete(':id')
  remove(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.remove(actorOf(req), id);
  }
}
