import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AppointmentController } from './appointment.controller';
import { GalleryAppointmentController } from './gallery-appointment.controller';
import { GalleryAppointmentService } from './gallery-appointment.service';
import { GalleryAlarmScheduler } from './gallery-alarm.scheduler';
import { MeetingLogService } from './meeting-log.service';
import { AgencyMatrixModule } from '../agency-matrix/agency-matrix.module';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';

// AgencyMatrixModule — sync สถานะนัด (P/C/V/U) ลง Matrix ตาม business rules (old appointments only;
// gallery appointments never touch the Matrix). NotificationOutboxModule — the 15-minute alarm and
// the booked / postponed / cancelled notices. AuditModule and RealtimeModule are @Global.
@Module({
  imports: [PrismaModule, AgencyMatrixModule, NotificationOutboxModule],
  controllers: [AppointmentController, GalleryAppointmentController],
  providers: [GalleryAppointmentService, GalleryAlarmScheduler, MeetingLogService],
  exports: [GalleryAppointmentService],
})
export class AppointmentModule {}
