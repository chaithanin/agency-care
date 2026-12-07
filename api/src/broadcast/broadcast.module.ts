import { Module } from '@nestjs/common';
import { BroadcastController } from './broadcast.controller';
import { BroadcastService } from './broadcast.service';
import { BroadcastScheduler } from './broadcast.scheduler';
import { BroadcastAiService } from './broadcast-ai.service';
import { PrismaModule } from '../prisma/prisma.module';
import { LineContactModule } from '../line-contact/line-contact.module';

@Module({
  imports: [PrismaModule, LineContactModule],
  controllers: [BroadcastController],
  providers: [BroadcastService, BroadcastScheduler, BroadcastAiService],
})
export class BroadcastModule {}
