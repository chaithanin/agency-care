import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { GalleryAppointmentService } from './gallery-appointment.service';
import { GalleryInput } from './gallery.rules';

/**
 * Gallery Appointments. Kept on their own prefix rather than under /appointments so neither
 * controller's `:id/...` routes can shadow the other's. Static routes come before `:id`.
 */
@Controller('gallery-appointments')
export class GalleryAppointmentController {
  constructor(private service: GalleryAppointmentService) {}

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query() q: { from?: string; to?: string; status?: string; mode?: string; source?: string; saleId?: string; search?: string; limit?: string; offset?: string },
  ) {
    return this.service.list(user, q);
  }

  /** Dashboard — every gallery appointment today, with its status chip and the day's figures. */
  @Get('today')
  today(@CurrentUser() user: RequestUser) {
    return this.service.today(user);
  }

  /** Dashboard — figures for a period (?from=&to=, Bangkok dates; default the last 30 days). */
  @Get('stats')
  stats(@CurrentUser() user: RequestUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.service.stats(user, { from, to });
  }

  /** Dashboard — the appointments one period figure counted (?figure=booked|due|source:agency|mode:…|sale:…). */
  @Get('stats/records')
  statsRecords(
    @CurrentUser() user: RequestUser,
    @Query('figure') figure?: string, @Query('from') from?: string, @Query('to') to?: string,
  ) {
    return this.service.statsRecords(user, { figure, from, to });
  }

  /** My Day — today's gallery appointments I booked or work on (a manager may pass ?saleId=). */
  @Get('my-day')
  myDay(@CurrentUser() user: RequestUser, @Query('saleId') saleId?: string) {
    return this.service.myDay(user, saleId);
  }

  @Get('lead-options')
  leadOptions(@CurrentUser() user: RequestUser, @Query('search') search?: string) {
    return this.service.leadOptions(user, search);
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.get(user, id);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: GalleryInput) {
    return this.service.create(user, body ?? {});
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: GalleryInput) {
    return this.service.update(user, id, body ?? {});
  }

  @Post(':id/postpone')
  postpone(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() body: { apptDate?: string; startTime?: string; endTime?: string | null; reason?: string },
  ) {
    return this.service.postpone(user, id, body ?? {});
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.service.cancel(user, id, body ?? {});
  }

  /** "Customer arrived" / "Meeting started" / "Visit started" — creates the office visit. */
  @Post(':id/arrive')
  arrive(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() body: { bringsCustomer?: string | null; customerName?: string | null; customerKind?: string | null },
  ) {
    return this.service.arrive(user, id, body ?? {});
  }

  /** Managers and above, same day, report still empty — the visit is soft-deleted with the reason. */
  @Post(':id/undo-arrival')
  undoArrival(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.service.undoArrival(user, id, body ?? {});
  }

  @Post(':id/no-show')
  noShow(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.service.noShow(user, id, body ?? {});
  }
}
