import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { TrainingTestController } from './training-test.controller';
import { TrainingTestService } from './training-test.service';
import { TrainingStagesService } from './training-stages.service';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';

// StorageModule is @Global (certificates go to the private bucket).
@Module({
  imports: [PrismaModule, NotificationOutboxModule], // module 8: training events
  controllers: [TrainingTestController],
  providers: [TrainingTestService, TrainingStagesService],
  exports: [TrainingTestService],
})
export class TrainingTestModule {}
