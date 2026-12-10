import { Module } from '@nestjs/common';
import { AttachmentsModule } from '../attachments/attachments.module';
import { NotificationModule } from '../notification/notification.module';
import { CompanyDocumentsController } from './company-documents.controller';
import { CompanyDocumentsService } from './company-documents.service';
import { DocumentAckRemindersService } from './document-ack-reminders.service';

@Module({
  // NotificationModule: telling the people tagged on a document, and reminding them to acknowledge it
  imports: [AttachmentsModule, NotificationModule],
  controllers: [CompanyDocumentsController],
  providers: [CompanyDocumentsService, DocumentAckRemindersService],
})
export class CompanyDocumentsModule {}
