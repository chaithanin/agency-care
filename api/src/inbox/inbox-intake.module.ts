import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { LineService } from '../notification/line.service';
import { InboxIntakeService } from './inbox-intake.service';

/**
 * The Inbox's front door, on its own so the Meta and LINE webhooks can import it without a circle:
 * the Inbox itself needs both of them to send. LineService is a stateless wrapper, provided directly,
 * as in LineContactModule.
 */
@Module({
  imports: [PrismaModule],
  providers: [InboxIntakeService, LineService],
  exports: [InboxIntakeService],
})
export class InboxIntakeModule {}
