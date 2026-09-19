import { Module } from '@nestjs/common';
import { AgencyScoresController } from './agency-scores.controller';
import { VenioModule } from '../venio/venio.module';

@Module({ imports: [VenioModule], controllers: [AgencyScoresController], providers: [] })
export class AgencyScoresModule {}
