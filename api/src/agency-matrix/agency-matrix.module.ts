import { Module } from '@nestjs/common';
import { AgencyMatrixController } from './agency-matrix.controller';
import { AgencyMatrixService } from './agency-matrix.service';
import { PrismaModule } from '../prisma/prisma.module';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [PrismaModule, StorageModule],
  controllers: [AgencyMatrixController],
  providers: [AgencyMatrixService],
  exports: [AgencyMatrixService],   // AppointmentModule ใช้ sync สถานะ P/C/V/U
})
export class AgencyMatrixModule {}
