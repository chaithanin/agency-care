import { IsArray, IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { UserRole } from '@prisma/client';
import { IsBooleanRecord, IsNumberLike, IsStringOrNull } from '../common/validators';

/**
 * Request shapes for /people (owner, 2026-09-29 — #13.3). Each lists exactly the fields the web
 * sends and the service reads; anything else is refused by the global ValidationPipe.
 *
 * Required fields stay the service's job: it answers with its own message ("Name is required", or
 * People's `missing` list that highlights the form fields), which a generic 400 here would replace.
 */

/** A department, position or zone. `departmentId` only means something for a position. */
export class MasterItemDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(60) code?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsNumberLike() sortOrder?: number | string;
  @IsOptional() @IsStringOrNull() departmentId?: string | null;
}

export class RoleMigrationApplyDto {
  @IsOptional() @IsBoolean() force?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) userIds?: string[];
}

const SYSTEM_ROLES = Object.values(UserRole) as string[];

/**
 * Creating or editing a staff member (User + Employee). Mirrors PeopleService's CreateEmployeeDto
 * interface, which described the body but — being an interface — was never checked at runtime.
 * `systemRole` must now be a real role; before, any text was cast straight into the account.
 */
export class EmployeeBodyDto {
  @IsOptional() @IsString() existingUserId?: string;
  @IsOptional() @IsString() @MaxLength(200) email?: string;
  @IsOptional() @IsString() @MaxLength(200) password?: string;
  @IsOptional() @IsIn(SYSTEM_ROLES) systemRole?: string;
  @IsOptional() @IsString() photoUrl?: string;
  @IsOptional() @IsString() @MaxLength(60) code?: string;
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(100) nickname?: string;
  @IsOptional() @IsString() @MaxLength(60) phone?: string;
  @IsOptional() @IsString() @MaxLength(100) lineUserId?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() positionId?: string;
  @IsOptional() @IsString() teamId?: string;
  @IsOptional() @IsString() zoneId?: string;
  @IsOptional() @IsString() reportsToId?: string;
  @IsOptional() @IsBooleanRecord() permissions?: Record<string, boolean>;
  @IsOptional() @IsBoolean() isActive?: boolean;
  // ── the one staff page (owner, 2026-11-27): everything about a person edited in one save ──
  @IsOptional() @IsString() @MaxLength(100) zone?: string; // the free-text area, beside the zone list
  @IsOptional() @IsBoolean() inTraining?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) additionalRoles?: string[];
}
