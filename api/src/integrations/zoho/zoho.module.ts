import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ZohoController } from './zoho.controller';
import { ZohoService } from './zoho.service';
import { ZohoImportService } from './zoho-import.service';

/** Zoho CRM connection only — no sync, no schedule (2026-11-26). AuditService is global. */
@Module({
  imports: [PrismaModule],
  controllers: [ZohoController],
  providers: [ZohoService, ZohoImportService],
  exports: [ZohoService, ZohoImportService],
})
export class ZohoModule {}
