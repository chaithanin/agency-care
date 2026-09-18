import { Module } from '@nestjs/common';
import { ExpensesController } from './expenses.controller';

@Module({ controllers: [ExpensesController], providers: [] })
export class ExpensesModule {}
