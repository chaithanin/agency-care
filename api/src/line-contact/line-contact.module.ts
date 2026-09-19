import { Module } from '@nestjs/common';
import { LineContactController } from './line-contact.controller';
import { LineContactService } from './line-contact.service';
import { LineService } from '../notification/line.service';

// LineService is a stateless ConfigService-only HTTP wrapper, so it is provided directly here rather
// than importing NotificationModule — that would create a cycle, since the LINE webhook (which lives
// in NotificationModule) needs LineContactService.
@Module({
  controllers: [LineContactController],
  providers: [LineContactService, LineService],
  exports: [LineContactService],
})
export class LineContactModule {}
