import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ZohoController } from './zoho.controller';
import { ZohoService } from './zoho.service';
import { ZohoImportService } from './zoho-import.service';
import { ZohoSyncService } from './zoho-sync.service';
import { OnlineArrivalModule } from '../../online-sale/online-arrival';

/**
 * Zoho CRM: the read-only connection, the import (stages 1–2), the activity history and the
 * 30-minute sync (stages 3–4, 2026-11-27; the sync is off until an administrator switches it on).
 * AuditService is global.
 */
@Module({
  imports: [PrismaModule, OnlineArrivalModule],
  controllers: [ZohoController],
  providers: [ZohoService, ZohoImportService, ZohoSyncService],
  exports: [ZohoService, ZohoImportService, ZohoSyncService],
})
export class ZohoModule {}
