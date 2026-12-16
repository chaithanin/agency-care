import { IsArray, IsIn, IsInt, IsOptional, IsString, Matches, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class GeneratePlanDto {
  // A real month, 01 to 12 (owner, 2026-12-15: a plan was saved as "2026-13" and quietly held this
  // month's days). A suffix such as "2026-07A" is still allowed.
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])(?!\d)/, { message: 'period must be YYYY-MM with a month from 01 to 12' })
  period!: string; // "2026-07"

  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxPerSales?: number;
}

class PlanItemDto {
  @IsString()
  agencyId!: string;

  @IsString()
  employeeId!: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  isLocked?: boolean;
}

export class SaveVersionDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PlanItemDto)
  items!: PlanItemDto[];

  @IsOptional()
  @IsString()
  note?: string; // เหตุผลที่แก้ไข
}

export class SubmitPlanDto {
  @IsOptional()
  @IsString()
  note?: string;
}

export class ApprovePlanDto {
  @IsOptional()
  @IsString()
  note?: string;
}
