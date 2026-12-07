import { Module } from '@nestjs/common';
import { Crm360Controller } from './crm360.controller';
import { Crm360Service } from './crm360.service';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [Crm360Controller],
  providers: [Crm360Service],
  // the Manager Report reads the visitor flow from here rather than counting it again
  exports: [Crm360Service],
})
export class Crm360Module {}
