import { Module } from '@nestjs/common';
import { CallingController } from './calling.controller';
import { CallingService } from './calling.service';
import { CallingScheduler } from './calling.scheduler';
import { SureMdmClient } from './suremdm.client';
import { SpecialTaskController } from './special-task.controller';
import { SpecialTaskService } from './special-task.service';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  // SpecialTaskController: calls/campaigns/:id/{report,export,targets,attempts} - a campaign's customer list and report.
  controllers: [CallingController, SpecialTaskController],
  providers: [CallingService, SureMdmClient, CallingScheduler, SpecialTaskService],
})
export class CallingModule {}
