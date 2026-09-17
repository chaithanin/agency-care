import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { LineRichMenuController } from './line-rich-menu.controller';
import { LineRichMenuService } from './line-rich-menu.service';

// Exported so the LINE webhook (agency code), auth (staff link/unlink) and agency unlink can
// move a user onto the right menu immediately. Depends only on Prisma — no cycle with NotificationModule.
@Module({
  imports: [PrismaModule],
  controllers: [LineRichMenuController],
  providers: [LineRichMenuService],
  exports: [LineRichMenuService],
})
export class LineRichMenuModule {}
