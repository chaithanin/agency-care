import { Module } from '@nestjs/common';
import { AgencyScoresController } from './agency-scores.controller';
import { AgencyScoresService } from './agency-scores.service';
import { AgencyModule } from '../agency/agency.module';

// The scores read the Master Agency figures (AgencyService.masterStats), so they need AgencyModule.
@Module({ imports: [AgencyModule], controllers: [AgencyScoresController], providers: [AgencyScoresService] })
export class AgencyScoresModule {}
