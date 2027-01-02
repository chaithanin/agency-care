import { Module } from '@nestjs/common';
import { PageVisitsController } from './page-visits.controller';
import { PageVisitsService } from './page-visits.service';

/** Page visits (owner, 2027-01-02): who opened which page, how often; read in the Activities window. */
@Module({
  controllers: [PageVisitsController],
  providers: [PageVisitsService],
})
export class PageVisitsModule {}
