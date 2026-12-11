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
import { InboxLeadService } from './inbox-lead.service';
import { InboxRespondIoService } from './inbox-respondio.service';
import { InboxSpaceService } from './inbox-space.service';

/**
 * Unified Inbox (owner, 2026-12-08), inside Online Sale, and the Agency Inbox beside it (2026-12-10). Messages
 * come in through InboxIntakeModule; respond.io's are read where its sync keeps them. Who sees which chats:
 * InboxSpaceService, with CustomerSightService from the global WorkVisibilityModule.
 */
@Module({
  imports: [PrismaModule, StorageModule, NotificationOutboxModule, TaskModule, CustomerLeadModule, OnlineSaleModule, MetaModule, InboxIntakeModule],
  controllers: [InboxController],
  providers: [InboxService, InboxBoardService, InboxFileService, InboxHistoryService, InboxLeadService, InboxRespondIoService, InboxSpaceService, LineService],
})
export class InboxModule {}
