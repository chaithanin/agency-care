import {
  Body, Controller, Get, Param, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { Roles, ExportOnly } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { MaterialsInventoryService } from './materials-inventory.service';
import { materialsCan } from './materials-inventory.rules';

const flag = (v?: string) => v === '1' || v === 'true';
const text = (v?: string) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/**
 * Materials inventory (#34, owner 2026-12-15), beside the Inventory page's own endpoints under
 * the same `/inventory` prefix (none of these paths is one of InventoryController's).
 *
 * Who may do what is decided in the service from `materialsCan` (materials-inventory.rules.ts):
 * the item master's roles for the catalogue fields and suppliers - also written here as the same
 * `@Roles('admin', 'closer')` POSM uses - and the Inventory page's `postTransaction` for assets and
 * damage, which is a position as well as a role and so cannot be a `@Roles` list. Never an external
 * agency login.
 */
@Controller('inventory')
@UseGuards(InternalOnlyGuard)
@InternalSection('Inventory')
export class MaterialsInventoryController {
  constructor(private readonly svc: MaterialsInventoryService) {}

  /** What this person may do here, so the page shows only the tabs and buttons that will work. */
  @Get('materials-can')
  async can(@CurrentUser() user: RequestUser) {
    return materialsCan(await this.svc.actorOf(user));
  }

  // ── catalogue ──
  @Get('catalogue')
  async catalogue(
    @CurrentUser() user: RequestUser,
    @Query('q') q?: string, @Query('kind') kind?: string, @Query('projectId') projectId?: string, @Query('all') all?: string,
  ) {
    return this.svc.catalogue(await this.svc.actorOf(user), { q: text(q), kind: text(kind), projectId: text(projectId), all: flag(all) });
  }

  /** `:key` is the item's id or its code - a scanned QR label carries the code. */
  @Get('catalogue/:key')
  async item(@CurrentUser() user: RequestUser, @Param('key') key: string) {
    return this.svc.itemDetail(await this.svc.actorOf(user), key);
  }

  @Roles('admin', 'closer')
  @Patch('catalogue/:itemId')
  async updateItem(@CurrentUser() user: RequestUser, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.svc.updateItemDetails(await this.svc.actorOf(user), itemId, body);
  }

  @Get('catalogue/:itemId/history')
  async itemHistory(@CurrentUser() user: RequestUser, @Param('itemId') itemId: string) {
    return this.svc.itemHistory(await this.svc.actorOf(user), itemId);
  }

  @Post('catalogue/:itemId/write-off')
  async writeOff(@CurrentUser() user: RequestUser, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.svc.writeOff(await this.svc.actorOf(user), itemId, body);
  }

  // ── suppliers ──
  @Get('suppliers')
  async suppliers(@CurrentUser() user: RequestUser) {
    return this.svc.suppliers(await this.svc.actorOf(user));
  }

  @Roles('admin', 'closer')
  @Post('suppliers')
  async createSupplier(@CurrentUser() user: RequestUser, @Body() body: unknown) {
    return this.svc.createSupplier(await this.svc.actorOf(user), body);
  }

  @Roles('admin', 'closer')
  @Patch('suppliers/:id')
  async updateSupplier(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.updateSupplier(await this.svc.actorOf(user), id, body);
  }

  // ── assets ──
  @Get('assets')
  async assets(
    @CurrentUser() user: RequestUser,
    @Query('q') q?: string, @Query('itemId') itemId?: string, @Query('projectId') projectId?: string,
    @Query('locationId') locationId?: string, @Query('status') status?: string, @Query('condition') condition?: string,
    @Query('disposed') disposed?: string,
  ) {
    return this.svc.assets(await this.svc.actorOf(user), {
      q: text(q), itemId: text(itemId), projectId: text(projectId), locationId: text(locationId),
      status: text(status), condition: text(condition), disposed: flag(disposed),
    });
  }

  /** `:key` is the asset's id or its tag - a scanned QR label carries the tag. */
  @Get('assets/:key')
  async asset(@CurrentUser() user: RequestUser, @Param('key') key: string) {
    return this.svc.assetDetail(await this.svc.actorOf(user), key);
  }

  @Post('assets')
  async createAsset(@CurrentUser() user: RequestUser, @Body() body: unknown) {
    return this.svc.createAsset(await this.svc.actorOf(user), body);
  }

  @Patch('assets/:id')
  async updateAsset(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.updateAsset(await this.svc.actorOf(user), id, body);
  }

  @Post('assets/:id/damage')
  async damage(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.damageAsset(await this.svc.actorOf(user), id, body);
  }

  @Post('assets/:id/dispose')
  async dispose(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.disposeAsset(await this.svc.actorOf(user), id, body);
  }

  @Get('assets/:id/history')
  async assetHistory(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.assetHistory(await this.svc.actorOf(user), id);
  }

  // ── QR labels ──
  @Post('qr-labels')
  labels(@Body() body: unknown) {
    return this.svc.labels(body);
  }

  // ── import / export ──
  /** `?what=items|assets|suppliers&format=xlsx|csv` */
  @ExportOnly()
  @Get('export')
  async exportFile(
    @CurrentUser() user: RequestUser, @Res() res: Response,
    @Query('what') what = 'items', @Query('format') format = 'xlsx',
  ) {
    const file = await this.svc.exportFile(await this.svc.actorOf(user), what, format);
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
    res.send(file.body);
  }

  /** `?what=items|assets&dryRun=1` with the file as `file`. A dry run only says what would happen. */
  @Post('import')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } }))
  async importFile(
    @CurrentUser() user: RequestUser, @UploadedFile() file: Express.Multer.File | undefined,
    @Query('what') what = 'items', @Query('dryRun') dryRun?: string,
  ) {
    return this.svc.importFile(await this.svc.actorOf(user), what, file?.buffer, flag(dryRun));
  }

  // ── reports ──
  @Get('reports')
  async report(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string, @Query('to') to?: string, @Query('projectId') projectId?: string, @Query('locationId') locationId?: string,
  ) {
    return this.svc.report(await this.svc.actorOf(user), { from: text(from), to: text(to), projectId: text(projectId), locationId: text(locationId) });
  }

  /** The materials section of Seller Report Performance; same filters as `/work-ledger/sellers`. */
  @Get('seller-materials')
  sellerMaterials(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string, @Query('to') to?: string, @Query('employeeId') employeeId?: string, @Query('teamId') teamId?: string,
  ) {
    return this.svc.sellerMaterials(user, { from: text(from), to: text(to), employeeId: text(employeeId), teamId: text(teamId) });
  }
}
