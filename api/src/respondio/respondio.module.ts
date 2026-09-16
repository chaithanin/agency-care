import { Module } from '@nestjs/common';
import { RespondIoController } from './respondio.controller';
import { RespondIoService } from './respondio.service';
import { RespondIoClient } from './respondio.client';

@Module({
  controllers: [RespondIoController],
  providers: [RespondIoService, RespondIoClient],
})
export class RespondIoModule {}
