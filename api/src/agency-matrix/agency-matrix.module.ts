import { Module } from '@nestjs/common';
import { AgencyMatrixController } from './agency-matrix.controller';
import { AgencyMatrixService } from './agency-matrix.service';
import { PrismaModule } from '../prisma/prisma.module';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [PrismaModule, StorageModule],
  controllers: [AgencyMatrixController],
  providers: [AgencyMatrixService],
})
export class AgencyMatrixModule {}
