import { Module } from '@nestjs/common';
import { NotificationModule } from '../notification/notification.module';
import { PlanCreatedController } from './plan-created.controller';
import { PlanCreatedService } from './plan-created.service';

// "A seller enters a plan" (2026-12-12): imported by VisitModule and AgencyMatrixModule, the two
// places a person enters plans that are announced. NotificationModule depends on neither, so no cycle.
@Module({
  imports: [NotificationModule],
  controllers: [PlanCreatedController],
  providers: [PlanCreatedService],
  exports: [PlanCreatedService],
})
export class PlanCreatedModule {}
