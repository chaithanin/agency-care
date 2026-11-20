import { Module } from '@nestjs/common';
import { AgencySalesController } from './agency-sales.controller';
import { AgencySalesService } from './agency-sales.service';

@Module({
  controllers: [AgencySalesController],
  providers: [AgencySalesService],
})
export class AgencySalesModule {}
