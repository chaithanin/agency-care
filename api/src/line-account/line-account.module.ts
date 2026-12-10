import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { LineService } from '../notification/line.service';
import { LineAccountController } from './line-account.controller';
import { LineAccountService } from './line-account.service';

/**
 * LINE official accounts in the Unified Inbox (owner, 2026-12-10). Depends on nothing of the Inbox, so
 * the Inbox's front door and the webhooks can import it without a circle. LineService (the main
 * account) is a stateless wrapper, provided directly as in LineContactModule. AuditService is global.
 */
@Module({
  imports: [PrismaModule],
  controllers: [LineAccountController],
  providers: [LineAccountService, LineService],
  exports: [LineAccountService],
})
export class LineAccountModule {}
