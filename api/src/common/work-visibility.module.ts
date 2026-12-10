import { Global, Module } from '@nestjs/common';
import { WorkVisibilityService } from './work-visibility';
import { CustomerSightService } from './customer-sight';

/**
 * Global, for the same reason `NotificationGateModule` is: every gate that decides whose work a
 * person may see has to ask the same question, and a module that has to be imported in each place
 * is a module somebody will forget to import — at which point that endpoint quietly keeps its own
 * hand-written copy of the rule, which is the state this module replaces.
 *
 * `CustomerSightService` (2026-12-10) answers the same question for customers and agencies, on the
 * same ladder, and is global for the same reason.
 */
@Global()
@Module({
  providers: [WorkVisibilityService, CustomerSightService],
  exports: [WorkVisibilityService, CustomerSightService],
})
export class WorkVisibilityModule {}
