/**
 * The daily data-property warning (owner, 2026-12-10): the record of who accepted it on which day.
 * See data-notice.rules.ts.
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { DataNoticeController } from './data-notice.controller';
import { DataNoticeService } from './data-notice.service';

@Module({
  imports: [PrismaModule],
  controllers: [DataNoticeController],
  providers: [DataNoticeService],
})
export class DataNoticeModule {}
