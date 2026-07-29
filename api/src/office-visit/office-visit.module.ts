import { Module } from '@nestjs/common';
import { OfficeVisitController } from './office-visit.controller';
import { OfficeVisitService } from './office-visit.service';
import { PrismaModule } from '../prisma/prisma.module';
import { AutomationModule } from '../automation/automation.module';

@Module({
  imports: [PrismaModule, AutomationModule],
  controllers: [OfficeVisitController],
  providers: [OfficeVisitService],
  exports: [OfficeVisitService],
})
export class OfficeVisitModule {}
