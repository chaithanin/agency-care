import { Module } from '@nestjs/common';
import { LeaveService } from './leave.service';
import { LeaveController } from './leave.controller';
import { TaskLinkModule } from '../task-link/task-link.module';
import { LeaveTaskLinkService } from './leave-task-link.service';

@Module({
  // TaskLinkModule: every new leave opens a Management task, and that task decides the leave
  // through this module's own service (owner, 2026-11-30)
  imports: [TaskLinkModule],
  controllers: [LeaveController],
  providers: [LeaveService, LeaveTaskLinkService],
  exports: [LeaveService],
})
export class LeaveModule {}
