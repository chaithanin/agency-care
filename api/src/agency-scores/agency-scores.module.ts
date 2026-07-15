import { Module } from '@nestjs/common';
import { AgencyScoresController } from './agency-scores.controller';
import { PrismaService } from '../prisma/prisma.service';
import { VenioModule } from '../venio/venio.module';

@Module({ imports: [VenioModule], controllers: [AgencyScoresController], providers: [PrismaService] })
export class AgencyScoresModule {}
