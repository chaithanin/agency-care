import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { LineService } from '../notification/line.service';
import { LineAccountModule } from '../line-account/line-account.module';
import { InboxIntakeService } from './inbox-intake.service';

/**
 * The Inbox's front door, on its own so the Meta and LINE webhooks can import it without a circle:
 * the Inbox itself needs both of them to send. LineService is a stateless wrapper, provided directly,
 * as in LineContactModule. LineAccountModule (2026-12-10) holds the other LINE accounts' tokens, and is
 * passed on to the Inbox.
 */
@Module({
  imports: [PrismaModule, LineAccountModule],
  providers: [InboxIntakeService, LineService],
  exports: [InboxIntakeService, LineAccountModule],
})
export class InboxIntakeModule {}
