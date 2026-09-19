import { Module } from '@nestjs/common';
import { MangoController } from './mango.controller';
import { MangoService } from './mango.service';
import { MangoClient } from './mango.client';
import { PrismaModule } from '../../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [MangoController],
  providers: [MangoService, MangoClient],
})
export class MangoModule {}
