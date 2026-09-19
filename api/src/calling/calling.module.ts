import { Module } from '@nestjs/common';
import { CallingController } from './calling.controller';
import { CallingService } from './calling.service';
import { CallingScheduler } from './calling.scheduler';
import { SureMdmClient } from './suremdm.client';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [CallingController],
  providers: [CallingService, SureMdmClient, CallingScheduler],
})
export class CallingModule {}
