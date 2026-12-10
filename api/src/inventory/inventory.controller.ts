import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InventoryService } from './inventory.service';
import { manualMoveInput } from './inventory.rules';

/**
 * Multi-Location Inventory. Every mutation checks permission in the service
 * (assertInventory) from user.role, not just @Roles, because posting stock is
 * also open to the Agency Support position.
 *
 * There is intentionally no endpoint that sets a balance directly — the only way
 * a balance changes is POST /transactions or /transfer, which write a ledger row.
 */
@UseGuards(JwtAuthGuard)
@Controller('inventory')
export class InventoryController {
  constructor(private readonly svc: InventoryService) {}

  @Get('locations')
  locations(@Query('all') all?: string) {
    return this.svc.listLocations(all === '1' || all === 'true');
  }

  @Post('locations')
  async createLocation(
    @CurrentUser() user: RequestUser,
    @Body() dto: { name: string; type: string; project?: string; note?: string },
  ) {
    return this.svc.createLocation(await this.svc.actorOf(user), dto);
  }

  @Patch('locations/:id')
  async updateLocation(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: { name?: string; type?: string; project?: string; note?: string; isActive?: boolean },
  ) {
    return this.svc.updateLocation(await this.svc.actorOf(user), id, dto);
  }

  @Get('overview')
  async overview(
    @CurrentUser() user: RequestUser,
    @Query('locationId') locationId?: string,
    @Query('q') q?: string,
  ) {
    return this.svc.overview(await this.svc.actorOf(user), { locationId, q });
  }

  @Get('items/:itemId')
  itemStock(@Param('itemId') itemId: string) {
    return this.svc.itemStock(itemId);
  }

  @Get('transactions')
  transactions(
    @Query('itemId') itemId?: string,
    @Query('locationId') locationId?: string,
    @Query('type') type?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.transactions({ itemId, locationId, type, limit: limit ? Number(limit) : undefined });
  }

  /**
   * receive / issue / adjustment / return at one location, typed in by hand.
   *
   * The body is read through `manualMoveInput`: only these five fields are used, `refType`/`refId`
   * are always the system's own ('manual'), and a `distribution` or `transfer` is refused — those
   * have their own endpoints, which carry the proof and the second leg.
   */
  @Post('transactions')
  async post(@CurrentUser() user: RequestUser, @Body() body: unknown) {
    const parsed = manualMoveInput(body);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    return this.svc.post(await this.svc.actorOf(user), parsed.move);
  }

  @Post('transfer')
  async transfer(
    @CurrentUser() user: RequestUser,
    @Body() dto: { itemId: string; sourceLocationId: string; destLocationId: string; qty: number; note?: string },
  ) {
    return this.svc.transfer(await this.svc.actorOf(user), dto);
  }
}
