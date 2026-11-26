import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { MetaController } from './meta.controller';
import { MetaConnectionService } from './meta-connection.service';
import { META_CREDENTIALS } from './meta.rules';

/** The Meta connection — read only in phase 1 (2026-11-26). AuditService is global. */
@Module({
  imports: [PrismaModule],
  controllers: [MetaController],
  providers: [MetaConnectionService, { provide: META_CREDENTIALS, useExisting: MetaConnectionService }],
  exports: [MetaConnectionService, META_CREDENTIALS],
})
export class MetaModule {}
