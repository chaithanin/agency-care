import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { PaymentsService } from './payments.service';
import { StorageService } from '../storage/storage.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

/**
 * Payment plan masters — marketing keeps these per project. Editing one changes only the master:
 * every deal keeps the snapshot it was given (see PaymentsService.attachPlan).
 */
@Controller('payment-plans')
export class PaymentPlansController {
  constructor(private service: PaymentsService) {}

  @Get()
  list(@Query('projectId') projectId?: string, @Query('includeInactive') includeInactive?: string) {
    return this.service.listMasters(projectId, includeInactive === 'true');
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.service.getMaster(id);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: any) {
    return this.service.createMaster(user, body);
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: any) {
    return this.service.updateMaster(user, id, body);
  }

  /** Retire, never delete — a snapshot may still name this plan. */
  @Patch(':id/deactivate')
  deactivate(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.deactivateMaster(user, id);
  }
}

/**
 * Customer payments on a deal. Kept on its own prefix rather than under /deals so neither
 * controller's routes can shadow the other's.
 */
@Controller('deal-payments')
export class DealPaymentsController {
  constructor(
    private service: PaymentsService,
    private storage: StorageService,
  ) {}

  /** Every deal that still owes money — the Payments page, scoped to the deals the reader may see. */
  @Get()
  outstanding(
    @CurrentUser() user: RequestUser,
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('projectId') projectId?: string,
  ) {
    return this.service.outstanding(user, { q, status, projectId });
  }

  @Get('deal/:dealId')
  deal(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string) {
    return this.service.deal(dealId, user);
  }

  @Get('deal/:dealId/plan-options')
  planOptions(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string) {
    return this.service.planOptions(dealId, user);
  }

  @Post('deal/:dealId/plan')
  attachPlan(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string, @Body() body: any) {
    return this.service.attachPlan(user, dealId, body);
  }

  @Post('deal/:dealId/rows')
  addRow(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string, @Body() body: any) {
    return this.service.addRow(user, dealId, body);
  }

  @Patch('rows/:rowId/cancel')
  cancelRow(@CurrentUser() user: RequestUser, @Param('rowId') rowId: string, @Body() body: { reason?: string }) {
    return this.service.cancelRow(user, rowId, body?.reason);
  }

  /**
   * Record one payment. The receipt goes straight to the PRIVATE bucket and only its object path is
   * stored — never a public URL, and never the container's disk.
   */
  @Post('deal/:dealId/record')
  @UseInterceptors(FileInterceptor('receipt', { storage: memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } }))
  async record(
    @CurrentUser() user: RequestUser,
    @Param('dealId') dealId: string,
    @Body() body: any,
    @UploadedFile() receipt?: Express.Multer.File,
  ) {
    let receiptPath: string | null = null;
    if (receipt) {
      const { path } = await this.storage.savePrivate(receipt, 'payment-receipts');
      receiptPath = path;
    }
    return this.service.record(user, dealId, body, receiptPath);
  }

  /** Money back out: a new row, never an edit, never a delete. */
  @Post('transactions/:txId/reverse')
  reverse(@CurrentUser() user: RequestUser, @Param('txId') txId: string, @Body() body: any) {
    return this.service.reverse(user, txId, body);
  }

  /** Receipts are served through the API, auth-gated, after checking the path is really this deal's. */
  @Get('deal/:dealId/receipt')
  async receipt(
    @CurrentUser() user: RequestUser,
    @Param('dealId') dealId: string,
    @Query('path') path: string,
    @Res() res: Response,
  ) {
    if (!path) throw new BadRequestException('Please say which receipt.');
    await this.service.assertCanSee(user, dealId);
    const ok = await this.service.receiptBelongsToDeal(dealId, path);
    if (!ok) throw new BadRequestException('That receipt is not on this deal.');
    const { buffer, contentType } = await this.storage.getPrivate(path);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.send(buffer);
  }
}
