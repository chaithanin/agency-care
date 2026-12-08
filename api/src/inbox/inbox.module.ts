import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { StorageModule } from '../storage/storage.module';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';
import { LineService } from '../notification/line.service';
import { TaskModule } from '../task/task.module';
import { CustomerLeadModule } from '../customer-lead/customer-lead.module';
import { OnlineSaleModule } from '../online-sale/online-sale.module';
import { MetaModule } from '../integrations/meta/meta.module';
import { InboxIntakeModule } from './inbox-intake.module';
import { InboxController } from './inbox.controller';
import { InboxService } from './inbox.service';
import { InboxBoardService } from './inbox-board.service';
import { InboxFileService } from './inbox-file.service';
import { InboxHistoryService } from './inbox-history.service';

/** Unified Inbox (owner, 2026-12-08), inside Online Sale. Messages come in through InboxIntakeModule. */
@Module({
  imports: [PrismaModule, StorageModule, NotificationOutboxModule, TaskModule, CustomerLeadModule, OnlineSaleModule, MetaModule, InboxIntakeModule],
  controllers: [InboxController],
  providers: [InboxService, InboxBoardService, InboxFileService, InboxHistoryService, LineService],
})
export class InboxModule {}
