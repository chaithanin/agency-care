import { Global, Module } from '@nestjs/common';
import { WorkVisibilityService } from './work-visibility';

/**
 * Global, for the same reason `NotificationGateModule` is: every gate that decides whose work a
 * person may see has to ask the same question, and a module that has to be imported in each place
 * is a module somebody will forget to import — at which point that endpoint quietly keeps its own
 * hand-written copy of the rule, which is the state this module replaces.
 */
@Global()
@Module({
  providers: [WorkVisibilityService],
  exports: [WorkVisibilityService],
})
export class WorkVisibilityModule {}
