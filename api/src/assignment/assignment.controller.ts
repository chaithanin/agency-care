import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { IsString } from 'class-validator';
import { AssignmentService } from './assignment.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

class AssignDto {
  @IsString()
  agencyId!: string;

  @IsString()
  employeeId!: string;
}

@Roles('admin', 'closer')
@Controller('assignments')
export class AssignmentController {
  constructor(private service: AssignmentService) {}

  // `sales`/`staff` are admitted at the guard so an Online Sale can reach this at all — position is
  // an Employee column, not a token claim, so @Roles cannot see it. `assertCanAssign` is what keeps
  // a plain salesperson out, and it runs before anything is written. `assertMayAssign` then decides
  // which agency to whom for anyone who is not a manager (assignment.rules.ts, 2026-12-11).
  @Roles('admin', 'closer', 'sales', 'staff')
  @Post()
  async assign(@CurrentUser() user: RequestUser, @Body() dto: AssignDto) {
    await this.service.assertCanAssign(user);
    await this.service.assertMayAssign(user, dto.agencyId, dto.employeeId);
    return this.service.assign(dto.agencyId, dto.employeeId, user.id);
  }

  /** ประวัติการมอบหมายของ agency นี้ — ใครเคยดูแล. Only for an agency the caller may open. */
  @Get('history/:agencyId')
  history(@CurrentUser() user: RequestUser, @Param('agencyId') agencyId: string) {
    return this.service.history(agencyId, user);
  }

  // bulk import owner mapping (จาก Excel) — assign หลาย agency→seller พร้อม set CustomerLead owner.
  // Managers only (2026-12-11): it also rewrites the seller of every customer at those agencies. The
  // class @Roles still admits the closer role, so the check is in code - on either role, as the board.
  @Post('bulk')
  bulkAssign(@CurrentUser() user: RequestUser, @Body() body: { items: { agencyId: string; employeeId: string }[] }) {
    this.service.assertMayBulkAssign(user);
    return this.service.bulkAssign(body.items ?? [], user?.id);
  }

  @Roles('admin', 'closer', 'sales', 'staff')
  @Delete()
  async unassign(@CurrentUser() user: RequestUser, @Body() dto: AssignDto) {
    await this.service.assertCanAssign(user);
    await this.service.assertMayUnassign(user, dto.agencyId);
    return this.service.unassign(dto.agencyId, dto.employeeId, user.id);
  }

  // Capacity Matrix — Agent / Capacity / Assigned / Remaining. Per-seller numbers only (name, code,
  // position, capacity, how many agencies): no agency row or name, so it is the same for everyone.
  @Get('capacity')
  capacity() {
    return this.service.capacityMatrix();
  }

  @Post('capacity/:employeeId')
  setCapacity(@CurrentUser() user: RequestUser, @Param('employeeId') employeeId: string, @Body() body: { capacity: number }) {
    return this.service.setCapacity(employeeId, Number(body.capacity), user?.id);
  }

  /** One seller's agencies: for that seller, the leader of their team, and managers. */
  @Get('employee/:employeeId')
  byEmployee(@CurrentUser() user: RequestUser, @Param('employeeId') employeeId: string) {
    return this.service.byEmployee(employeeId, user);
  }

  // Agency Assignment Engine Endpoints

  // Auto-Reschedule Endpoints

}
