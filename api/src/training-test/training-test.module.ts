import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { TrainingTestController } from './training-test.controller';
import { TrainingTestService } from './training-test.service';

// StorageModule is @Global (certificates go to the private bucket).
@Module({
  imports: [PrismaModule],
  controllers: [TrainingTestController],
  providers: [TrainingTestService],
  exports: [TrainingTestService],
})
export class TrainingTestModule {}
