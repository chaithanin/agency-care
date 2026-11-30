import { Module } from '@nestjs/common';
import { LinkedTaskService } from './linked-task.service';

/**
 * The generic link between a Management task and the record it was opened for. Its own module so
 * the task side (Management, PATCH /tasks) and each kind of record can all reach it without
 * importing each other; a record's service registers its handler here on start-up.
 */
@Module({
  providers: [LinkedTaskService],
  exports: [LinkedTaskService],
})
export class TaskLinkModule {}
