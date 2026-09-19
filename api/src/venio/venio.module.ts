import { Module } from '@nestjs/common';
import { VenioController } from './venio.controller';
import { VenioService } from './venio.service';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [VenioController],
  providers: [VenioService],
  exports: [VenioService],
})
export class VenioModule {}
