import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { EXPENSE_CATEGORIES } from './expenses.rules';
import { IsDateOrEmpty, IsNumberLike } from '../common/validators';

/**
 * Request shapes for /expenses (owner, 2026-10-02 — #13.3 batch 2).
 *
 * Create and update used to spread the request body straight into the database, so a caller could
 * set `status`, `approvedById` or `approvedAt` and approve their own expense. Only the fields the
 * form sends are accepted now; the decision moves only through the approve endpoint.
 */
export class CreateExpenseDto {
  @IsOptional() @IsString() employeeId?: string;
  @IsOptional() @IsString() visitPlanId?: string;
  @IsOptional() @IsDateOrEmpty() date?: string;
  @IsOptional() @IsIn(EXPENSE_CATEGORIES as unknown as string[]) category?: string;
  @IsOptional() @IsNumberLike() amount?: number | string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
}

export class UpdateExpenseDto {
  @IsOptional() @IsString() visitPlanId?: string;
  @IsOptional() @IsDateOrEmpty() date?: string;
  @IsOptional() @IsIn(EXPENSE_CATEGORIES as unknown as string[]) category?: string;
  @IsOptional() @IsNumberLike() amount?: number | string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
}

export class ExpenseDecisionDto {
  @IsIn(['approve', 'reject']) action!: 'approve' | 'reject';
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
