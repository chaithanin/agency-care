import { Module } from '@nestjs/common';
import { BroadcastController } from './broadcast.controller';
import { BroadcastService } from './broadcast.service';
import { BroadcastScheduler } from './broadcast.scheduler';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [BroadcastController],
  providers: [BroadcastService, BroadcastScheduler],
})
export class BroadcastModule {}
