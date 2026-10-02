import {
  BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res,
  UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ExpensesService, type ExpenseActor } from './expenses.service';
import { CreateExpenseDto, ExpenseDecisionDto, UpdateExpenseDto } from './expenses.dto';
import { isExpenseManager } from './expenses.rules';

interface ReqUser { user: { id: string; activeRole?: string; role?: string; employeeId?: string } }

const day = (v?: string) => {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const d = new Date(`${v}T00:00:00.000Z`);
  return isNaN(d.getTime()) ? undefined : d;
};

/**
 * The window a list is asked for: an explicit range, else the month, else the year, else everything.
 * The range wins because it is the more specific thing to ask for (owner, 2026-10-02 — month and year
 * used to be the only choice). `to` counts in full; half a range still narrows, an unreadable date is
 * ignored rather than returning nothing.
 */
function dateWindow(from?: string, to?: string, month?: string, year?: string) {
  const f = day(from);
  const t = day(to);
  if (f || t) {
    return { date: { ...(f ? { gte: f } : {}), ...(t ? { lt: new Date(t.getTime() + 86400000) } : {}) } };
  }
  if (month && year) {
    return { date: { gte: new Date(`${year}-${month.padStart(2, '0')}-01`), lt: new Date(`${year}-${String(Number(month) + 1).padStart(2, '0')}-01`) } };
  }
  if (year) return { date: { gte: new Date(`${year}-01-01`), lte: new Date(`${year}-12-31`) } };
  return {};
}

const actorOf = (req: ReqUser): ExpenseActor => ({
  userId: req.user.id,
  role: req.user.activeRole ?? req.user.role ?? 'sales',
  employeeId: req.user.employeeId,
});

@Controller('expenses')
@UseGuards(JwtAuthGuard)
export class ExpensesController {
  constructor(
    private readonly db: PrismaService,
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
  ) {
    const actor = actorOf(req);
    // Sales see their own; everyone else may ask for one person or all.
    const empId = isExpenseManager(actor.role) ? qEmp : actor.employeeId;
    return this.db.expenseReport.findMany({
      where: {
        ...(empId ? { employeeId: empId } : {}),
        ...(status ? { status } : {}),
        ...dateWindow(from, to, month, year),
      },
      include: {
        employee: { select: { id: true, name: true, code: true } },
        approvedBy: { select: { id: true, name: true } },
      },
      orderBy: { date: 'desc' },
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

  @Patch(':id/approve')
  approve(@Req() req: ReqUser, @Param('id') id: string, @Body() body: ExpenseDecisionDto) {
    return this.svc.decide(actorOf(req), id, body.action, body.note);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.db.expenseReport.delete({ where: { id } });
  }
}
