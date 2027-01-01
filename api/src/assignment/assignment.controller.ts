import { Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString } from 'class-validator';
import { SELLER_ROLES, type SellerRole } from './agency-sellers.rules';
import { AssignmentService } from './assignment.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

class AssignDto {
  @IsString()
  agencyId!: string;

  @IsString()
  employeeId!: string;
}

/** Add somebody: `role` 'main' makes them the main seller (the one before becomes co). */
class AddSellerDto extends AssignDto {
  @IsOptional()
  @IsIn(SELLER_ROLES as unknown as string[])
  role?: SellerRole;
}

/**
 * The agency form: exactly this main seller and these co-sellers (any may be empty; owner,
 * 2026-12-28: several co-sellers). `coId` is the one co-seller a page opened before then sends.
 */
class SetSellersDto {
  @IsString()
  agencyId!: string;

  @IsOptional()
  @IsString()
  mainId?: string | null;

  @IsOptional()
  @IsString()
  coId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  coIds?: string[] | null;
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
  async assign(@CurrentUser() user: RequestUser, @Body() dto: AddSellerDto) {
    await this.service.assertCanAssign(user);
    await this.service.assertMayAssign(user, dto.agencyId, dto.employeeId);
    return this.service.assign(dto.agencyId, dto.employeeId, user.id, dto.role);
  }

  /**
   * The agency form's Main seller and Co-sellers (owner, 2026-12-22; several co-sellers 2026-12-28). The same people may do it as
   * may add and take off a seller: each person named is checked as an assignment, and an agency
   * that has sellers must be theirs to change, as for taking one off.
   */
  @Roles('admin', 'closer', 'sales', 'staff')
  @Put('sellers')
  async setSellers(@CurrentUser() user: RequestUser, @Body() dto: SetSellersDto) {
    await this.service.assertCanAssign(user);
    const coIds = dto.coIds ?? (dto.coId ? [dto.coId] : []);
    await this.service.assertMaySetSellers(user, dto.agencyId, [dto.mainId, ...coIds]);
    return this.service.setSellers(dto.agencyId, { mainId: dto.mainId ?? null, coIds }, user.id);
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
