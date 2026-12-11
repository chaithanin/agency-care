import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { RequisitionReportService } from './reports.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard } from '../common/internal-only.guard';
import { InventoryService } from '../inventory/inventory.service';
import { RequisitionAdminService } from './admin.service';
import { FulfilmentService } from './fulfilment.service';
import { PaymentsService } from './payments.service';
import { StaffActor, StaffRequisitionService } from './staff.service';

/** The staff member as the flow knows them: the permanent role (never the one they are working as), and their position. */
export async function staffActor(inv: InventoryService, user: RequestUser): Promise<StaffActor> {
  const a = await inv.actorOf(user as never);
  return { userId: user.id, name: (user as { name?: string }).name ?? user.id, role: a.role, position: a.position };
}

/**
 * Staff side of the flow-2 requisitions: the inbox, and deciding. Agencies are refused by the guard before any
 * of this runs; what each person may do is decided from the assignments table, not from a role list.
 */
@UseGuards(InternalOnlyGuard)
@Controller('marketing-requisitions')
export class StaffRequisitionController {
  constructor(private readonly svc: StaffRequisitionService, private readonly inv: InventoryService, private readonly fulfil: FulfilmentService, private readonly payments: PaymentsService) {}

  @Get('inbox')
  async inbox(@CurrentUser() u: RequestUser) { return this.svc.inbox(await staffActor(this.inv, u)); }

  @Get('access')
  async access(@CurrentUser() u: RequestUser) { return this.svc.accessOf(await staffActor(this.inv, u)); }

  @Get()
  async list(@CurrentUser() u: RequestUser, @Query('stage') stage?: string) { return this.svc.list(await staffActor(this.inv, u), { stage }); }

  @Get(':id')
  async get(@CurrentUser() u: RequestUser, @Param('id') id: string) { return this.svc.get(await staffActor(this.inv, u), id); }

  @HttpCode(200) @Post(':id/approve')
  async approve(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: { note?: unknown; quantities?: unknown }) { return this.svc.decide(await staffActor(this.inv, u), id, 'approve', b ?? {}); }

  @HttpCode(200) @Post(':id/reject')
  async reject(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: { note?: unknown }) { return this.svc.decide(await staffActor(this.inv, u), id, 'reject', b ?? {}); }

  @HttpCode(200) @Post(':id/return')
  async sendBack(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: { note?: unknown }) { return this.svc.decide(await staffActor(this.inv, u), id, 'return', b ?? {}); }

  @HttpCode(200) @Post(':id/prepare')
  async prepare(@CurrentUser() u: RequestUser, @Param('id') id: string) { return this.fulfil.prepare(await staffActor(this.inv, u), id); }

  @HttpCode(200) @Post(':id/ready')
  async ready(@CurrentUser() u: RequestUser, @Param('id') id: string) { return this.fulfil.ready(await staffActor(this.inv, u), id); }

  /**
   * Needs an Idempotency-Key: the same key again returns the first hand-over instead of handing over twice.
   * Either JSON, or a form with the proof as `files` (up to 10 photos / PDFs) and `lines` as JSON text.
   */
  @Post(':id/issue')
  @UseInterceptors(FilesInterceptor('files', 10, { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  async issue(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: { status(c: number): unknown },
    @UploadedFiles() files?: Express.Multer.File[]) {
    const proof = (files ?? []).map((f) => ({ buffer: f.buffer, originalname: f.originalname, mimetype: f.mimetype, size: f.size }));
    const out = await this.fulfil.issue(await staffActor(this.inv, u), id, b, key, proof);
    res.status(out.replay ? 200 : 201);
    return out.request;
  }

  /** Finance only (the assignment table decides). Needs an Idempotency-Key; a refund is a payment of kind "refund". */
  @Post(':id/payments')
  async pay(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: { status(c: number): unknown }) {
    const out = await this.payments.record(await staffActor(this.inv, u), id, b, key);
    res.status(out.replay ? 200 : 201);
    return out.request;
  }

  @HttpCode(200) @Post(':id/cancel')
  async cancel(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: { note?: unknown }) { return this.fulfil.cancel(await staffActor(this.inv, u), id, b?.note); }
}

/** Administrators: who approves, the VAT rate, what agencies may request, which warehouse is which project's. */
@UseGuards(InternalOnlyGuard)
@Roles('manager', 'admin')
@Controller('marketing-requisitions-admin')
export class RequisitionAdminController {
  constructor(private readonly svc: RequisitionAdminService) {}

  @Get('assignments') assignments(@Query('closed') closed?: string) { return this.svc.listAssignments(closed === '1' || closed === 'true'); }
  @Post('assignments') add(@CurrentUser() u: RequestUser, @Body() b: unknown) { return this.svc.addAssignment(u.id, b); }
  @Delete('assignments/:id') close(@CurrentUser() u: RequestUser, @Param('id') id: string) { return this.svc.closeAssignment(u.id, id); }

  @Get('settings') settings() { return this.svc.settings(); }
  @Put('settings/:key') set(@CurrentUser() u: RequestUser, @Param('key') key: string, @Body() b: { value?: unknown }) { return this.svc.setSetting(u.id, key, b?.value); }

  @Get('items') items() { return this.svc.items(); }
  @Put('items/:id') item(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: unknown) { return this.svc.setItem(u.id, id, b); }

  @Get('warehouses') warehouses() { return this.svc.warehouses(); }
  @Put('warehouses/:id/project') link(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: { projectId?: unknown }) {
    return this.svc.linkWarehouse(u.id, id, typeof b?.projectId === 'string' && b.projectId.trim() ? b.projectId.trim() : null);
  }
}

/** Reports for management and Finance: a dashboard summary and a spreadsheet. Read-only; the service decides who may. */
@UseGuards(InternalOnlyGuard)
@Controller('marketing-requisitions-reports')
export class RequisitionReportController {
  constructor(private readonly svc: RequisitionReportService, private readonly inv: InventoryService) {}

  @Get('summary')
  async summary(@CurrentUser() u: RequestUser, @Query('from') from?: string, @Query('to') to?: string) { return this.svc.summary(await staffActor(this.inv, u), from, to); }

  @Get('export.xlsx')
  async export(@CurrentUser() u: RequestUser, @Query('kind') kind: string, @Query('from') from: string | undefined, @Query('to') to: string | undefined,
    @Res() res: { setHeader(k: string, v: string): unknown; send(b: Buffer): unknown }) {
    const out = await this.svc.workbook(await staffActor(this.inv, u), kind, from, to);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${out.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(out.bytes);
  }
}
