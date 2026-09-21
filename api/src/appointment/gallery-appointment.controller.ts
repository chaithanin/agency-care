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

  @Post(':id/no-show')
  noShow(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.service.noShow(user, id, body ?? {});
  }
}
