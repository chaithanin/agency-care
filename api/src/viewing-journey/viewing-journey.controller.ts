import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { Roles } from '../auth/guards';
import { ViewingJourneyService } from './viewing-journey.service';

/**
 * Sales › Pipelines & Journeys (owner, 2026-12-15, #32). Every staff role may open it; what each person
 * sees and may write is their customers' only (common/customer-sight.ts), checked in the service.
 */
@Controller('viewing-journeys')
export class ViewingJourneyController {
  constructor(private readonly svc: ViewingJourneyService) {}

  /** The journeys: `status` open (default) | ended | all, `seller` a login, `attention=1`, `lead` one customer. */
  @Roles('sales', 'staff')
  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
    @Query('seller') seller?: string,
    @Query('attention') attention?: string,
    @Query('lead') lead?: string,
  ) {
    return this.svc.list(user, { status, seller, attention, lead });
  }

  /** The per-seller pipeline: deals by stage beside the journey's steps. `from`/`to` Bangkok days. */
  @Roles('sales', 'staff')
  @Get('by-seller')
  bySeller(@CurrentUser() user: RequestUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.bySeller(user, { from, to });
  }

  /** Customers per agency. */
  @Roles('sales', 'staff')
  @Get('by-agency')
  byAgency(@CurrentUser() user: RequestUser) {
    return this.svc.byAgency(user);
  }

  /** What came of one step: `{ outcome, note }`. */
  @Roles('sales', 'staff')
  @Post('steps/:id/outcome')
  writeStep(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.writeStep(user, id, body);
  }

  /** End a journey by hand: `{ outcome, note }`. */
  @Roles('sales', 'staff')
  @Post(':id/end')
  end(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.endJourney(user, id, body);
  }
}
