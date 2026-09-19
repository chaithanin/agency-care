import { Module } from '@nestjs/common';
import { AgencyLocationController } from './agency-location.controller';
import { AgencyLocationService } from './agency-location.service';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [AgencyLocationController],
  providers: [AgencyLocationService],
})
export class AgencyLocationModule {}
