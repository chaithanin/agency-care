import { Module } from '@nestjs/common';
import { EventsController } from './events.controller';
import { EventsPublicController } from './public.controller';
import { EventsService } from './events.service';
import { RegistrationService } from './registration.service';
import { CheckinService } from './checkin.service';
import { TicketsService } from './tickets.service';
import { EventsNotifyService } from './notify.service';

/** Events module (CEMS inside Agency Care). Routes answer 404 unless EVENTS_ENABLED=1. PrismaModule is @Global in this app. */
@Module({
  controllers: [EventsController, EventsPublicController],
  providers: [EventsService, RegistrationService, CheckinService, TicketsService, EventsNotifyService],
  exports: [EventsService, RegistrationService, CheckinService, TicketsService],
})
export class EventsModule {}
