import { Module } from '@nestjs/common';
import { ToMeController } from './to-me.controller';
import { ToMeService } from './to-me.service';

/**
 * To me (owner, 2027-01-02): what other people sent you — mentions, tags, requests, approvals and
 * replies — in one list, red until it is dealt with. Reads only: it writes nothing and adds no table.
 * NotificationModule imports it so the bell's unread count carries To me's count too.
 */
@Module({
  controllers: [ToMeController],
  providers: [ToMeService],
  exports: [ToMeService],
})
export class ToMeModule {}
