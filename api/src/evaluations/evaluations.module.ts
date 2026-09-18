import { Module } from '@nestjs/common';
import { EvaluationsController } from './evaluations.controller';

@Module({ controllers: [EvaluationsController], providers: [] })
export class EvaluationsModule {}
