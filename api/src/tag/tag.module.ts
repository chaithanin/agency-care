/**
 * The tag registry.
 *
 * Exports `TagService` so the lead and deal modules can canonicalise what they are about to store
 * and resolve a search term to tag names, without either of them owning the vocabulary.
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { TagController } from './tag.controller';
import { TagService } from './tag.service';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [TagController],
  providers: [TagService],
  exports: [TagService],
})
export class TagModule {}
