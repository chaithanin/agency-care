import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AppointmentController } from './appointment.controller';
import { AgencyMatrixModule } from '../agency-matrix/agency-matrix.module';

// AgencyMatrixModule — sync สถานะนัด (P/C/V/U) ลง Matrix ตาม business rules
@Module({ imports: [PrismaModule, AgencyMatrixModule], controllers: [AppointmentController] })
export class AppointmentModule {}
