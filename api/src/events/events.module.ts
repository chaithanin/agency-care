import { Module } from '@nestjs/common';
import { EventsController } from './events.controller';
import { EventsPublicController } from './public.controller';
import { EventsService } from './events.service';
import { RegistrationService } from './registration.service';
import { CheckinService } from './checkin.service';
import { TicketsService } from './tickets.service';
import { EventsNotifyService } from './notify.service';
import { EventsSalesController } from './sales.controller';
import { InvitationsService } from './invitations.service';
import { EventsReportsService } from './reports.service';
import { EventsSenderService } from './sender.service';
import { EventsJobs } from './events.jobs';
import { EventsLineHandler } from './line.handler';
import { NotificationModule } from '../notification/notification.module';

/** Events module (CEMS inside Agency Care). Routes answer 404 unless EVENTS_ENABLED=1. PrismaModule is @Global in this app. */
@Module({
  imports: [NotificationModule], // LineService: the EXISTING LINE integration (same OA / token)
  controllers: [EventsController, EventsSalesController, EventsPublicController],
  providers: [
    EventsService, RegistrationService, CheckinService, TicketsService, EventsNotifyService, InvitationsService, EventsReportsService, EventsSenderService, EventsJobs, EventsLineHandler,
    { provide: 'EVENTS_LINE_HANDLER', useExisting: EventsLineHandler }, // looked up lazily by the LINE webhook (no module cycle)
  ],
  exports: [EventsService, RegistrationService, CheckinService, TicketsService, InvitationsService, EventsSenderService],
})
export class EventsModule {}
