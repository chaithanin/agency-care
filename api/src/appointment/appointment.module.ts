import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AppointmentController } from './appointment.controller';
import { GalleryAppointmentController } from './gallery-appointment.controller';
import { GalleryAppointmentService } from './gallery-appointment.service';
import { AgencyMatrixModule } from '../agency-matrix/agency-matrix.module';

// AgencyMatrixModule — sync สถานะนัด (P/C/V/U) ลง Matrix ตาม business rules (old appointments only;
// gallery appointments never touch the Matrix). AuditModule and RealtimeModule are @Global.
@Module({
  imports: [PrismaModule, AgencyMatrixModule],
  controllers: [AppointmentController, GalleryAppointmentController],
  providers: [GalleryAppointmentService],
  exports: [GalleryAppointmentService],
})
export class AppointmentModule {}
