import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { OmnichannelController } from './omnichannel.controller';
import { OmnichannelService } from './omnichannel.service';
import { OmnichannelRollupService } from './omnichannel-rollup.service';

@Module({
  imports: [PrismaModule],
  controllers: [OmnichannelController],
  providers: [OmnichannelService, OmnichannelRollupService],
  exports: [OmnichannelService],
})
export class OmnichannelModule {}
