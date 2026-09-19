import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { QuotaService } from './quota.service';

@UseGuards(JwtAuthGuard)
@Controller('selling-quota')
export class QuotaController {
  constructor(private readonly svc: QuotaService) {}

  @Get('promotions/:id')
  forPromotion(@Param('id') id: string) {
    return this.svc.forPromotion(id);
  }

  @Get('assignable')
  assignable(@Query('q') q?: string, @Query('project') project?: string) {
    return this.svc.assignableUnits(q, project);
  }

  @Post('promotions/:id/units')
  addUnits(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { unitIds: string[] }) {
    return this.svc.addUnits(this.svc.actorOf(user), id, body?.unitIds ?? []);
  }

  @Delete('promotions/:id/units/:unitId')
  removeUnit(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('unitId') unitId: string) {
    return this.svc.removeUnit(this.svc.actorOf(user), id, unitId);
  }

  @Post('units/:unitId/move')
  moveUnit(@CurrentUser() user: RequestUser, @Param('unitId') unitId: string, @Body() body: { toPromotionId: string }) {
    return this.svc.moveUnit(this.svc.actorOf(user), unitId, body?.toPromotionId);
  }

  @Get('units/:unitId/history')
  history(@Param('unitId') unitId: string) {
    return this.svc.history(unitId);
  }
}
