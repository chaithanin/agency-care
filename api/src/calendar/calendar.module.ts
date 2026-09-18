import { Module } from '@nestjs/common';
import { CalendarEventService } from './calendar-event.service';
import { CalendarFilterService } from './calendar-filter.service';

@Module({
  providers: [CalendarEventService, CalendarFilterService],
  exports: [CalendarEventService, CalendarFilterService],
})
export class CalendarModule {}
