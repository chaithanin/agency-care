import { Module } from '@nestjs/common';
import { AssistantController } from './assistant.controller';
import { AssistantService } from './assistant.service';
import { PrismaModule } from '../prisma/prisma.module';

/**
 * The employee assistant.
 *
 * It imports PrismaModule for the usage table and NOTHING ELSE from the application. That is the
 * whole of Stage A's security claim and api/test/assistant/isolation.spec.ts enforces it: no
 * business service is reachable from here, so no business data can leak through it.
 */
@Module({
  imports: [PrismaModule],
  controllers: [AssistantController],
  providers: [AssistantService],
  exports: [AssistantService],
})
export class AssistantModule {}
