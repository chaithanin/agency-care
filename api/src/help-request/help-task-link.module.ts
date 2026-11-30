import { Module } from '@nestjs/common';
import { NotificationModule } from '../notification/notification.module';
import { HelpTaskLinkService } from './help-task-link.service';

/**
 * A module of its own so the help request, the Management task flow and the generic task routes can
 * all reach the one link between them without importing each other.
 */
@Module({
  imports: [NotificationModule],
  providers: [HelpTaskLinkService],
  exports: [HelpTaskLinkService],
})
export class HelpTaskLinkModule {}
