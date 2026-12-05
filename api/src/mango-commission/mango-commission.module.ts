import { Module } from '@nestjs/common';
import { MangoCommissionController } from './mango-commission.controller';
import { MangoCommissionService } from './mango-commission.service';

@Module({
  controllers: [MangoCommissionController],
  providers: [MangoCommissionService],
})
export class MangoCommissionModule {}
